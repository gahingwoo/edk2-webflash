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
// Resolves when the board has been told to reset; throws with a message for
// the user otherwise. Nothing is written before the checks in prepare(),
// checkDownload() and, for a write that keeps the settings, checkSettingsSlot().
// The firmware of a UEFI image is written in the order of safe-order.js: the
// idblock at sector 1088, then the one at sector 64, then the FIT, each with
// its first sector taken away first and written last, the settings left out
// when they are kept. An image without an idblock and a FIT where the target
// says (U-Boot, a file from the computer) is one `wl`, or for a FIT with parts
// after the settings, one `wl` per range.
import { t, tr } from './i18n.js?v=WASM_HASH';
import { planSafeOrder } from './safe-order.js?v=WASM_HASH';

const SECTOR = 512;
// Where the BootROM looks for the idblock first, and second; an idblock longer
// than this gets no second place (the next thing on a board starts at 2048).
const IDB_LBA = 64;
const IDB_SECOND_LBA = 1088;
const IDB_SECOND_MAX = 960;

// The loader `rkdeveloptool db` sends in MaskROM mode, and the USB ID the
// board shows in MaskROM and loader mode, are the board's (boards.js).
export function usbFilter(board) {
  return [{ vendorId: board.usb.vendorId, productId: board.usb.productId }];
}

// Writing through MaskROM is off on Windows: there the board opens, but the
// requests that follow fail. The cause is not known.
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

// The idblock at sector 64 of an image: its length in sectors, from the
// "RKNS" header (up to four images, each with offset and size in sectors);
// 0 when there is none.
async function idblockSectors(blob) {
  const h = new DataView(await blob.slice(IDB_LBA * SECTOR, (IDB_LBA + 4) * SECTOR).arrayBuffer());
  if (h.byteLength < 4 * SECTOR || h.getUint32(0, true) !== 0x534e4b52) return 0;
  let end = 4;
  for (let i = 0, n = Math.min(h.getUint32(8, true) >>> 16, 4); i < n; i++) {
    const so = h.getUint32(120 + i * 88, true);
    end = Math.max(end, (so & 0xffff) + (so >>> 16));
  }
  return end;
}

// What a firmware write puts on the storage, for an image that is a whole
// disk from sector 0 with an idblock at sector 64 and a FIT at the target's
// sector; null for any other image, which is then written as one piece.
//   regions   for planSafeOrder(): the idblock at 1088 (eMMC and SD, when it
//             fits and the image has nothing else there), the idblock at 64,
//             the FIT. `src` is the byte of the image file a region starts at.
//             The board is not read here, so every sector counts as different.
//   rest      [{ lba, sectors }] of the image outside the regions, written
//             after them: for a whole image all of it (the partition table,
//             the space between the parts), for a write that keeps the
//             partitions only what is not zeros
//   unit      sectors per write: 8 on SPI NOR, else 1
// `tail` is what checkSettingsSlot() returned: parts of the FIT after the
// settings, which are then kept inside the FIT region.
export async function firmwareOrder(board, target, blob, tail = []) {
  const fitLba = target.keepsSettings?.fitLba ?? target.fitLba;
  const first = (target.slice ? target.slice[0] : 0) / SECTOR;
  if (fitLba == null || target.lba !== first || blob.size % SECTOR) return null;
  const unit = board.unit || 1;
  const up = (n) => Math.ceil(n / unit) * unit;
  const idb = up(await idblockSectors(blob));
  const end = target.slice ? target.slice[1] / SECTOR : blob.size / SECTOR;
  if (!idb || first > IDB_LBA || IDB_LBA + idb > fitLba || fitLba >= end || fitLba % unit) return null;
  const magic = new DataView(await blob.slice(fitLba * SECTOR, fitLba * SECTOR + 4).arrayBuffer());
  if (magic.byteLength < 4 || magic.getUint32(0) !== 0xd00dfeed) return null;

  let fitEnd = end, keep = [];
  if (target.slice && tail.length) {
    fitEnd = Math.max(...tail.map((r) => r.end)) / SECTOR;
    keep = [[end, Math.min(...tail.map((r) => r.start)) / SECTOR - end]];
  } else if (!target.slice) {
    let fit;
    try { fit = await fitImages(blob, fitLba); } catch { return null; }
    const last = Math.max(fit.headerEnd, ...Object.values(fit.images).map((im) => im.at + im.size));
    fitEnd = up(Math.ceil(last / SECTOR));
    if (fitEnd > end) return null;
  }

  const bytes = async (lba, sectors) => new Uint8Array(await blob.slice(lba * SECTOR, (lba + sectors) * SECTOR).arrayBuffer());
  const regions = [];
  const region = (name, lba, sectors, src, extra = {}) => regions.push({ name, lba, sectors, src, differ: [[0, sectors]], markOnMedium: 'other', ...extra });
  if (board.secondIdblock !== false && idb <= IDB_SECOND_MAX && IDB_SECOND_LBA + idb <= fitLba) {
    // The image's own bytes at the second place: nothing, or the idblock again.
    const there = await bytes(IDB_SECOND_LBA, idb), own = await bytes(IDB_LBA, idb);
    if (there.every((b, i) => b === 0) || there.every((b, i) => b === own[i])) {
      region(`idblock at ${IDB_SECOND_LBA}`, IDB_SECOND_LBA, idb, IDB_LBA * SECTOR);
    }
  }
  region(`idblock at ${IDB_LBA}`, IDB_LBA, idb, IDB_LBA * SECTOR);
  region('FIT A', fitLba, fitEnd - fitLba, fitLba * SECTOR, keep.length ? { keep } : {});

  // Everything else between `first` and `end`.
  const rest = [];
  const taken = regions.map((r) => [r.lba, r.lba + r.sectors]).sort((a, b) => a[0] - b[0]);
  let at = first;
  for (const [a, b] of [...taken, [end, end]]) {
    if (a > at) rest.push({ lba: at, sectors: Math.min(a, end) - at });
    at = Math.max(at, b);
  }
  if (!target.slice) return { unit, regions, rest: rest.filter((r) => r.sectors > 0) };
  // A write that keeps the partitions: no filler, only sectors that hold something.
  const used = [];
  for (const r of rest) {
    if (r.sectors <= 0) continue;
    const data = await bytes(r.lba, r.sectors);
    let run = null;
    for (let u = 0; u * unit < r.sectors; u++) {
      const zero = data.subarray(u * unit * SECTOR, (u + 1) * unit * SECTOR).every((b) => b === 0);
      if (!zero && !run) used.push(run = { lba: r.lba + u * unit, sectors: 0 });
      if (zero) run = null; else run.sectors += Math.min(unit, r.sectors - u * unit);
    }
  }
  return { unit, regions, rest: used };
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

export async function runFlash({ rk, usb, fetchBlob, board, target, ui, nav }) {
  if (isWindows(nav)) throw new Error(t('win.off'));
  let loaderMount = null;
  let fwMount = null;
  const tailMounts = [];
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
    ui.status(t('status.choose'));
    const device = await usb.requestDevice({ filters: usbFilter(board) });
    const maskrom = !device.serialNumber;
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

    // The firmware in the safe order, or null: the image as one piece.
    const order = await firmwareOrder(board, target, fwBlob, tail);

    loaderMount = await rk.mountBlob('loader.bin', loaderBlob);
    if (!order) {
      fwMount = await rk.mountBlob('firmware.img', part);
      for (const [i, r] of tail.entries()) {
        tailMounts.push({ lba: r.lba, mount: await rk.mountBlob(`firmware-${i + 2}.img`, fwBlob.slice(r.start, r.end)) });
      }
    }

    if (maskrom) {
      ui.status(t('status.loader'));
      ui.log('\n$ rkdeveloptool db loader.bin');
      const db = await rk.run(['db', loaderMount.path]);
      if (db.exitCode !== 0) throw new Error(t('flash.db', { code: db.exitCode }));

      // The board re-enumerates under the loader. WebUSB drops the old handle,
      // and a new requestDevice() needs a new click.
      ui.log('Loader sent. The board comes back as a new USB device.', 'dim');
      ui.status(t('status.again'));
      await ui.reconnect(() => usb.requestDevice({ filters: usbFilter(board) }));
      ui.log('Device chosen.', 'dim');
    } else {
      ui.log('The device is already in loader mode.', 'dim');
    }

    ui.status(t('status.writing', { storage: tr(board.storage) }));
    if (order) {
      // One `wl` per step. A step is on the storage when its `wl` has
      // returned; the next region is only started then.
      const steps = [...planSafeOrder(order), ...order.rest.map((r) => ({ do: 'write', lba: r.lba, sectors: r.sectors, region: 'rest', src: r.lba * SECTOR }))];
      const total = steps.reduce((n, s) => n + (s.sectors || 0), 0);
      let done = 0, n = 0;
      for (const step of steps) {
        if (step.do === 'flush') {
          ui.log(`${step.region}: written`, 'dim');
          continue;
        }
        const r = order.regions.find((x) => x.name === step.region);
        const from = step.src ?? r.src + (step.lba - r.lba) * SECTOR;
        const data = step.do === 'zero' ? new Blob([new Uint8Array(step.sectors * SECTOR)]) : fwBlob.slice(from, from + step.sectors * SECTOR);
        const mount = await rk.mountBlob(`part-${++n}.img`, data);
        try {
          ui.span?.(100 * done / total, 100 * (done + step.sectors) / total);
          ui.log(`\n$ rkdeveloptool wl ${step.lba} ${mount.path.split('/').pop()}   (${step.region}${step.do === 'zero' ? ': first sector off' : ''}, ${step.sectors} sectors)`);
          const wl = await rk.run(['wl', String(step.lba), mount.path]);
          if (wl.exitCode !== 0) throw new Error(t('flash.wl', { code: wl.exitCode, storage: tr(board.storage) }));
        } finally {
          await rk.umount(mount).catch(() => {});
        }
        done += step.sectors;
      }
      ui.span?.(0, 100);
    }
    // The parts after the settings first: the FIT header that points at
    // them is in the main part, so the new layout only takes effect once
    // everything it needs is on the storage.
    for (const { lba, mount } of order ? [] : [...tailMounts, { lba: target.lba, mount: fwMount }]) {
      ui.log(`\n$ rkdeveloptool wl ${lba} ${mount.path.split('/').pop()}`);
      const wl = await rk.run(['wl', String(lba), mount.path]);
      if (wl.exitCode !== 0) throw new Error(t('flash.wl', { code: wl.exitCode, storage: tr(board.storage) }));
    }

    ui.log('\n$ rkdeveloptool rd');
    await rk.run(['rd']);
    ui.progress(100);
  } finally {
    if (loaderMount) await rk.umount(loaderMount).catch(() => {});
    if (fwMount) await rk.umount(fwMount).catch(() => {});
    for (const { mount } of tailMounts) await rk.umount(mount).catch(() => {});
  }
}
