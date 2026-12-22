// Built by scripts/update-rockusb.sh from src/rockusb of Maskrom Studio. Do not edit.
//   https://github.com/gahingwoo/maskrom-studio
//   commit 0b0d40bbb7a6c50ebbdbb9cf4a9db41c34eb6a03 (GPL-2.0)
// The protocol follows rkdeveloptool as changed in rkflash,
//   https://github.com/BuildSoftwareBetter/rkflash
//   commit eabd01370bf4c93f34d4510d0bedf115a9b7cbcf:
//   (C) Copyright 2017 Fuzhou Rockchip Electronics Co., Ltd
//   Seth Liu 2017.03.01
//   SPDX-License-Identifier: GPL-2.0+
// Ported to TypeScript for Maskrom Studio, 2026.
// src/rockusb/frames.ts
var OP = { hello: 72, list: 76, open: 79, vendor: 86, bulk: 66, close: 67 };
var HELLO = "maskrom-studio-rockusb 1";
var MAX_BLOCK = 1 << 20;
var MAX_FRAME = MAX_BLOCK + 64;
var OPS = new Set(Object.values(OP));
function isRequest(b) {
  return b instanceof Uint8Array && b.length >= 1 && b.length <= MAX_FRAME && OPS.has(b[0]);
}
var UsbError = class extends Error {
  constructor(step, code, transferred) {
    super(`${step}: ${windowsError(code)}, ${transferred} bytes transferred`);
    this.step = step;
    this.code = code;
    this.transferred = transferred;
  }
};
var NAMES = {
  2: "the device is gone",
  5: "access denied",
  6: "invalid handle",
  31: "the device does not work (general failure)",
  32: "in use by another program",
  22: "the device does not know the command",
  55: "the device is no longer available",
  87: "invalid parameter",
  121: "timeout",
  433: "no such device",
  170: "busy",
  995: "the transfer was aborted",
  1117: "I/O device error",
  1167: "the device is not connected",
  1460: "timeout"
};
function windowsError(code) {
  if (code === 0) return "no Windows error";
  return `Windows error ${code}${NAMES[code] ? ` (${NAMES[code]})` : ""}`;
}
function answerData(a) {
  if (a[0] === 0) return a.subarray(1);
  if (a.length < 9) throw new Error("The USB helper gave an answer that cannot be read.");
  const v = new DataView(a.buffer, a.byteOffset, a.byteLength);
  throw new UsbError(new TextDecoder().decode(a.subarray(9)), v.getUint32(1, true), v.getUint32(5, true));
}

// src/rockusb/transport.ts
var text = new TextEncoder();
var hex = (s) => s ? parseInt(s, 16) : 0;
function parseDevices(list) {
  return list.split("\n").filter(Boolean).map((l) => {
    const [path = "", service = "", instance = "", location = ""] = l.split("	");
    return { path, service, instance, location, vid: hex(/vid_([0-9a-f]{4})/i.exec(path)?.[1]), pid: hex(/pid_([0-9a-f]{4})/i.exec(path)?.[1]) };
  });
}
var HelperTransport = class {
  constructor(exchange) {
    this.exchange = exchange;
  }
  greeted = false;
  async ask(op, ...parts) {
    const req = new Uint8Array(1 + parts.reduce((n, p) => n + p.length, 0));
    req[0] = op;
    let at = 1;
    for (const p of parts) {
      req.set(p, at);
      at += p.length;
    }
    return answerData(await this.exchange(req));
  }
  async list() {
    if (!this.greeted) {
      const hello = new TextDecoder().decode(await this.ask(OP.hello));
      if (hello !== HELLO) throw new Error(`The USB helper is not the one of this app ("${hello}").`);
      this.greeted = true;
    }
    return parseDevices(new TextDecoder().decode(await this.ask(OP.list)));
  }
  async open(path) {
    await this.ask(OP.open, text.encode(path));
  }
  async vendor(request, data, timeoutMs) {
    const h = new Uint8Array(6);
    const v = new DataView(h.buffer);
    v.setUint32(0, timeoutMs, true);
    v.setUint16(4, request, true);
    const a = await this.ask(OP.vendor, h, data);
    return new DataView(a.buffer, a.byteOffset, 4).getUint32(0, true);
  }
  async bulk(cbw, out, inLength, timeoutMs) {
    const h = new Uint8Array(8);
    const v = new DataView(h.buffer);
    v.setUint32(0, timeoutMs, true);
    v.setUint32(4, inLength, true);
    const a = await this.ask(OP.bulk, h, cbw, ...out ? [out] : []);
    if (a.length < 13) throw new Error(`The USB helper gave ${a.length} bytes instead of a status (${windowsError(0)}).`);
    return { status: a.subarray(0, 13), data: a.subarray(13) };
  }
  async close() {
    await this.ask(OP.close);
  }
};
var HelperGone = class extends Error {
};
function portExchange(port, log) {
  let waiting = null;
  let gone = null;
  port.onmessage = (e) => {
    const m = e.data;
    if ("log" in m) {
      log(m.log);
      return;
    }
    const w = waiting;
    waiting = null;
    if ("gone" in m) {
      gone = m.gone;
      w?.reject(new HelperGone(gone));
      return;
    }
    w?.resolve(m.answer);
  };
  return (request) => new Promise((resolve, reject) => {
    if (gone !== null) {
      reject(new HelperGone(gone));
      return;
    }
    if (waiting) {
      reject(new Error("A USB request is still running."));
      return;
    }
    waiting = { resolve, reject };
    port.postMessage(request);
  });
}

// src/maskrom/loader-merge.ts
var SECTOR = 512;
var RC4_KEY = [124, 78, 3, 4, 85, 5, 9, 7, 45, 44, 123, 56, 23, 13, 23, 17];
function rc4Stream(length) {
  const s = Array.from({ length: 256 }, (_, i2) => i2);
  let j = 0;
  for (let i2 = 0; i2 < 256; i2++) {
    j = j + s[i2] + RC4_KEY[i2 % RC4_KEY.length] & 255;
    [s[i2], s[j]] = [s[j], s[i2]];
  }
  const out = new Uint8Array(length);
  let i = 0;
  j = 0;
  for (let x = 0; x < length; x++) {
    i = i + 1 & 255;
    j = j + s[i] & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[x] = s[s[i] + s[j] & 255];
  }
  return out;
}
function rc4Sectors(data) {
  const k = rc4Stream(SECTOR);
  return data.map((b, i) => b ^ k[i % SECTOR]);
}
var crcTable = null;
function rkcrc32(data, crc = 0) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i << 24;
      for (let k = 0; k < 8; k++) c = c & 2147483648 ? c << 1 ^ 79760823 : c << 1;
      crcTable[i] = c >>> 0;
    }
  }
  for (const b of data) crc = (crc << 8 ^ crcTable[(crc >>> 24 ^ b) & 255]) >>> 0;
  return crc >>> 0;
}

// src/rockusb/protocol.ts
var SECTOR2 = 512;
var VENDOR_CHUNK = 4096;
var LOADER_TIMEOUT = 15e3;
var COMMAND_TIMEOUT = 1e4;
var INFO_TIMEOUT = 5e3;
var DATA_TIMEOUT = 3e4;
function crcCcitt(data) {
  let crc = 65535;
  for (const b of data) {
    for (let i = 128; i !== 0; i >>= 1) {
      crc = (crc & 32768) !== 0 ? (crc << 1 ^ 4129) & 65535 : crc << 1 & 65535;
      if ((b & i) !== 0) crc ^= 4129;
    }
  }
  return crc;
}
function vendorPieces(data) {
  const rest = data.length % VENDOR_CHUNK;
  const size = data.length + (rest === VENDOR_CHUNK - 1 ? 1 : 0);
  const all = new Uint8Array(size + 2);
  all.set(data);
  const crc = crcCcitt(all.subarray(0, size));
  all[size] = crc >> 8;
  all[size + 1] = crc & 255;
  const out = [];
  for (let at = 0; at < all.length; at += VENDOR_CHUNK) out.push(all.subarray(at, Math.min(at + VENDOR_CHUNK, all.length)));
  if (rest === VENDOR_CHUNK - 2) out.push(new Uint8Array(1));
  return out;
}
function loaderEntries(file) {
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const bad = (why) => new Error(`The loader file cannot be used: ${why}.`);
  if (file.length < 102 + 4) throw bad("it is too short");
  const tag = v.getUint32(0, true);
  if (tag !== 542262348 && tag !== 1414483778) throw bad("it is not a Rockchip loader");
  if (rkcrc32(file.subarray(0, file.length - 4)) !== v.getUint32(file.length - 4, true)) throw bad("its checksum is wrong");
  const table2 = (at) => {
    const count = file[at];
    const offset = v.getUint32(at + 1, true);
    const each = file[at + 5];
    if (each < 57 || count > 0 && (offset < 64 || offset + count * each > file.length)) return null;
    const list = [];
    for (let i = 0; i < count; i++) {
      const e = offset + i * each;
      const d = { offset: v.getUint32(e + 45, true), size: v.getUint32(e + 49, true), delay: v.getUint32(e + 53, true) };
      if (d.offset < offset || d.offset + d.size > file.length) return null;
      list.push(d);
    }
    return list;
  };
  for (const start of [25, 24]) {
    const first = table2(start);
    const second = table2(start + 6);
    if (!first || !second || !table2(start + 12)) continue;
    const entry = (request) => (d) => ({ request, data: file.subarray(d.offset, d.offset + d.size), delayMs: d.delay });
    const all = [...first.map(entry(1137)), ...second.map(entry(1138))].filter((e) => e.data.length > 0);
    if (all.length === 0) throw bad("it has no entries for MaskROM mode");
    return all;
  }
  throw bad("its tables cannot be read");
}
async function sendLoader(t, file, sleep) {
  for (const e of loaderEntries(file)) {
    let sent = 0;
    for (const p of vendorPieces(e.data)) {
      const n = await t.vendor(e.request, p, LOADER_TIMEOUT);
      if (n !== p.length) throw new Error(`loader request 0x${e.request.toString(16)}: only ${n} of ${p.length} bytes were sent, after ${sent}`);
      sent += n;
    }
    if (e.delayMs > 0) await sleep(e.delayMs);
  }
}
var CBW_SIGN = 1128420181;
var CSW_SIGN = 1396855637;
var CODE = { readLba: 20, writeLba: 21, flashInfo: 26, changeStorage: 42, readStorage: 43, capability: 170, reset: 255 };
var NAME = { 20: "read", 21: "write", 26: "flash info", 42: "select storage", 43: "read storage", 170: "capability", 255: "reset" };
function commandBlock(c, tag) {
  for (const [n, max] of [[c.lba ?? 0, 4294967295], [c.sectors ?? 0, 65535], [c.length ?? 0, 4294967295]]) {
    if (!Number.isInteger(n) || n < 0 || n > max) throw new Error(`${NAME[c.code]}: ${n} does not fit the command`);
  }
  const b = new Uint8Array(31);
  const v = new DataView(b.buffer);
  const tenBytes = c.code === CODE.readLba || c.code === CODE.writeLba;
  const reads = c.code === CODE.readLba || c.code === CODE.flashInfo || c.code === CODE.readStorage || c.code === CODE.capability;
  v.setUint32(0, CBW_SIGN, true);
  v.setUint32(4, tag, true);
  v.setUint32(8, c.length ?? 0, true);
  b[12] = reads ? 128 : 0;
  b[14] = tenBytes ? 10 : 6;
  b[15] = c.code;
  b[16] = c.sub ?? 0;
  v.setUint32(17, c.lba ?? 0, false);
  v.setUint16(22, c.sectors ?? 0, false);
  return b;
}
var lastTag = Math.floor(Math.random() * 4294967295);
async function command(t, c, out, inLength, timeoutMs) {
  const tag = lastTag = lastTag + 1 >>> 0;
  const { status, data } = await t.bulk(commandBlock(c, tag), out, inLength, timeoutMs);
  const v = new DataView(status.buffer, status.byteOffset, status.byteLength);
  if (v.getUint32(0, true) !== CSW_SIGN || v.getUint32(4, true) !== tag) throw new Error(`${NAME[c.code]}: the board's status does not belong to this command`);
  const residue = v.getUint32(8, true);
  if (status[12] !== 0) throw new Error(`${NAME[c.code]}: the board reported ${status[12] === 1 ? "a failure" : status[12] === 2 ? "a phase error" : `status ${status[12]}`} (residue ${residue})`);
  if (residue !== 0) t.note?.(`${NAME[c.code]}: the board's status has a residue of ${residue} bytes`);
  return data;
}
var writeLba = async (t, lba, data) => {
  await command(t, { code: CODE.writeLba, lba, sectors: data.length / SECTOR2, length: data.length }, data, 0, DATA_TIMEOUT);
};
async function readLba(t, lba, sectors) {
  const want = sectors * SECTOR2;
  const d = await command(t, { code: CODE.readLba, lba, sectors, length: want }, null, want, DATA_TIMEOUT);
  if (d.length !== want) throw new Error(`read: only ${d.length} of ${want} bytes came back`);
  return d;
}
var MAKERS = ["SAMSUNG", "TOSHIBA", "HYNIX", "INFINEON", "MICRON", "RENESAS", "ST", "INTEL"];
var makerName = (n) => MAKERS[n] ?? "Unknown";
async function flashInfo(t) {
  const d = await command(t, { code: CODE.flashInfo, length: 11 }, null, 512, INFO_TIMEOUT);
  if (d.length < 11) throw new Error(`flash info: only ${d.length} of 11 bytes came back`);
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  return { sectors: v.getUint32(0, true), blockSectors: v.getUint16(4, true), pageSectors: d[6], ecc: d[7], access: d[8], maker: d[9], cs: d[10] };
}
async function changeStorage(t, code) {
  await command(t, { code: CODE.changeStorage, sub: code }, null, 0, COMMAND_TIMEOUT);
  const d = await command(t, { code: CODE.readStorage, length: 4 }, null, 4, COMMAND_TIMEOUT);
  if (d.length !== 4) throw new Error(`read storage: only ${d.length} of 4 bytes came back`);
  const bits = new DataView(d.buffer, d.byteOffset, 4).getUint32(0, true);
  let now = 255;
  for (let i = 0; i < 32; i++) if (bits >>> i & 1) {
    now = i;
    break;
  }
  return now === code;
}
async function takesNewLoader(t) {
  const d = await command(t, { code: CODE.capability, length: 8 }, null, 8, COMMAND_TIMEOUT);
  if (d.length !== 8) throw new Error(`capability: only ${d.length} of 8 bytes came back`);
  return (d[1] & 1) !== 0;
}
var resetDevice = async (t) => {
  await command(t, { code: CODE.reset }, null, 0, COMMAND_TIMEOUT);
};

// src/woa/gpt.ts
var SECTOR3 = 512;
var ENTRY_SIZE = 128;
var ENTRY_COUNT = 128;
var ENTRIES_SECTORS = ENTRY_SIZE * ENTRY_COUNT / SECTOR3;
var table = null;
function crc32(data) {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c2 = n;
      for (let k = 0; k < 8; k++) c2 = c2 & 1 ? 3988292384 ^ c2 >>> 1 : c2 >>> 1;
      table[n] = c2 >>> 0;
    }
  }
  let c = 4294967295;
  for (let i = 0; i < data.length; i++) c = table[(c ^ data[i]) & 255] ^ c >>> 8;
  return (c ^ 4294967295) >>> 0;
}

// src/rockusb/factory.ts
var SECTOR4 = 512;
var ENTRIES = 128;
var ENTRY = 128;
function parameterParts(text2) {
  const uuids = /* @__PURE__ */ new Map();
  let parts = null;
  for (const raw of text2.replace(/\0+$/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const u = /uuid:([^=]+)=(.*)$/.exec(line);
    if (u) {
      const id = u[2].trim().replace(/-/g, "").toLowerCase();
      if (/^[0-9a-f]{32}$/.test(id)) uuids.set(u[1].trim().toLowerCase(), id);
      continue;
    }
    const m = /mtdparts[^:]*:(.*)$/.exec(line);
    if (m) parts = m[1].split(/\s/)[0].split(",").map((p) => p.trim()).filter(Boolean);
  }
  if (!parts?.length) throw new Error("parameter.txt has no mtdparts");
  return parts.map((p) => {
    const m = /^(-|0x[0-9a-f]+)@(0x[0-9a-f]+)\(([^)]+)\)$/i.exec(p);
    if (!m) throw new Error(`parameter.txt has a partition it cannot read: ${p}`);
    const [name, ...flags] = m[3].split(":");
    if (name.length > 35) throw new Error(`the partition name ${name} is too long`);
    return {
      name,
      lba: parseInt(m[2], 16),
      sectors: m[1] === "-" ? null : parseInt(m[1], 16),
      bootable: flags.some((f) => f.includes("bootable")),
      grow: flags.some((f) => f.includes("grow")),
      uuid: uuids.get(name.toLowerCase()) ?? null
    };
  });
}
function guidBytes(hex2) {
  const b = Uint8Array.from({ length: 16 }, (_, i) => parseInt(hex2.slice(2 * i, 2 * i + 2), 16));
  return Uint8Array.of(b[3], b[2], b[1], b[0], b[5], b[4], b[7], b[6], ...b.subarray(8));
}
function factoryGpt(text2, diskSectors, random) {
  const parts = parameterParts(text2);
  if (parts.length > ENTRIES) throw new Error(`parameter.txt has ${parts.length} partitions; the table holds ${ENTRIES}`);
  const lastUsable = diskSectors - 34;
  const guid = () => {
    const g = random(16).slice();
    g[7] = g[7] & 15 | 64;
    g[8] = g[8] & 63 | 128;
    return g;
  };
  const big = (v, at, n) => v.setBigUint64(at, BigInt(n), true);
  const entries = new Uint8Array(ENTRIES * ENTRY);
  const ev = new DataView(entries.buffer);
  parts.forEach((p, i) => {
    const at = i * ENTRY;
    const end = p.sectors === null || p.grow ? lastUsable : p.lba + p.sectors - 1;
    if (p.lba < 34 || end < p.lba || end > lastUsable) throw new Error(`the partition ${p.name} does not fit the storage`);
    entries.set(guid(), at);
    entries.set(p.uuid ? guidBytes(p.uuid) : guid(), at + 16);
    big(ev, at + 32, p.lba);
    big(ev, at + 40, end);
    big(ev, at + 48, p.bootable ? 4 : 0);
    for (let c = 0; c < p.name.length; c++) ev.setUint16(at + 56 + 2 * c, p.name.charCodeAt(c), true);
  });
  const diskGuid = guid();
  const header = (mine, other, table2) => {
    const h = new Uint8Array(SECTOR4);
    const v = new DataView(h.buffer);
    h.set(new TextEncoder().encode("EFI PART"));
    v.setUint32(8, 65536, true);
    v.setUint32(12, 92, true);
    big(v, 24, mine);
    big(v, 32, other);
    big(v, 40, 34);
    big(v, 48, lastUsable);
    h.set(diskGuid, 56);
    big(v, 72, table2);
    v.setUint32(80, ENTRIES, true);
    v.setUint32(84, ENTRY, true);
    v.setUint32(88, crc32(entries), true);
    v.setUint32(16, crc32(h.subarray(0, 92)), true);
    return h;
  };
  const primary = new Uint8Array(34 * SECTOR4);
  const pv = new DataView(primary.buffer);
  primary[446 + 4] = 238;
  pv.setUint32(446 + 8, 1, true);
  pv.setUint32(446 + 12, 4294967295, true);
  pv.setUint16(510, 43605, true);
  primary.set(header(1, diskSectors - 1, 2), SECTOR4);
  primary.set(entries, 2 * SECTOR4);
  const backup = new Uint8Array(33 * SECTOR4);
  backup.set(entries);
  backup.set(header(diskSectors - 1, 1, diskSectors - 33), 32 * SECTOR4);
  return { primary, backup };
}
function loaderBlock(file) {
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (file.length < 106 || v.getUint32(0, true) !== 542262348 && v.getUint32(0, true) !== 1414483778) throw new Error("it is not a Rockchip loader");
  if (rkcrc32(file.subarray(0, file.length - 4)) !== v.getUint32(file.length - 4, true)) throw new Error("the checksum of the loader is wrong");
  for (const start of [25, 24]) {
    const at = start + 12;
    const count = file[at];
    const table2 = v.getUint32(at + 1, true);
    const each = file[at + 5];
    if (each < 57 || count === 0 || table2 < 64 || table2 + count * each > file.length) continue;
    const parts = /* @__PURE__ */ new Map();
    for (let i = 0; i < count; i++) {
      const e = table2 + i * each;
      let name = "";
      for (let c = 0; c < 20 && v.getUint16(e + 5 + 2 * c, true); c++) name += String.fromCharCode(v.getUint16(e + 5 + 2 * c, true));
      const offset = v.getUint32(e + 45, true);
      const size = v.getUint32(e + 49, true);
      if (offset + size > file.length) throw new Error(`its entry ${name} lies outside the file`);
      parts.set(name.toLowerCase(), file.subarray(offset, offset + size));
    }
    const plain = file[start + 19] !== 0;
    const wanted = ["flashhead", "flashdata", "flashboot"].map((n) => {
      const d = parts.get(n);
      if (!d) throw new Error(`the loader has no ${n} entry`);
      const whole = Math.floor(d.length / SECTOR4) * SECTOR4;
      const out = new Uint8Array(Math.ceil(d.length / 2048) * 2048);
      out.set(d);
      if (plain) out.set(rc4Sectors(d.subarray(0, whole)));
      return out;
    });
    const block = new Uint8Array(wanted.reduce((n, d) => n + d.length, 0));
    let to = 0;
    for (const d of wanted) {
      block.set(d, to);
      to += d.length;
    }
    return block;
  }
  throw new Error("its tables cannot be read");
}
var SPARSE_MAGIC = 3978755898;
function sparsePieces(src) {
  const view = (at2, n) => {
    const d = src.read(at2, n);
    return new DataView(d.buffer, d.byteOffset, d.byteLength);
  };
  if (src.size < 28) throw new Error("the sparse image is too short");
  const h = view(0, 28);
  const fileHeader = h.getUint16(8, true);
  const chunkHeader = h.getUint16(10, true);
  const blockBytes = h.getUint32(12, true);
  const blocks = h.getUint32(16, true);
  const chunks = h.getUint32(20, true);
  if (h.getUint32(0, true) !== SPARSE_MAGIC || h.getUint16(4, true) !== 1 || fileHeader < 28 || chunkHeader < 12 || blockBytes === 0 || blockBytes % SECTOR4) {
    throw new Error("the sparse image has a header that cannot be read");
  }
  const out = [];
  let at = fileHeader;
  let block = 0;
  for (let i = 0; i < chunks; i++) {
    if (at + chunkHeader > src.size) throw new Error(`the sparse image ends early, at chunk ${i + 1} of ${chunks}`);
    const c = view(at, 12);
    const type = c.getUint16(0, true);
    const count = c.getUint32(4, true);
    const total = c.getUint32(8, true);
    const data = at + chunkHeader;
    const bytes = count * blockBytes;
    if (total < chunkHeader || at + total > src.size) throw new Error(`the sparse image ends early, in chunk ${i + 1} of ${chunks}`);
    const piece = { sector: block * blockBytes / SECTOR4, sectors: bytes / SECTOR4 };
    if (type === 51905) {
      if (total - chunkHeader !== bytes) throw new Error(`chunk ${i + 1} of the sparse image has a wrong length`);
      if (count) out.push({ ...piece, read: (o, n) => src.read(data + o, n) });
    } else if (type === 51906) {
      if (total - chunkHeader < 4) throw new Error(`chunk ${i + 1} of the sparse image has a wrong length`);
      const four = src.read(data, 4).slice();
      if (count) out.push({ ...piece, read: (o, n) => Uint8Array.from({ length: n }, (_, k) => four[(o + k) % 4]) });
    } else if (type !== 51907 && type !== 51908) throw new Error(`chunk ${i + 1} of the sparse image has an unknown type`);
    if (type !== 51908) block += count;
    at += total;
  }
  if (block !== blocks) throw new Error(`the sparse image holds ${block} of ${blocks} blocks`);
  return out;
}

// src/rockusb/runner.ts
var DEFAULT_BLOCK = 128;
var MAX_BLOCK_SECTORS = 2048;
var UBI = 592003669;
var TABLE_SECTORS = 34;
function serialOf(d) {
  const last = d.instance.split("\\").pop() ?? "";
  return last && !last.includes("&") ? last : null;
}
var WrongBoard = class extends Error {
};
var usable = (d) => d.service.toLowerCase() === "rockusb";
var hex4 = (n) => n.toString(16).padStart(4, "0");
function createRockusbRunner(t, o) {
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = o.now ?? (() => performance.now());
  const block = Math.min(MAX_BLOCK_SECTORS, Math.max(1, Math.floor(o.blockSectors ?? DEFAULT_BLOCK) || DEFAULT_BLOCK));
  const random = o.random ?? ((n) => crypto.getRandomValues(new Uint8Array(n)));
  const files = /* @__PURE__ */ new Map();
  const sources = /* @__PURE__ */ new Map();
  const sinks = /* @__PURE__ */ new Map();
  let next = 1;
  let shown = "";
  let open = null;
  let who = null;
  let table2 = null;
  let checked = false;
  let wrote = false;
  let fault = null;
  const noted = /* @__PURE__ */ new Set();
  t.note = (line) => {
    if (!noted.has(line)) {
      noted.add(line);
      o.log(`USB: ${line}.`);
    }
  };
  const needsAnswer = () => {
    if (!who) throw new Error("the loader on the board has not answered rfi, so nothing is read or written");
  };
  const list = async () => {
    const all = await t.list();
    const line = all.length === 0 ? "USB: Windows lists no device with vendor ID 2207." : `USB: ${all.map((d) => `${hex4(d.vid)}:${hex4(d.pid)} ${serialOf(d) !== null ? "with" : "without"} a serial number, driver ${d.service || "none"}`).join("; ")}`;
    if (line !== shown) {
      shown = line;
      o.log(line);
    }
    return all.filter(usable);
  };
  const theOne = (boards) => {
    if (boards.length === 0) throw new Error("no board on the Rockusb driver");
    if (boards.length > 1) throw new Error("more than one board on the Rockusb driver");
    if (boards[0].pid !== o.pid) {
      throw new WrongBoard(`The connected board has the USB ID 2207:${hex4(boards[0].pid)}, the chosen one 2207:${hex4(o.pid)}. Connect the board you chose.`);
    }
    return boards[0];
  };
  const close = async () => {
    open = null;
    await t.close().catch(() => {
    });
  };
  const changed = (what) => new WrongBoard(`The connected board is not the one that was read before (${what}). Start again.`);
  const sameFlash = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  async function reach() {
    if (open) return;
    const d = theOne(await list());
    if (who && d.location !== who.location) throw changed(`USB port ${d.location || "?"}, before ${who.location || "?"}`);
    await t.open(d.path);
    open = d;
    if (!who) return;
    const f = await flashInfo(t);
    if (!sameFlash(f, who.flash)) throw changed(`${f.sectors} sectors, before ${who.flash.sectors}`);
  }
  async function onBoard(fn) {
    try {
      await reach();
      return await fn();
    } catch (e) {
      await close();
      throw e;
    }
  }
  async function beforeWriting() {
    if (!checked) {
      const f = await flashInfo(t);
      if (!sameFlash(f, who.flash)) throw changed(`${f.sectors} sectors, before ${who.flash.sectors}`);
      if (table2) {
        const now2 = await readLba(t, 0, TABLE_SECTORS);
        if (!now2.every((x, i) => x === table2[i])) throw changed("another partition table");
      }
      checked = true;
    }
    wrote = true;
  }
  async function blocks(what, lba, sectors, one) {
    const from = now();
    let longest = 0;
    let done = 0;
    let count = 0;
    const summary = () => {
      const ms = Math.max(1e-3, now() - from);
      const mb = done * SECTOR2 / 1e6;
      return `${mb.toFixed(1)} MB in ${(ms / 1e3).toFixed(1)} s, ${(mb * 1e3 / ms).toFixed(1)} MB/s; blocks of ${block * SECTOR2 / 1024} KiB, ${(ms / Math.max(1, count)).toFixed(2)} ms on average, ${longest.toFixed(1)} ms at most`;
    };
    while (done < sectors) {
      const n = Math.min(block, sectors - done);
      const at = now();
      try {
        await one(lba + done, n, done);
      } catch (e) {
        o.log(`${what}: stopped at sector ${lba + done} (${n * SECTOR2} bytes asked), ${done * SECTOR2} of ${sectors * SECTOR2} bytes done before it.`);
        o.log(`${what}: ${summary()}.`);
        throw e;
      }
      longest = Math.max(longest, now() - at);
      done += n;
      count++;
    }
    if (done !== sectors) throw new Error(`${done} of ${sectors} sectors were confirmed by the board`);
    if (sectors * SECTOR2 > 1 << 20) o.log(`${what}: ${summary()}.`);
  }
  const num = (s) => {
    if (s === void 0 || !/^(0x[0-9a-f]+|\d+)$/i.test(s)) throw new Error(`"${s ?? ""}" is not a number`);
    const n = Number(s);
    if (n > 4294967295) throw new Error(`${s} is too large`);
    return n;
  };
  const commands = {
    // Always "Maskrom": with "Loader" the write flow would take the loader as running without asking (rfi).
    async ld(_a, say) {
      const boards = await list();
      if (open && !boards.some((d) => d.path === open.path)) await close();
      if (boards.length === 0) {
        say("not found any devices!");
        return;
      }
      if (boards.length === 1) theOne(boards);
      boards.forEach((d, i) => say(`DevNo=${i + 1}	Vid=0x${d.vid.toString(16)},Pid=0x${d.pid.toString(16)},LocationID=${d.location || "?"}	Maskrom`));
    },
    async db([path], say) {
      const file = files.get(path);
      if (!file) throw new Error(`no such file: ${path}`);
      await close();
      try {
        const d = theOne(await list());
        await t.open(d.path);
        await sendLoader(t, file, sleep);
      } finally {
        await close();
      }
      say("Downloading bootloader succeeded.");
      await sleep(1e3);
    },
    async rfi(_a, say) {
      const f = await onBoard(() => flashInfo(t));
      if (who && !sameFlash(f, who.flash)) {
        table2 = null;
        checked = false;
      }
      who = { location: open.location, flash: f };
      say("Flash Info:");
      say(`	Manufacturer: ${makerName(f.maker)}, value=${f.maker.toString(16).toUpperCase().padStart(2, "0")}`);
      say(`	Flash Size: ${Math.floor(f.sectors / 2048)} MB`);
      say(`	Flash Size: ${f.sectors} Sectors`);
    },
    async wl([where, path], say) {
      const lba = num(where);
      const src = sources.get(path);
      if (!src) throw new Error(`no such file: ${path}`);
      const sectors = Math.ceil(src.size / SECTOR2);
      if (!Number.isSafeInteger(src.size) || sectors < 1) throw new Error(`the data to write has ${src.size} bytes`);
      needsAnswer();
      if (lba + sectors > 4294967296) throw new Error("the data does not fit a 32-bit sector number");
      if (src.size >= 4) {
        const m = src.read(0, 4);
        const magic = new DataView(m.buffer, m.byteOffset, 4).getUint32(0, true);
        if (magic === UBI) throw new Error("a UBI image cannot be written through the Rockusb driver");
        if (magic === SPARSE_MAGIC) {
          const pieces = sparsePieces(src);
          if (pieces.some((p) => lba + p.sector + p.sectors > 4294967296)) throw new Error("the data does not fit a 32-bit sector number");
          await onBoard(async () => {
            await beforeWriting();
            for (const p of pieces) await blocks("Write (sparse image)", lba + p.sector, p.sectors, async (at, n, index) => {
              await writeLba(t, at, p.read(index * SECTOR2, n * SECTOR2));
            });
          });
          say("Write LBA from file (100%)");
          return;
        }
      }
      await onBoard(async () => {
        await beforeWriting();
        await blocks("Write", lba, sectors, async (at, n, index) => {
          const pos = index * SECTOR2;
          const want = Math.min(n * SECTOR2, src.size - pos);
          const got = src.read(pos, want);
          if (got.length !== want) throw new Error(`the image gave ${got.length} of ${want} bytes at ${pos}`);
          let data = got;
          if (want < n * SECTOR2) {
            data = new Uint8Array(n * SECTOR2);
            data.set(got);
          }
          await writeLba(t, at, data);
        });
      });
      say("Write LBA from file (100%)");
    },
    // The partition table of a factory image, from its parameter.txt: both copies.
    async gpt([path], say) {
      const file = files.get(path);
      if (!file) throw new Error(`no such file: ${path}`);
      needsAnswer();
      await onBoard(async () => {
        const disk = who.flash.sectors;
        const g = factoryGpt(new TextDecoder("latin1").decode(file), disk, random);
        await beforeWriting();
        await writeLba(t, 0, g.primary);
        await writeLba(t, disk - 33, g.backup);
      });
      say("Writing gpt succeeded.");
    },
    // The boot loader of a factory image, at sector 64.
    async ul([path], say) {
      const file = files.get(path);
      if (!file) throw new Error(`no such file: ${path}`);
      const data = loaderBlock(file);
      needsAnswer();
      await onBoard(async () => {
        if (!await takesNewLoader(t)) throw new Error("the board does not take this kind of boot loader");
        await beforeWriting();
        await blocks("Boot loader", 64, data.length / SECTOR2, (at, n, index) => writeLba(t, at, data.subarray(index * SECTOR2, (index + n) * SECTOR2)));
      });
      say("Upgrading loader succeeded.");
    },
    async rl([where, count, path], say) {
      const lba = num(where);
      const sectors = num(count);
      const sink = sinks.get(path);
      if (!sink) throw new Error(`no such file: ${path}`);
      if (sectors < 1) throw new Error("nothing to read");
      needsAnswer();
      const first = lba === 0 && sectors >= TABLE_SECTORS && !wrote ? new Uint8Array(TABLE_SECTORS * SECTOR2) : null;
      await onBoard(() => blocks("Read", lba, sectors, async (at, n) => {
        const d = (await readLba(t, at, n)).slice();
        if (first && at < TABLE_SECTORS) first.set(d.subarray(0, (TABLE_SECTORS - at) * SECTOR2), at * SECTOR2);
        sink.write(d);
      }));
      if (first) table2 = first;
      say("Read LBA to file (100%)");
    },
    async cs([code], say) {
      const n = num(code);
      needsAnswer();
      table2 = null;
      if (!await onBoard(() => changeStorage(t, n))) throw new Error(`storage ${n} is not available`);
      say("Change Storage OK.");
    },
    async rd(_a, say) {
      needsAnswer();
      try {
        await onBoard(() => resetDevice(t));
      } finally {
        who = null;
        table2 = null;
        checked = false;
        await close();
      }
      say("Reset Device OK.");
    }
  };
  return {
    wrote: () => wrote,
    fault: () => fault,
    async run(args) {
      noted.clear();
      const lines = [];
      const say = (l) => {
        lines.push(l);
      };
      const c = Object.hasOwn(commands, args[0]) ? commands[args[0]] : null;
      const quiet = args[0] === "ld";
      try {
        if (!c) throw new Error("this command is not available through the Rockusb driver");
        await c(args.slice(1), say);
        if (!quiet) for (const l of lines) o.log(l);
        return { code: 0, lines };
      } catch (e) {
        const line = `${args[0]} failed: ${String(e?.message ?? e)}`;
        lines.push(line);
        o.log(line);
        if (e instanceof WrongBoard || e instanceof HelperGone) fault = String(e.message);
        if (quiet || fault !== null) throw e;
        return { code: 1, lines };
      }
    },
    mountSource(s) {
      const p = `source-${next++}`;
      sources.set(p, s);
      return p;
    },
    mountSink(s) {
      const p = `sink-${next++}`;
      sinks.set(p, s);
      return p;
    },
    writeFile(name, data) {
      files.set(name, data);
      return name;
    }
  };
}
export {
  CODE,
  HelperGone,
  HelperTransport,
  MAX_FRAME,
  OP,
  WrongBoard,
  createRockusbRunner,
  isRequest,
  portExchange
};
