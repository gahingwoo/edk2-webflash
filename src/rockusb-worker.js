// The Rockusb runner in a worker, answering the same calls as worker.js does
// for the WASM tool (mountBlob, umount, run, sleep), so runFlash() is the
// same on Windows. The protocol is Maskrom Studio's (rockusb.js); this file
// only reads the image in pieces and reports progress. It is a worker because
// the protocol reads the image synchronously, which FileReaderSync can do here.
//
// Requests go over the port of `init` to the page, which passes them to the
// helper (helper.js).
import { CODE, HelperTransport, createRockusbRunner, portExchange } from './rockusb.js?v=WASM_HASH';

const PIECE = 4 * 1024 * 1024;
let transport = null;
let runner = null;
let productId = null; // the USB product ID of the chosen board: no other one is opened
let location = null;  // its USB port, once its loader has answered: nor is one on another port
let listed = [];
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

function guarded(inner) {
  return {
    async list() { return (listed = await inner.list()); },
    async open(path) {
      const pid = parseInt(/pid_([0-9a-f]{4})/i.exec(path)?.[1] || '', 16);
      if (pid !== productId) throw new Error('the connected board is not the chosen one');
      if (location !== null && listed.find((d) => d.path === path)?.location !== location) throw new Error('the board is on another USB port than before');
      await inner.open(path);
    },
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
    transport = guarded(new HelperTransport(portExchange(port, emit)));
    runner = createRockusbRunner(transport, { log: emit });
    return {};
  },
  expect(p) { productId = p.productId; location = p.location ?? null; return {}; },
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
      return { exitCode: r.code, lines: r.lines };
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
    const { code } = await runner.run(['rl', String(lba), String(sectors), sink]);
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
