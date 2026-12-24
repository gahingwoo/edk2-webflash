// SPDX-License-Identifier: GPL-2.0-only
// The order in which firmware is written, so that a power cut at any sector
// leaves a board that can still be recovered without guessing what is there.
// Pure: sectors in, steps out. Every writer (this page, Maskrom Studio, the
// update from the running system) is tested against the same vectors,
// tests/safe-write-order.json, format "safe-write-order/1".
//
//   unit      sectors per write: 1 on eMMC and SD, 8 on SPI NOR (a 4 KiB block)
//   regions   in the order they are written: FIT B (its body, then its
//             header) if the image has one, the idblock at sector 1088, the
//             idblock at sector 64, FIT A, then a stale FIT B to clear. Each:
//               name, lba, sectors
//               differ        [[first sector in the region, count], ...]: what
//                             differs from the medium; everything when the
//                             medium cannot be read
//               markOnMedium  "zero" when the first unit holds zeros already
//               keep          [[lba, count], ...] on the medium, never written
//               clear         true: only take the mark away
//
// A region is written as: mark off (its first unit to zeros), every other
// unit that differs, lowest first, then the first unit last, then a flush.
// Without its first unit a region is no idblock and no FIT, so a half-written
// one is never started. A region in which nothing differs is not touched.
export function planSafeOrder({ unit = 1, regions }) {
  const steps = [];
  for (const r of regions) {
    const zero = r.markOnMedium === 'zero';
    if (r.clear) {
      if (!zero) steps.push({ do: 'zero', lba: r.lba, sectors: unit, region: r.name }, { do: 'flush', region: r.name });
      continue;
    }
    const units = Math.ceil(r.sectors / unit);
    const differs = new Array(units).fill(false);
    for (const [first, count] of r.differ || []) {
      for (let u = Math.floor(first / unit); u * unit < first + count && u < units; u++) differs[u] = true;
    }
    const kept = (u) => (r.keep || []).some(([lba, count]) => r.lba + u * unit < lba + count && lba < r.lba + (u + 1) * unit);
    for (let u = 0; u < units; u++) if (kept(u)) differs[u] = false;
    if (!differs.some(Boolean)) continue;
    if (!zero) steps.push({ do: 'zero', lba: r.lba, sectors: unit, region: r.name });
    for (let u = 1; u < units; u++) {
      if (!differs[u]) continue;
      let end = u;
      while (end + 1 < units && differs[end + 1]) end++;
      steps.push({ do: 'write', lba: r.lba + u * unit, sectors: Math.min((end + 1) * unit, r.sectors) - u * unit, region: r.name });
      u = end;
    }
    steps.push({ do: 'write', lba: r.lba, sectors: Math.min(unit, r.sectors), region: r.name }, { do: 'flush', region: r.name });
  }
  return steps;
}
