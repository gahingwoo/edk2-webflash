// SPDX-License-Identifier: GPL-2.0
// Which computer and browser the page is open on, and what a file from it is.

export const SYSTEMS = ['windows', 'macos', 'linux'];

// 'windows', 'macos', 'linux', or 'other': a phone, a tablet, a Chromebook.
export function detectSystem(nav = globalThis.navigator) {
  const platform = nav?.userAgentData?.platform || '';
  const ua = nav?.userAgent || '';
  if (/Android|iPhone|iPad|iPod|CrOS/.test(ua) || /Android|Chrome ?OS/i.test(platform)) return 'other';
  if (platform === 'Windows' || /Windows/.test(ua)) return 'windows';
  // An iPad calls itself a Mac; a Mac has no touch screen.
  if (platform === 'macOS' || /Macintosh/.test(ua)) return nav?.maxTouchPoints > 1 ? 'other' : 'macos';
  if (platform === 'Linux' || /Linux|X11/.test(ua)) return 'linux';
  return 'other';
}

// 'Firefox' or 'Safari', which have no WebUSB, else ''.
export function browserName(nav = globalThis.navigator) {
  const ua = nav?.userAgent || '';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Safari\//.test(ua) && !/Chrom(e|ium)\/|Edg/.test(ua)) return 'Safari';
  return '';
}

// Files that would be written as they are and never start a board: archives,
// Windows files, factory images. Returns the kind, or null for a raw image.
export async function wrongFile(file) {
  const b = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const starts = (...x) => x.every((v, i) => b[i] === v);
  const text = (from, n) => file.slice(from, from + n).text();
  if (starts(0xfd, 0x37, 0x7a, 0x58, 0x5a) || starts(0x1f, 0x8b) || starts(0x50, 0x4b, 3, 4) || starts(0x28, 0xb5, 0x2f, 0xfd)
    || starts(0x42, 0x5a, 0x68) || starts(0x37, 0x7a, 0xbc, 0xaf)) return 'packed';
  if ((await text(0, 5)) === 'MSWIM' || (await text(32769, 5)) === 'CD001') return 'windows';
  if (/^RK(FW|AF)$/.test(await text(0, 4))) return 'factory';
  return null;
}

// Above this a file is a system, not firmware, and Maskrom Studio is the
// better tool. It is also where the loader's read answers end being right.
export const LARGE_FILE = 32 * 1024 * 1024;
