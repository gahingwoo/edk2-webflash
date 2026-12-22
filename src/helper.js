// SPDX-License-Identifier: GPL-2.0
// Windows: the link between the page and the USB helper (helper/), a small
// program on this computer that reaches the board through Rockchip's Rockusb
// driver. WebUSB cannot use that driver. Off unless the address has ?rockusb=1.
//
// The helper opens the page with its port and token after "#helper=". A script
// in index.html takes them out of the address before anything else runs.
//
// Chrome and Edge rules this relies on:
// - ws:// to a loopback address from an https page is no mixed content:
//   https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access
// - a public page that connects there needs the user's permission. Chrome's
//   plan for WebSocket was version 147:
//   https://groups.google.com/a/chromium.org/g/blink-dev/c/O6GMKt44Ups
//   The permission is "loopback-network" in the Permissions API:
//   https://wicg.github.io/local-network-access/
// - Edge follows: https://learn.microsoft.com/deployedge/ms-edge-local-network-access
// A refusal reaches the page only as a failed connection, so the permission
// is asked for by name before and after. A browser that does not know the name
// gives 'unknown'.
//
// The WebSocket is here and not in the worker, so the browser's question
// belongs to the page and the button that led to it.
import { createFlashWorker } from './proxy.js?v=WASM_HASH';
import { isRequest, OP } from './rockusb.js?v=WASM_HASH';
import { t } from './i18n.js?v=WASM_HASH';

export const PROTOCOL = 'flash-helper.1';
const WORKER_URL = new URL('./rockusb-worker.js?v=WASM_HASH', import.meta.url).href;
// Longer than a transfer's own timeout, its cancelling and the reset of the pipes: past it the helper itself hangs.
const MARGIN_MS = 15000;

export function flagOn(search = location.search) {
  return new URLSearchParams(search).get('rockusb') === '1';
}

// "PORT,TOKEN" as the helper gives it, or null.
export function parseLink(text) {
  const m = /^(\d{4,5}),([0-9a-f]{64})$/.exec(text || '');
  const port = m ? +m[1] : 0;
  return port >= 1024 && port <= 65535 ? { port, token: m[2] } : null;
}

export async function localPermission(nav = navigator) {
  try { return (await nav.permissions.query({ name: 'loopback-network' })).state; } catch (e) { return 'unknown'; }
}

// Windows on Arm: Rockchip has no driver for it.
export async function onArm(nav = navigator) {
  try { return (await nav.userAgentData.getHighEntropyValues(['architecture'])).architecture === 'arm'; } catch (e) { return false; }
}

const limitOf = (r) => ((r[0] === OP.vendor || r[0] === OP.bulk) && r.length >= 5
  // A bulk command is up to three transfers, each with this timeout.
  ? new DataView(r.buffer, r.byteOffset, r.byteLength).getUint32(1, true) * (r[0] === OP.bulk ? 3 : 1) : 15000) + MARGIN_MS;

// Joins an open WebSocket and one end of a MessageChannel, whose other end
// the worker has. One request, then its answer. onGone(why) is called once.
export function bridge(ws, port, onGone) {
  let timer = null, busy = false, over = false;
  const gone = (why) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    port.postMessage({ gone: why });
    ws.close();
    onGone(why);
  };
  port.onmessage = ({ data }) => {
    if (over) return;
    if (!isRequest(data) || busy) { gone('A USB request was not understood.'); return; }
    busy = true;
    const ms = limitOf(data);
    timer = setTimeout(() => gone(`The USB helper did not answer in ${Math.round(ms / 1000)} s.`), ms);
    ws.send(data);
  };
  ws.onmessage = ({ data }) => {
    if (over) return;
    if (!busy || !(data instanceof ArrayBuffer) || data.byteLength < 1) { gone('The USB helper sent something else than an answer.'); return; }
    busy = false;
    clearTimeout(timer);
    port.postMessage({ answer: new Uint8Array(data) }, [data]);
  };
  ws.onclose = (e) => gone(`The connection to the USB helper ended (code ${e.code}).`);
}

// Connects and starts the worker. Rejects when there is no connection: the
// caller asks localPermission() why. There is no time limit: the browser may
// be asking the user.
export async function connectHelper({ port, token }, { onLog, onGone }) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, [PROTOCOL, token]);
  ws.binaryType = 'arraybuffer';
  // The helper ends with the connection. When the tab goes to another page the
  // browser may keep this one, and leave the connection open: close it here.
  window.addEventListener('pagehide', () => ws.close());
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onclose = () => reject(new Error('no connection to the USB helper'));
  });
  const channel = new MessageChannel();
  let tool = null, lost = false;
  bridge(ws, channel.port1, (why) => { lost = true; onLog(why); onGone(); });
  tool = await createFlashWorker({ workerUrl: WORKER_URL, init: { port: channel.port2 }, transfer: [channel.port2], onStdout: onLog, onStderr: onLog });

  let wrote = false;
  return {
    ...tool,
    toolName: 'Rockusb',
    async run(args) {
      if (args[0] === 'db') wrote = false;
      if (args[0] === 'wl') wrote = true;
      let r;
      try { r = await tool.run(args); } catch (e) {
        onLog(e.message);
        // Every sector was confirmed before the reset: only the restart is missing.
        if (args[0] === 'rd') return { exitCode: 1 };
        throw lost ? new Error(t(wrote ? 'helper.lost.writing' : 'helper.lost.before')) : e;
      }
      if (r.wrongBoard && args[0] !== 'rd') {
        throw Object.assign(new Error(t('helper.changed', { what: /\((.*)\)/.exec(r.wrongBoard)?.[1] || r.wrongBoard })), { beforeWrite: !r.wrote });
      }
      return r;
    },
    async call(method, params) {
      try { return await tool.call(method, params); } catch (e) {
        throw lost ? new Error(t(wrote ? 'helper.lost.writing' : 'helper.lost.before')) : e;
      }
    },
    async compare({ path }, lba, sectors) {
      try { return await tool.call('compare', { path, lba, sectors }); } catch (e) {
        onLog(e.message);
        throw new Error(t('helper.lost.writing'));
      }
    },
    newJob() { wrote = false; },
    close() { ws.close(); tool.terminate(); },
  };
}

// What the USB devices with vendor ID 2207 mean for a board with this product ID.
export function boardStatus(devices, productId) {
  const usable = devices.filter((d) => d.service.toLowerCase() === 'rockusb');
  if (usable.length > 1) return { status: 'several' };
  const d = usable[0] || devices.find((x) => x.pid === productId) || devices[0];
  if (!d) return { status: 'none' };
  if (d.pid !== productId) return { status: 'otherChip', id: d.pid.toString(16).padStart(4, '0') };
  const service = d.service.toLowerCase();
  if (service === 'rockusb') return { status: 'ready' };
  return { status: service === 'winusb' ? 'winusb' : service ? 'otherDriver' : 'noDriver', service: d.service };
}

// In place of navigator.usb in runFlash(): the helper finds the board itself.
// Whether the loader runs is known only from an answer to rfi; a serial
// number or "Loader" in a listing proves nothing.
export function helperUsb(rk, { sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), timeout = 20000 } = {}) {
  // The board as it was when its loader first answered. Its port before the
  // loader is not compared: the board comes back as another USB device.
  // The runner holds the same board open from then on; this is checked besides.
  let productId = null, board = null;
  const flashSize = async () => {
    const r = await rk.run(['rfi']);
    // The helper opens a board for one program at a time.
    if ((r.lines || []).some((l) => /Windows error 170\b/.test(l))) throw beforeWrite(t('helper.busy'));
    if (r.exitCode !== 0) return null;
    return Number(/Flash Size:\s*(\d+)\s*Sectors/.exec((r.lines || []).join('\n'))?.[1] || 0);
  };
  const present = async () => {
    const { devices } = await rk.call('devices');
    const usable = devices.filter((d) => d.service.toLowerCase() === 'rockusb');
    return usable.length === 1 ? usable[0] : null;
  };
  const beforeWrite = (text) => Object.assign(new Error(text), { beforeWrite: true });
  async function loaderRuns() {
    const before = await present();
    const sectors = before && await flashSize();
    if (sectors === null) return false;
    const d = await present();
    if (!d) return false;
    if (d.pid !== productId || d.location !== before.location) throw beforeWrite(t('helper.changed', { what: d.location }));
    if (!sectors) throw beforeWrite(t('helper.noSize'));
    board = { pid: d.pid, location: d.location, sectors };
    return true;
  }
  return {
    flashSectors: () => board.sectors,
    // The same board as when the loader answered: product ID, port and flash size.
    async checkBoard() {
      let what = null;
      const d = await present();
      if (!d) what = '-';
      else if (d.pid !== board.pid) what = `USB ID ${d.pid.toString(16)}`;
      else if (d.location !== board.location) what = d.location;
      else {
        const sectors = await flashSize();
        if (sectors !== board.sectors) what = `rfi: ${sectors ?? '-'}`;
      }
      if (what) throw Object.assign(new Error(t('helper.changed', { what })), { changed: true });
    },
    async requestDevice({ filters: [filter] }) {
      rk.newJob?.();
      productId = filter.productId;
      board = null;
      await rk.call('job', { productId });
      const { devices } = await rk.call('devices');
      const s = boardStatus(devices, productId);
      if (s.status !== 'ready') throw new Error(t('flash.nothing', { why: t(`helper.board.${s.status}`, s) }));
      return { productName: 'Rockchip', productId, loaderRuns: await loaderRuns() };
    },
    finish: () => rk.call('endJob'),
    async waitForLoader() {
      for (let waited = 0; waited < timeout; waited += 1000) {
        await sleep(1000);
        if (await loaderRuns()) return;
      }
      throw new Error(t('helper.notBack'));
    },
  };
}
