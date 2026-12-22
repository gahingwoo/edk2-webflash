// SPDX-License-Identifier: GPL-2.0
// The Rockusb runner in a worker, answering the same calls as worker.js does
// for the WASM tool (mountBlob, umount, run, sleep), so runFlash() is the
// same on Windows. The protocol is Maskrom Studio's (rockusb.js); this file
// only reads the image in pieces and reports progress. It is a worker because
// the protocol reads the image synchronously, which FileReaderSync can do here.
//
// Requests go over the port of `init` to the page, which passes them to the
// helper (helper.js).
import { CODE, HelperTransport, WrongBoard, createRockusbRunner, portExchange } from './rockusb.js?v=WASM_HASH';

const PIECE = 4 * 1024 * 1024;
let transport = null;
let runner = null;    // one per job: it holds the board open from its first answer to the reset
let writing = null;   // { total, done, shown } in bytes, while `wl` runs
const mounts = new Map(); // path -> { blob, source }
let next = 1;

const emit = (text) => self.postMessage({ id: null, type: 'stdout', data: { text } });

// A Blob as the runner reads it, 4 MiB in memory at a time however large it is.
export function blobSource(blob) {
  const reader = new FileReaderSync();
  let from = 0, piece = new Uint8Array(0);
  return {
    size: blob.size,
    read(position, length) {
      if (position < from || position + length > from + piece.length) {
        from = position;
        piece = new Uint8Array(reader.readAsArrayBuffer(blob.slice(from, Math.min(blob.size, from + Math.max(PIECE, length)))));
      }
      return piece.subarray(position - from, position - from + length);
    },
  };
}

// The transport, with progress. Which board may be opened is the runner's matter.
function counted(inner) {
  return {
    list: () => inner.list(),
    open: (path) => inner.open(path),
    vendor: (...a) => inner.vendor(...a),
    async bulk(cbw, out, inLength, timeout) {
      const r = await inner.bulk(cbw, out, inLength, timeout);
      // Progress counts what the board confirmed (status 0), not what was sent.
      if (writing && cbw[15] === CODE.writeLba && r.status[12] === 0) {
        writing.done += out.length;
        const percent = Math.min(99, Math.floor((writing.done * 100) / writing.total));
        if (percent !== writing.shown) emit(`Write LBA from file (${writing.shown = percent}%)`);
      }
      return r;
    },
    close: () => inner.close(),
  };
}

const methods = {
  init({ port }) {
    transport = counted(new HelperTransport(portExchange(port, emit)));
    return {};
  },
  // A new job for a board with this USB product ID: no other one is opened.
  async job({ productId }) {
    await transport.close();
    runner = createRockusbRunner(transport, { pid: productId, log: emit });
    return {};
  },
  async endJob() { await transport.close(); runner = null; return {}; },
  async devices() { return { devices: await transport.list() }; },
  mountBlob({ name, blob }) {
    const dir = `/${next++}`, path = `${dir}/${name}`;
    mounts.set(path, { blob, source: null });
    return { dir, path };
  },
  umount({ dir }) {
    for (const path of mounts.keys()) if (path.startsWith(dir + '/')) mounts.delete(path);
    return {};
  },
  async run({ args }) {
    const real = [...args];
    const m = mounts.get(real.at(-1));
    if (m && real[0] === 'db') {
      real[real.length - 1] = runner.writeFile('loader.bin', new Uint8Array(await m.blob.arrayBuffer()));
    } else if (m) {
      real[real.length - 1] = (m.source ??= runner.mountSource(blobSource(m.blob)));
    }
    writing = real[0] === 'wl' && m ? { total: m.blob.size, done: 0, shown: -1 } : null;
    try {
      const r = await runner.run(real);
      return { exitCode: r.code, lines: r.lines, wrote: runner.wrote() };
    } catch (e) {
      if (e instanceof WrongBoard) return { exitCode: 1, lines: [], wrote: runner.wrote(), wrongBoard: e.message };
      throw e;
    } finally { writing = null; }
  },
  // Reads sectors back and compares them with the mounted file, whose last
  // sector was filled with zeros. `differs`: the first sector that is not the same.
  async compare({ path, lba, sectors }) {
    const m = mounts.get(path);
    const source = blobSource(m.blob);
    let at = 0, differs = null, shown = -1;
    const sink = runner.mountSink({
      write(chunk) {
        const want = source.read(at, Math.min(chunk.length, m.blob.size - at));
        for (let i = 0; differs === null && i < chunk.length; i++) {
          if (chunk[i] !== (i < want.length ? want[i] : 0)) differs = lba + Math.floor((at + i) / 512);
        }
        at += chunk.length;
        const percent = Math.min(99, Math.floor((at * 100) / (sectors * 512)));
        if (percent !== shown) emit(`Read back (${shown = percent}%)`);
      },
    });
    const { exitCode: code } = await methods.run({ args: ['rl', String(lba), String(sectors), sink] });
    return { exitCode: code === 0 && at !== sectors * 512 ? 1 : code, differs };
  },
  async sleep({ ms }) { await new Promise((ok) => setTimeout(ok, ms)); return {}; },
};

// One call after the other: the helper takes one request at a time.
let last = Promise.resolve();
self.addEventListener('message', ({ data: { id, method, params } }) => {
  last = last.then(async () => {
    try {
      if (!Object.hasOwn(methods, method)) throw new Error('Unknown worker method: ' + method);
      self.postMessage({ id, type: 'ok', data: await methods[method](params ?? {}) });
    } catch (err) {
      self.postMessage({ id, type: 'error', data: { message: String(err?.message ?? err) } });
    }
  });
});
