// SPDX-License-Identifier: GPL-2.0
// A pretend RK3576 board on WebUSB for tests/wasm.test.html, from Maskrom
// Studio (https://github.com/gahingwoo/maskrom-studio, test/fake-rockchip.ts
// at d161aad, GPL-2.0), compiled to JavaScript. It speaks the part of the
// protocol that rkdeveloptool uses here. It is a model, not a recording.
const SECTOR = 512;
const CBW_SIGN = 1128420181;
const CSW_SIGN = 1396855637;
class Storage {
  constructor(size) {
    this.size = size;
  }
  blocks = /* @__PURE__ */ new Map();
  static BLOCK = 1 << 20;
  write(offset, data) {
    let done = 0;
    while (done < data.length) {
      const pos = offset + done;
      const bi = Math.floor(pos / Storage.BLOCK);
      const bo = pos % Storage.BLOCK;
      let b = this.blocks.get(bi);
      if (!b) {
        b = new Uint8Array(Storage.BLOCK);
        this.blocks.set(bi, b);
      }
      const n = Math.min(Storage.BLOCK - bo, data.length - done);
      b.set(data.subarray(done, done + n), bo);
      done += n;
    }
  }
  read(offset, length) {
    const out = new Uint8Array(length);
    let done = 0;
    while (done < length) {
      const pos = offset + done;
      const bi = Math.floor(pos / Storage.BLOCK);
      const bo = pos % Storage.BLOCK;
      const n = Math.min(Storage.BLOCK - bo, length - done);
      const b = this.blocks.get(bi);
      if (b) out.set(b.subarray(bo, bo + n), done);
      done += n;
    }
    return out;
  }
}
function deviceDescriptor(loader, productId) {
  const b = new Uint8Array(18);
  const v = new DataView(b.buffer);
  b[0] = 18;
  b[1] = 1;
  v.setUint16(2, loader ? 513 : 512, true);
  b[7] = 64;
  v.setUint16(8, 8711, true);
  v.setUint16(10, productId, true);
  v.setUint16(12, 256, true);
  b[17] = 1;
  return v;
}
function configDescriptor() {
  const b = new Uint8Array([
    9,
    2,
    32,
    0,
    1,
    1,
    0,
    128,
    50,
    9,
    4,
    0,
    0,
    2,
    255,
    6,
    5,
    0,
    7,
    5,
    129,
    2,
    0,
    2,
    0,
    7,
    5,
    1,
    2,
    0,
    2,
    0
  ]);
  return new DataView(b.buffer);
}
export class FakeBoard {
  constructor(opts) {
    this.opts = opts;
    for (const [code, size] of Object.entries(opts.storages)) this.storages.set(Number(code), new Storage(size));
    this.current = opts.defaultStorage;
    this.devices = [opts.loaderAlreadyRunning ? new FakeUsbDevice(this, true, false) : new FakeUsbDevice(this, false)];
  }
  storages = /* @__PURE__ */ new Map();
  current;
  loaderBytes = 0;
  resets = 0;
  loaderTimer = void 0;
  devices = [];
  log = [];
  /** What navigator.usb looks like for this board. */
  usb() {
    return { getDevices: async () => [...this.devices] };
  }
  loaderDone() {
    this.devices = [];
    if (this.opts.stayAway) return;
    setTimeout(() => {
      this.devices = [new FakeUsbDevice(this, true, !this.opts.loaderLooksLikeMaskrom)];
    }, 300);
  }
  contents(code, length) {
    return this.storages.get(code).read(0, length);
  }
}
class FakeUsbDevice {
  constructor(board, loader, showsAsLoader = loader) {
    this.board = board;
    this.loader = loader;
    this.showsAsLoader = showsAsLoader;
    this.usbVersionSubminor = showsAsLoader ? 1 : 0;
    this.productId = board.opts.productId ?? 13582;
  }
  vendorId = 8711;
  productId;
  serialNumber = "";
  opened = false;
  configuration = { configurationValue: 1 };
  usbVersionMajor = 2;
  usbVersionMinor = 0;
  usbVersionSubminor;
  pending = null;
  inQueue = [];
  async open() {
    this.opened = true;
  }
  async close() {
    this.opened = false;
  }
  async selectConfiguration() {
  }
  async claimInterface() {
  }
  async releaseInterface() {
  }
  async reset() {
  }
  async clearHalt() {
  }
  async controlTransferIn(setup, length) {
    if (setup.requestType === "standard" && setup.request === 6) {
      const type = setup.value >> 8;
      const d = type === 1 ? deviceDescriptor(this.showsAsLoader, this.productId) : type === 2 ? configDescriptor() : null;
      if (!d) return { status: "stall", data: new DataView(new ArrayBuffer(0)) };
      return { status: "ok", data: new DataView(d.buffer, 0, Math.min(length, d.byteLength)) };
    }
    return { status: "stall", data: new DataView(new ArrayBuffer(0)) };
  }
  async controlTransferOut(setup, data) {
    if (!this.loader && setup.requestType === "vendor" && setup.request === 12) {
      this.board.loaderBytes += data.byteLength;
      if (setup.index === 1138) {
        clearTimeout(this.board.loaderTimer);
        this.board.loaderTimer = setTimeout(() => {
          this.board.log.push("loader started");
          this.board.loaderDone();
        }, 200);
      }
      return { status: "ok", bytesWritten: data.byteLength };
    }
    return { status: "stall", bytesWritten: 0 };
  }
  csw(tag, status = 0) {
    const b = new Uint8Array(13);
    const v = new DataView(b.buffer);
    v.setUint32(0, CSW_SIGN, true);
    v.setUint32(4, tag, true);
    b[12] = status;
    this.inQueue.push(b);
  }
  async transferOut(_ep, data) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
    if (!this.loader) return { status: "stall", bytesWritten: 0 };
    if (this.pending && this.pending.op === 21) {
      const p = this.pending;
      const st = this.board.storages.get(this.board.current);
      if (p.addr * SECTOR + bytes.length > st.size) {
        this.csw(p.tag, 1);
      } else {
        st.write(p.addr * SECTOR, bytes);
        this.csw(p.tag, this.board.opts.writeStatus ?? 0);
      }
      this.pending = null;
      return { status: "ok", bytesWritten: bytes.length };
    }
    const v = new DataView(bytes.buffer);
    if (bytes.length !== 31 || v.getUint32(0, true) !== CBW_SIGN) return { status: "stall", bytesWritten: 0 };
    const tag = v.getUint32(4, true);
    const len = v.getUint32(8, true);
    const op = bytes[15];
    const reserved = bytes[16];
    const addr = v.getUint32(17, false);
    const count = v.getUint16(22, false);
    const cmd = { op, tag, addr, count, reserved, len };
    this.board.log.push(`cmd 0x${op.toString(16)}`);
    switch (op) {
      case 42: {
        if (this.board.storages.has(reserved)) this.board.current = reserved;
        this.csw(tag, 0);
        break;
      }
      case 43: {
        const b = new Uint8Array(4);
        new DataView(b.buffer).setUint32(0, 1 << this.board.current, true);
        this.inQueue.push(b);
        this.csw(tag);
        break;
      }
      case 26: {
        const b = new Uint8Array(11);
        const dv = new DataView(b.buffer);
        dv.setUint32(0, this.board.storages.get(this.board.current).size / SECTOR, true);
        dv.setUint16(4, 1024, true);
        b[6] = 4;
        b[10] = 1;
        this.inQueue.push(b);
        this.csw(tag);
        break;
      }
      case 21:
        this.pending = cmd;
        break;
      case 20: {
        const st = this.board.storages.get(this.board.current);
        const off = addr * SECTOR;
        const data2 = st.read(off, count * SECTOR);
        const { corruptReadAt, fillerFrom, badRead } = this.board.opts;
        if (badRead && badRead.lba === addr && badRead.times > 0) {
          badRead.times--;
          this.inQueue.push(data2);
          this.csw(tag, 1);
          break;
        }
        if (corruptReadAt !== void 0 && corruptReadAt >= off && corruptReadAt < off + data2.length) {
          data2[corruptReadAt - off] ^= 255;
        }
        if (fillerFrom !== void 0) {
          for (let i = Math.max(0, fillerFrom - off); i < data2.length; i++) data2[i] = 204;
        }
        this.inQueue.push(data2);
        this.csw(tag, this.board.opts.readStatus ?? 0);
        break;
      }
      case 255:
        this.board.resets++;
        this.csw(tag);
        break;
      default:
        this.csw(tag, 1);
    }
    return { status: "ok", bytesWritten: bytes.length };
  }
  async transferIn(_ep, length) {
    const next = this.inQueue.shift();
    if (!next) return { status: "stall", data: new DataView(new ArrayBuffer(0)) };
    if (next.length > length) {
      this.inQueue.unshift(next.subarray(length));
      return { status: "ok", data: new DataView(next.buffer, next.byteOffset, length) };
    }
    return { status: "ok", data: new DataView(next.buffer, next.byteOffset, next.length) };
  }
}
