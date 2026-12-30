// SPDX-License-Identifier: GPL-2.0-only
// The UEFI firmware of edk2-rk3588 on an eMMC, checked in the image before the
// board is touched and on the board before a write that keeps its partition
// table. The rules are Maskrom Studio's (its src/woa/rk3588-uefi.ts).
//
// Its build.sh lays the image out as one of about 7 MiB:
//   sectors 0 to 33   a GPT with one partition, "uboot", from sector 2048
//   sector 64         the idblock (DDR init and SPL, "RKNS"), read by the BootROM
//   sector 2048       the FIT: ATF, OP-TEE and the UEFI firmware, image "edk2"
// The UEFI settings (RK3588.fdf: 0x30000 bytes) are written by the firmware at
// 0x7c0000, sectors 15872 to 16255: inside "uboot", past the end of the image.
// The FIT names that place as its image "nvdata".
//
// The images of all RK3588 boards have this layout and the boards one USB ID,
// so the name of the FIT's configuration is what tells them apart.
import { parseFit, nothing } from './fit.js?v=WASM_HASH';
import { t } from './i18n.js?v=WASM_HASH';

const SECTOR = 512;
const GPT_SECTORS = 34;
const IDB_LBA = 64;
const FIT_LBA = 2048;
const VARS_LBA = 15872, VARS_SECTORS = 384, VARS_END = VARS_LBA + VARS_SECTORS - 1;
const FIT_HEADER_MAX = 64 * 1024;
// gEfiSystemNvDataFvGuid, the file system GUID of a volume with UEFI settings.
const NV_FV_GUID = [0x8d, 0x2b, 0xf1, 0xff, 0x96, 0x76, 0x8b, 0x4c, 0xa9, 0x85, 0x27, 0x47, 0x07, 0x5b, 0x4f, 0x50];

function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

const ascii = (bytes, at, text) => [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));

// The partitions of the primary GPT in sectors 0 to 33: [{ name, first, last }].
function gptPartitions(head) {
  const bad = () => nothing(t('rk.noGpt'));
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const h = SECTOR, size = v.getUint32(h + 12, true);
  if (!ascii(head, h, 'EFI PART') || size < 92 || size > SECTOR) throw bad();
  const header = head.slice(h, h + size);
  header.fill(0, 16, 20);
  const count = v.getUint32(h + 80, true);
  if (crc32(header) !== v.getUint32(h + 16, true) || v.getBigUint64(h + 72, true) !== 2n
    || v.getUint32(h + 84, true) !== 128 || count > 128) throw bad();
  if (crc32(head.subarray(2 * SECTOR, 2 * SECTOR + count * 128)) !== v.getUint32(h + 88, true)) throw bad();
  const parts = [];
  for (let i = 0; i < count; i++) {
    const at = 2 * SECTOR + i * 128;
    if (head.subarray(at, at + 16).every((x) => x === 0)) continue;
    const first = Number(v.getBigUint64(at + 32, true)), last = Number(v.getBigUint64(at + 40, true));
    if (!Number.isSafeInteger(last) || last < first) throw bad();
    const name = new TextDecoder('utf-16le').decode(head.subarray(at + 56, at + 128)).replace(/\0.*$/s, '');
    parts.push({ name, first, last });
  }
  return parts;
}

function isSettingsStore(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return NV_FV_GUID.every((x, i) => b[16 + i] === x) && v.getUint32(32, true) === VARS_SECTORS * SECTOR && ascii(b, 0x28, '_FVH');
}

// The firmware in an image or on the board, read with read(lba, sectors), which
// gives the bytes or null past the end of an image. Throws when it is not there.
async function layout(read) {
  const need = async (lba, n) => {
    const b = await read(lba, n);
    if (!b) throw nothing(t('rk.short'));
    return b;
  };
  const parts = gptPartitions(await need(0, GPT_SECTORS));
  const uboot = parts.find((p) => p.name === 'uboot');
  if (!uboot || uboot.first !== FIT_LBA || uboot.last < VARS_END) {
    throw nothing(t('rk.noUboot', { from: FIT_LBA, to: VARS_END }));
  }
  if (!ascii(await need(IDB_LBA, 1), 0, 'RKNS')) throw nothing(t('rk.noIdb', { lba: IDB_LBA }));
  let head = await need(FIT_LBA, 16);
  const total = new DataView(head.buffer, head.byteOffset).getUint32(4);
  if (total > head.length && total <= FIT_HEADER_MAX) head = await need(FIT_LBA, Math.ceil(total / SECTOR));
  const fit = parseFit(head, FIT_LBA);
  if (!fit.images.edk2) throw nothing(t('rk.noEdk2'));
  const { nvdata, ...rest } = fit.images;
  if (nvdata && (nvdata.at !== VARS_LBA * SECTOR || nvdata.size !== VARS_SECTORS * SECTOR)) {
    throw nothing(t('rk.varsMoved', { at: nvdata.at, want: VARS_LBA * SECTOR }));
  }
  const fitEnd = Math.ceil(Math.max(fit.headerEnd, ...Object.values(rest).map((im) => im.at + im.size)) / SECTOR);
  if (fitEnd > VARS_LBA) throw nothing(t('rk.overVars', { from: VARS_LBA, to: VARS_END }));
  return { parts, uboot, fitEnd, device: fit.config };
}

const imageReader = (blob) => async (lba, n) => ((lba + n) * SECTOR <= blob.size
  ? new Uint8Array(await blob.slice(lba * SECTOR, (lba + n) * SECTOR).arrayBuffer()) : null);

// The parts of the image a write puts on the eMMC, [{ start, end, lba }] (bytes
// of the file, sector on the eMMC). A target with `slice` starts there and
// leaves the UEFI settings out, should an image ever reach them.
export async function checkRk3588Image(blob, board, target) {
  const wrong = (why) => new Error(t('rk.image', { board: board.name, why }));
  if (blob.size % SECTOR) throw wrong(t('rk.short'));
  let img;
  try { img = await layout(imageReader(blob)); } catch (e) { throw e.why ? wrong(e.why) : e; }
  if (img.device !== board.device) throw wrong(t('rk.device', { is: img.device || '?', want: board.device }));
  const last = blob.size / SECTOR - 1;
  if (img.fitEnd - 1 > last) throw wrong(t('rk.short'));
  const first = target.slice ? target.slice[0] / SECTOR : 0;
  const ranges = target.slice && last >= VARS_LBA
    ? [[first, VARS_LBA - 1], [VARS_END + 1, last]].filter(([a, b]) => a <= b) : [[first, last]];
  return ranges.map(([a, b]) => ({ start: a * SECTOR, end: (b + 1) * SECTOR, lba: a }));
}

// For a write that keeps the partition table: the board's eMMC, read with
// read(lba, sectors), has this firmware's partition, the firmware of this board
// in it, and no other partition where the image goes.
export async function checkRk3588Board(blob, board, read) {
  const whole = (why) => new Error(t('rk.needsWhole', { why }));
  const image = imageReader(blob);
  const cached = new Map();
  const once = async (lba, n) => {
    const key = `${lba}+${n}`;
    if (!cached.has(key)) cached.set(key, await read(lba, n));
    return cached.get(key);
  };
  let now;
  try {
    now = await layout(once);
  } catch (e) {
    if (!e.why) throw e;
    // A write that broke off left the firmware in pieces. With this firmware's
    // partition and a settings store there, it is written again.
    if (!isSettingsStore(await once(VARS_LBA, 1))) throw whole(e.why);
    try { now = await layout((lba, n) => (lba === 0 ? once(lba, n) : image(lba, n))); } catch (again) { throw again.why ? whole(again.why) : again; }
  }
  if (now.device !== board.device) throw whole(t('rk.device', { is: now.device || '?', want: board.device }));
  const last = blob.size / SECTOR - 1;
  if (now.uboot.last < last) throw whole(t('rk.noUboot', { from: FIT_LBA, to: last }));
  const inWay = now.parts.find((p) => p !== now.uboot && p.first <= last && p.last >= GPT_SECTORS);
  if (inWay) throw nothing(t('rk.inWay', { name: inWay.name || '?', from: inWay.first, to: inWay.last }));
}
