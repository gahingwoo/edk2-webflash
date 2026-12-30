// SPDX-License-Identifier: GPL-2.0-only
// The header of a FIT (flattened image tree) of U-Boot's mkimage.
import { t } from './i18n.js?v=WASM_HASH';

const SECTOR = 512;

// An error for the user: `why`, and that nothing was written.
export const nothing = (why) => Object.assign(new Error(t('flash.nothing', { why })), { why });

// The FIT at sector fitLba, read from `bytes`, which start there:
//   headerEnd   end of the header, in bytes from sector 0
//   images      name -> { at, size } for the images with external data, `at`
//               in bytes from sector 0 (data-position from
//               the start of the FIT, or data-offset after the header rounded
//               up to 4 bytes)
//   embedded    names of the images whose data is inside the header
//   noData      names of the images with no data, or external data without
//               a data-size
//   config      description of the default configuration, '' without one
// A header that cannot be walked to its end is refused.
export function parseFit(bytes, fitLba) {
  const fit = fitLba * SECTOR;
  const head = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bad = () => nothing(t('flash.fitBad', { lba: fitLba }));
  if (head.byteLength < 40 || head.getUint32(0) !== 0xd00dfeed) throw nothing(t('flash.noFit', { lba: fitLba }));
  const total = head.getUint32(4), offStruct = head.getUint32(8), offStrings = head.getUint32(12);
  if (total > head.byteLength) throw nothing(t('flash.fitLarge'));
  if (total < 40 || offStruct < 40 || offStruct >= total || offStrings > total || offStruct % 4) throw bad();
  const str = (o, end) => {
    let e = o;
    while (e < end && bytes[e]) e++;
    if (e >= end) throw bad();
    return new TextDecoder().decode(bytes.subarray(o, e));
  };
  const path = [];
  const props = {}, configs = {};
  let defaultConfig = '';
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
      const text = () => new TextDecoder().decode(bytes.subarray(p, p + len)).replace(/\0+$/, '');
      if (path.length === 3 && path[1] === 'images') {
        const im = (props[path[2]] ||= {});
        if (name === 'data') im.data = true;
        else if (len === 4) im[name] = head.getUint32(p);
      } else if (path[1] === 'configurations') {
        if (path.length === 2 && name === 'default') defaultConfig = text();
        if (path.length === 3 && name === 'description') configs[path[2]] = text();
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
  return { headerEnd: fit + total, images, embedded, noData, config: configs[defaultConfig] ?? '' };
}
