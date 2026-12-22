// The write sequence, apart from the page: everything it touches is passed in,
// so tests/flash.test.html can run it against fakes.
//
//   rk          the worker proxy from proxy.js: mountBlob, umount, run
//   usb         navigator.usb
//   fetchBlob   (url) => Promise<Blob>
//   board       an entry of BOARDS
//   target      one of its targets, or customTarget(file)
//   ui          { status(text), log(text, kind), progress(percent),
//                 reconnect() => Promise that settles once the user has
//                 picked the device again from a click }
//
// On Windows `rk` and `usb` come from helper.js: a runner over Rockchip's
// Rockusb driver, and a `usb` that finds the board without a prompt. There
// the size is compared with the flash before the first write, the board is
// checked to be the same one before each write, and what was written is read
// back and compared. runFlash() then resolves with { checked, total } bytes.
//
// Resolves when the board has been told to reset; throws with a message for
// the user otherwise. Nothing is written before the checks in prepare(),
// checkDownload() and, for a write that keeps the settings, checkSettingsSlot().
// Such a write is one `wl`, or for a FIT with parts after the settings, one
// `wl` per range, the settings left out.
import { t, tr } from './i18n.js?v=WASM_HASH';

const SECTOR = 512;

// The loader `rkdeveloptool db` sends in MaskROM mode, and the USB ID the
// board shows in MaskROM and loader mode, are the board's (boards.js).
export function usbFilter(board) {
  return [{ vendorId: board.usb.vendorId, productId: board.usb.productId }];
}

// Writing with WebUSB is off on Windows: there the board opens, but the
// requests that follow fail. The cause is not known. `usb.waitForLoader`
// marks the way through the helper (helper.js).
export function isWindows(nav = globalThis.navigator) {
  return nav?.userAgentData?.platform === 'Windows' || /Windows/.test(nav?.userAgent || '');
}

export function accessDenied(err) {
  return err?.name === 'SecurityError' || err?.name === 'NetworkError'
    || /access denied|unable to claim|claim interface|LIBUSB_ERROR_ACCESS/i.test(err?.message || '');
}

// The part of the image that goes on the storage, and the checks that can be
// made before a device is involved.
export function prepare(board, target, blob) {
  let part = blob;
  if (target.slice) {
    const [start, end] = target.slice;
    if (start % SECTOR || end % SECTOR) throw new Error(t('flash.sector'));
    if (blob.size < end) {
      throw new Error(t('flash.short', { size: blob.size, end }));
    }
    part = blob.slice(start, end);
  }
  if (part.size === 0) throw new Error(t('flash.empty'));
  if (board.storageBytes && target.lba * SECTOR + part.size > board.storageBytes) {
    throw new Error(t('flash.fit', { storage: tr(board.storage), mib: board.storageBytes / 1048576 }));
  }
  return part;
}

// The FIT at fitLba, read from its flattened device tree header:
//   headerEnd   end of the header, in bytes from the start of the image file
//   images      name -> { at, size } for the images with external data, `at`
//               in bytes from the start of the image file (data-position from
//               the start of the FIT, or data-offset after the header rounded
//               up to 4 bytes)
//   embedded    names of the images whose data is inside the header
//   noData      names of the images with no data, or external data without
//               a data-size
// A header that cannot be walked to its end is refused.
async function fitImages(blob, fitLba) {
  const fit = fitLba * SECTOR;
  const head = new DataView(await blob.slice(fit, fit + 64 * 1024).arrayBuffer());
  const refuse = (why) => new Error(t('flash.nothing', { why }));
  const bad = () => refuse(t('flash.fitBad', { lba: fitLba }));
  if (head.byteLength < 40 || head.getUint32(0) !== 0xd00dfeed) throw refuse(t('flash.noFit', { lba: fitLba }));
  const total = head.getUint32(4), offStruct = head.getUint32(8), offStrings = head.getUint32(12);
  if (total > head.byteLength) throw refuse(t('flash.fitLarge'));
  if (total < 40 || offStruct < 40 || offStruct >= total || offStrings > total || offStruct % 4) throw bad();
  const bytes = new Uint8Array(head.buffer, head.byteOffset, total);
  const str = (o, end) => {
    let e = o;
    while (e < end && bytes[e]) e++;
    if (e >= end) throw bad();
    return new TextDecoder().decode(bytes.subarray(o, e));
  };
  const path = [];
  const props = {};
  let ended = false;
  for (let p = offStruct; !ended;) {
    if (p + 4 > total) throw bad();
    const tok = head.getUint32(p); p += 4;
    if (tok === 1) {
      const name = str(p, total);
      path.push(name);
      if (path.length === 3 && path[1] === 'images') props[name] ||= {};
      p = (p + new TextEncoder().encode(name).length + 1 + 3) & ~3;
    } else if (tok === 2) {
      if (!path.length) throw bad();
      path.pop();
    } else if (tok === 3) {
      if (p + 8 > total) throw bad();
      const len = head.getUint32(p), nameOff = head.getUint32(p + 4); p += 8;
      if (p + len > total || offStrings + nameOff >= total) throw bad();
      const name = str(offStrings + nameOff, total);
      if (path.length === 3 && path[1] === 'images') {
        const im = (props[path[2]] ||= {});
        if (name === 'data') im.data = true;
        else if (len === 4) im[name] = head.getUint32(p);
      }
      p = (p + len + 3) & ~3;
    } else if (tok === 4) {
      continue;
    } else if (tok === 9) {
      if (path.length) throw bad();
      ended = true;
    } else {
      throw bad();
    }
  }
  const images = {}, embedded = [], noData = [];
  for (const [name, v] of Object.entries(props)) {
    const at = v['data-position'] != null ? fit + v['data-position']
      : v['data-offset'] != null ? fit + ((total + 3) & ~3) + v['data-offset'] : null;
    if (at != null) {
      if (v['data-size'] == null) noData.push(name);
      images[name] = { at, size: v['data-size'] ?? 0 };
    } else if (v.data) {
      embedded.push(name);
    } else {
      noData.push(name);
    }
  }
  return { headerEnd: fit + total, images, embedded, noData };
}

// For a write that keeps the saved UEFI settings: check in the FIT of the
// downloaded image that the settings start exactly where target.slice stops
// and that no other part of the FIT lies on them. A build with a different
// layout would otherwise either cut the firmware short or write its empty
// settings over the board's saved settings.
//   { fitLba, nvdataLba }      edk2-rk3576: the FIT image "nvdata" is the settings slot,
//                              the last thing in the FIT
//   { fitLba, fitEndLba, fd, varsOffset, varsSize }
//                              quartz64_uefi: the settings are the last varsSize bytes
//                              of the UEFI firmware volume, the FIT image `fd`, from
//                              varsOffset; the FIT has to end before fitEndLba
// Returns the parts of the image file the FIT needs after the settings, as
// [{ start, end, lba }] (bytes of the file, sector on the storage): none when
// everything comes before them, as in the release images.
export async function checkSettingsSlot(blob, target, layout) {
  const refuse = (why) => new Error(t('flash.nothing', { why }));
  const { headerEnd, images, embedded, noData } = await fitImages(blob, layout.fitLba);
  if (!layout.fd) {
    const nv = images.nvdata;
    if (!nv) throw refuse(t('flash.noNvdata'));
    const want = layout.nvdataLba * SECTOR;
    if (nv.at !== want || target.slice[1] !== nv.at) throw refuse(t('flash.nvMoved', { at: nv.at, want }));
    return [];
  }
  if (noData.length) throw refuse(t('flash.fitNoData', { name: noData[0] }));
  const fd = images[layout.fd];
  if (!fd || fd.size !== layout.varsOffset + layout.varsSize) throw refuse(t('flash.noNvdata'));
  const start = fd.at + layout.varsOffset, end = start + layout.varsSize;
  if (start !== target.slice[1]) throw refuse(t('flash.nvMoved', { at: start, want: target.slice[1] }));
  const fitStart = layout.fitLba * SECTOR, fitEnd = Math.min(layout.fitEndLba * SECTOR, Math.floor(blob.size / SECTOR) * SECTOR);
  const parts = [['FIT', { at: fitStart, size: headerEnd - fitStart }], ...embedded.map((n) => [n, { at: fitStart, size: headerEnd - fitStart }]),
    ...Object.entries(images).filter(([n]) => n !== layout.fd)];
  const sectors = { from: start / SECTOR, to: end / SECTOR - 1 };
  const after = [];
  for (const [name, im] of parts) {
    if (im.at < fitStart || im.at + im.size > fitEnd) {
      throw refuse(t('flash.fitOutside', { name, from: layout.fitLba, to: fitEnd / SECTOR - 1 }));
    }
    if (im.size && im.at < end && im.at + im.size > start) throw refuse(t('flash.overVars', { name, ...sectors }));
    if (im.size && im.at >= end) after.push(im);
  }
  if (!after.length) return [];
  const from = Math.floor(Math.min(...after.map((im) => im.at)) / SECTOR) * SECTOR;
  const to = Math.ceil(Math.max(...after.map((im) => im.at + im.size)) / SECTOR) * SECTOR;
  return [{ start: from, end: to, lba: target.lba + (from - target.slice[0]) / SECTOR }];
}

// The downloaded image is the one firmware.json describes: its size and
// SHA-256. A page and an image from two different deploys, or a damaged
// download, are refused before the board is touched.
export async function checkDownload(blob, target) {
  const name = target.file.split('/').pop();
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (target.size != null && blob.size !== target.size) {
    throw new Error(t('flash.size', { name, size: blob.size, want: target.size }));
  }
  const got = hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  if (got !== target.sha256) {
    throw new Error(t('flash.checksum', { name, got: got.slice(0, 16), want: target.sha256.slice(0, 16) }));
  }
}

// Rockchip's loaders give filler instead of data for reads past the first
// 32 MiB of the storage (seen on the RK3576), so only that much is compared.
const READABLE_SECTORS = 32 * 1048576 / SECTOR;

// The bytes a write covers on the storage. An Android sparse image is
// unpacked while it is written: its header says how large it becomes.
export async function writtenSize(blob) {
  const v = new DataView(await blob.slice(0, 28).arrayBuffer());
  if (v.byteLength < 28 || v.getUint32(0, true) !== 0xed26ff3a) return { bytes: Math.ceil(blob.size / SECTOR) * SECTOR, sparse: false };
  return { bytes: v.getUint32(12, true) * v.getUint32(16, true), sparse: true };
}

// The storage size in sectors as the board's loader reports it, or 0. Asked
// up to three times: it is the first command after the loader came up.
async function flashSectors(rk, tool, ui) {
  for (let i = 0; i < 3; i++) {
    if (i) await rk.sleep?.(1000);
    ui.log(`\n$ ${tool} rfi`);
    const r = await rk.run(['rfi']);
    const n = r.exitCode === 0 ? Number(/Flash Size:\s*(\d+)\s*Sectors/.exec((r.lines || []).join('\n'))?.[1] || 0) : 0;
    if (n) return n;
  }
  return 0;
}

export async function runFlash({ rk, usb, fetchBlob, board, target, ui, nav }) {
  if (isWindows(nav) && !usb.waitForLoader) throw new Error(t('win.off'));
  const tool = rk.toolName || 'rkdeveloptool';
  let loaderMount = null;
  let fwMount = null;
  const tailMounts = [];
  let began = false; // a write was started, and not all is done and checked
  let result;
  try {
    // Downloads start now and run while the user picks the device. A custom
    // file is a File handle already; it is read as it is written.
    ui.log(`Fetching ${board.loader}`, 'dim');
    const loaderFetch = fetchBlob('./' + board.loader);
    let fwFetch;
    if (target.blob) {
      fwFetch = Promise.resolve(target.blob);
    } else {
      ui.log(`Fetching ${target.file}`, 'dim');
      // The checksum in the query: a new image under the same name is never
      // taken from the browser's cache.
      fwFetch = fetchBlob('./' + target.file + (target.sha256 ? `?v=${target.sha256.slice(0, 16)}` : ''));
    }
    // A failed download is reported at the await below, not as an unhandled rejection.
    loaderFetch.catch(() => {});
    fwFetch.catch(() => {});

    // requestDevice() has to run inside the click that started this, so
    // nothing is awaited before it.
    ui.status(t(usb.waitForLoader ? 'status.helper' : 'status.choose'));
    const device = await usb.requestDevice({ filters: usbFilter(board) });
    const maskrom = usb.waitForLoader ? !device.loaderRuns : !device.serialNumber;
    ui.log(`USB device: ${device.productName || 'Rockchip'} (PID 0x${device.productId.toString(16)}), ${maskrom ? 'MaskROM' : 'loader'} mode`);

    ui.status(t('status.downloads'));
    const [loaderBlob, fwBlob] = await Promise.all([loaderFetch, fwFetch]);
    if (target.sha256) {
      ui.status(t('status.checking'));
      await checkDownload(fwBlob, target);
      ui.log(`SHA-256 ${target.sha256}: OK`, 'dim');
    }
    const part = prepare(board, target, fwBlob);
    // Parts of the FIT that lie after the saved settings, written on their own.
    const tail = target.keepsSettings ? await checkSettingsSlot(fwBlob, target, target.keepsSettings) : [];
    const writing = part.size + tail.reduce((n, r) => n + r.end - r.start, 0);
    ui.log(`Loader: ${(loaderBlob.size / 1024).toFixed(0)} KiB`);
    ui.log(`Image: ${(fwBlob.size / 1048576).toFixed(1)} MiB` + (target.slice ? `, writing ${(writing / 1048576).toFixed(1)} MiB of it` : ''));

    loaderMount = await rk.mountBlob('loader.bin', loaderBlob);
    fwMount = await rk.mountBlob('firmware.img', part);
    for (const [i, r] of tail.entries()) {
      tailMounts.push({ lba: r.lba, mount: await rk.mountBlob(`firmware-${i + 2}.img`, fwBlob.slice(r.start, r.end)) });
    }

    if (maskrom) {
      ui.status(t('status.loader'));
      ui.log(`\n$ ${tool} db loader.bin`);
      const db = await rk.run(['db', loaderMount.path]);
      if (db.exitCode !== 0) throw new Error(t('flash.db', { tool, code: db.exitCode }));

      // The board re-enumerates under the loader. WebUSB drops the old handle,
      // and a new requestDevice() needs a new click.
      ui.log('Loader sent. The board comes back as a new USB device.', 'dim');
      if (usb.waitForLoader) {
        ui.status(t('status.back'));
        await usb.waitForLoader();
        ui.log('The loader answers.', 'dim');
      } else {
        ui.status(t('status.again'));
        await ui.reconnect(() => usb.requestDevice({ filters: usbFilter(board) }));
        ui.log('Device chosen.', 'dim');
      }
    } else {
      ui.log('The device is already in loader mode.', 'dim');
    }

    // Nothing is written that does not fit what the board says it has.
    const writes = [...tailMounts, { lba: target.lba, mount: fwMount }];
    const blobs = [...tail.map((r) => fwBlob.slice(r.start, r.end)), part];
    for (const [i, w] of writes.entries()) Object.assign(w, await writtenSize(blobs[i]));
    const flash = (usb.flashSectors ? usb.flashSectors() : await flashSectors(rk, tool, ui)) * SECTOR;
    if (!flash) throw new Error(t('flash.noSize'));
    const end = Math.max(...writes.map((w) => w.lba * SECTOR + w.bytes));
    ui.log(`Flash: ${flash} bytes. The write ends at byte ${end}.`, 'dim');
    if (end > flash) throw new Error(t('flash.tooLarge', { storage: tr(board.storage), end, flash }));

    ui.status(t('status.writing', { storage: tr(board.storage) }));
    // The parts after the settings first: the FIT header that points at
    // them is in the main part, so the new layout only takes effect once
    // everything it needs is on the storage.
    for (const { lba, mount } of writes) {
      if (usb.checkBoard) await usb.checkBoard();
      began = true;
      ui.log(`\n$ ${tool} wl ${lba} ${mount.path.split('/').pop()}`);
      const wl = await rk.run(['wl', String(lba), mount.path]);
      if (wl.wrote === false) began = false; // refused before its first sector
      if (wl.exitCode !== 0) {
        const text = t('flash.wl', { tool, code: wl.exitCode });
        throw Object.assign(new Error(text), { beforeWrite: !began });
      }
    }

    if (usb.checkBoard) {
      ui.status(t('status.reading'));
      result = { checked: 0, total: 0 };
      for (const w of writes) {
        result.total += w.bytes;
        const sectors = w.sparse ? 0 : Math.min(w.bytes / SECTOR, READABLE_SECTORS - w.lba);
        if (sectors <= 0) continue;
        await usb.checkBoard();
        ui.log(`\n$ ${tool} rl ${w.lba} ${sectors}, compared with ${w.mount.path.split('/').pop()}`);
        const c = await rk.compare(w.mount, w.lba, sectors);
        if (c.exitCode !== 0) throw new Error(t('flash.unread', { storage: tr(board.storage) }));
        if (c.differs != null) throw new Error(t('flash.differs', { storage: tr(board.storage), lba: c.differs }));
        result.checked += sectors * SECTOR;
      }
      ui.log(`Read back and compared: ${result.checked} of ${result.total} bytes, no difference.`
        + (result.checked < result.total ? ' The rest could not be checked.' : ''));
    }

    began = false;

    ui.log(`\n$ ${tool} rd`);
    await rk.run(['rd']);
    ui.progress(100);
  } catch (err) {
    if (began && !err.beforeWrite) throw Object.assign(new Error(`${err.message} ${t('flash.partly', { storage: tr(board.storage) })}`), { partly: true });
    if (usb.checkBoard && (err.beforeWrite || err.changed)) throw new Error(t('flash.nothing', { why: err.message }));
    throw err;
  } finally {
    if (usb.finish) await usb.finish().catch(() => {});
    if (loaderMount) await rk.umount(loaderMount).catch(() => {});
    if (fwMount) await rk.umount(fwMount).catch(() => {});
    for (const { mount } of tailMounts) await rk.umount(mount).catch(() => {});
  }
  return result;
}
