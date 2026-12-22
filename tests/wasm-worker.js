// SPDX-License-Identifier: GPL-2.0
// src/worker.js with a pretend board as its navigator.usb, for
// wasm.test.html. The board's options are in the address, as JSON; what the
// board holds is asked over a BroadcastChannel named there.
import { FakeBoard } from './fake-usb.js';
import '../src/worker.js?v=WASM_HASH'; // looks at navigator.usb only when a command runs

const query = new URLSearchParams(self.location.search);
const board = new FakeBoard(JSON.parse(query.get('board')));
Object.defineProperty(self.navigator, 'usb', { value: board.usb(), configurable: true });
const channel = new BroadcastChannel(query.get('channel'));
channel.onmessage = ({ data }) => {
  if (data.ask) channel.postMessage({ bytes: board.contents(1, data.ask), log: board.log, resets: board.resets, loaderBytes: board.loaderBytes });
};
