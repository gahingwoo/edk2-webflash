// The write sequence, apart from the page: everything it touches is passed in,
// so tests/flash.test.html can run it against fakes.
//
//   rk          the worker proxy from proxy.js: mountBlob, umount, run, readLba
//   usb         navigator.usb
//   fetchBlob   (url) => Promise<Blob>
//   board       an entry of BOARDS
//   target      one of its targets, or customTarget(file)
//   ui          { status(text), log(text, kind), progress(percent),
//                 reconnect() => Promise that settles once the user has
//                 picked the device again from a click }
//   wait        (ms) => Promise, between two tries of a read
//
// Resolves when the board has been told to reset; throws with a message for
// the user otherwise. Nothing is written before the checks in prepare(),
// checkDownload() and, for a write that keeps the settings, checkSettingsSlot().
// Such a write is one `wl`, or for a FIT with parts after the settings, one
// `wl` per range, the settings left out.
//
// A board with `layout: 'rk3588'` has its image checked by rk3588.js instead.
// Its eMMC is read as well: before a write that keeps the partition table, to
// see that the table is this firmware's, and after every UEFI write, to compare
// what was written.
import { t, tr } from './i18n.js?v=WASM_HASH';
import { parseFit, nothing } from './fit.js?v=WASM_HASH';
import { checkRk3588Image, checkRk3588Board } from './rk3588.js?v=WASM_HASH';

const SECTOR = 512;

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

export function isLinux(nav) {
  return nav?.userAgentData?.platform === 'Linux' || (/Linux/.test(nav?.userAgent || '') && !/Android/.test(nav?.userAgent || ''));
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
    // A slice without an end goes to the end of the image.
    const [start, end = blob.size] = target.slice;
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

// The FIT of the image file at sector fitLba (fit.js).
async function fitImages(blob, fitLba) {
  const fit = fitLba * SECTOR;
  return parseFit(new Uint8Array(await blob.slice(fit, fit + 64 * 1024).arrayBuffer()), fitLba);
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
  const refuse = nothing;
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

// A command of the loader that reads, tried three times: it may still be
// starting. null when it does not answer.
async function retry(command, wait) {
  for (let i = 0; i < 3; i++) {
    if (i) await wait(1000);
    const got = await command();
    if (got) return got;
  }
  return null;
}

// Size of the storage the loader selected, in bytes, or null.
async function storageSize(rk) {
  const { exitCode, lines } = await rk.run(['rfi']);
  const m = exitCode === 0 && /Flash Size:\s*(\d+)\s*Sectors/i.exec(lines.join('\n'));
  return m ? +m[1] * SECTOR : null;
}

// The parts read back from the storage as they were written.
async function compare(readLba, parts) {
  const CHUNK = 1024 * 1024;
  for (const { blob, lba } of parts) {
    for (let at = 0; at < blob.size; at += CHUNK) {
      const want = new Uint8Array(await blob.slice(at, at + CHUNK).arrayBuffer());
      const got = await readLba(lba + at / SECTOR, want.length / SECTOR);
      const diff = want.findIndex((x, i) => x !== got[i]);
      if (diff >= 0) throw new Error(t('flash.readBack', { lba: lba + Math.floor((at + diff) / SECTOR) }));
    }
  }
}

const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });

export async function runFlash({ rk, usb, fetchBlob, board, target, ui, nav, wait = sleep }) {
  if (isWindows(nav)) throw new Error(t('win.off'));
  let loaderMount = null;
  let fwMount = null;
  let wrote = false;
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
    const rk3588 = board.layout === 'rk3588' && !!target.image;
    const whole = prepare(board, target, fwBlob);
    // `tail`: parts of the image that lie after the saved settings, written on their own.
    const [main, ...tail] = rk3588 ? await checkRk3588Image(fwBlob, board, target)
      : [null, ...(target.keepsSettings ? await checkSettingsSlot(fwBlob, target, target.keepsSettings) : [])];
    const part = main ? fwBlob.slice(main.start, main.end) : whole;
    const writing = part.size + tail.reduce((n, r) => n + r.end - r.start, 0);
    ui.log(`Loader: ${(loaderBlob.size / 1024).toFixed(0)} KiB`);
    ui.log(`Image: ${(fwBlob.size / 1048576).toFixed(1)} MiB` + (target.slice ? `, writing ${(writing / 1048576).toFixed(1)} MiB of it` : ''));

    loaderMount = await rk.mountBlob('loader.bin', loaderBlob);
    fwMount = await rk.mountBlob('firmware.img', part);
    for (const [i, r] of tail.entries()) {
      const blob = fwBlob.slice(r.start, r.end);
      tailMounts.push({ lba: r.lba, blob, mount: await rk.mountBlob(`firmware-${i + 2}.img`, blob) });
    }

    if (maskrom) {
      ui.status(t('status.loader'));
      ui.log('\n$ rkdeveloptool db loader.bin');
      const db = await rk.run(['db', loaderMount.path]);
      if (db.exitCode !== 0) {
        // The browser lists a board that it may not open, and rkdeveloptool
        // then says that there is none. open() gives the real reason.
        if (device.open) {
          await device.open();
          await device.close();
        }
        throw new Error(t('flash.db', { code: db.exitCode }));
      }

      // The board re-enumerates under the loader. WebUSB drops the old handle,
      // and a new requestDevice() needs a new click.
      ui.log('Loader sent. The board comes back as a new USB device.', 'dim');
      ui.status(t('status.again'));
      await ui.reconnect(() => usb.requestDevice({ filters: usbFilter(board) }));
      ui.log('Device chosen.', 'dim');
    } else {
      ui.log('The device is already in loader mode.', 'dim');
    }

    // Sectors of the storage; a loader that does not answer ends the run.
    const readLba = async (lba, sectors) => {
      const got = await retry(() => rk.readLba(lba, sectors), wait);
      if (!got) throw new Error(t(wrote ? 'flash.noReadBack' : 'flash.noRead', { lba }));
      return got;
    };
    if (rk3588) {
      ui.status(t('status.reading', { storage: tr(board.storage) }));
      const size = await retry(() => storageSize(rk), wait);
      if (size == null) throw new Error(t('flash.noSize', { storage: tr(board.storage) }));
      ui.log(`Storage: ${size / SECTOR} sectors`);
      if (fwBlob.size > size) throw new Error(t('flash.fit', { storage: tr(board.storage), mib: Math.floor(size / 1048576) }));
      if (target.slice) {
        await checkRk3588Board(fwBlob, board, readLba);
        ui.log('Partition table and firmware on the board: OK', 'dim');
      }
    }

    ui.status(t('status.writing', { storage: tr(board.storage) }));
    const parts = [...tailMounts, { lba: target.lba, blob: part, mount: fwMount }];
    // The parts after the settings first: the FIT header that points at
    // them is in the main part, so the new layout only takes effect once
    // everything it needs is on the storage.
    for (const { lba, mount } of parts) {
      wrote = true;
      ui.log(`\n$ rkdeveloptool wl ${lba} ${mount.path.split('/').pop()}`);
      const wl = await rk.run(['wl', String(lba), mount.path]);
      if (wl.exitCode !== 0) throw new Error(t('flash.wl', { code: wl.exitCode, storage: tr(board.storage) }));
    }

    if (rk3588) {
      ui.status(t('status.compare'));
      await compare(readLba, parts);
      ui.log('Read back and compared: OK', 'dim');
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
