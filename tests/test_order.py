#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""The write order of firmware (src/safe-order.js) against the vectors every
writer shares, tests/safe-write-order.json.

The file is a copy: Maskrom Studio, the update from the running system and
this page are tested against the same bytes, so its SHA-256 is fixed here.
(While the file says "provisional" in its note it was made here from the
description; the shared one replaces it, and SHA256 below with it.)
The planner below is the description of the format again, in Python; the
JavaScript one is run against the same cases in tests/flash.test.html."""
import hashlib
import json
import os
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
VECTORS = os.path.join(HERE, 'safe-write-order.json')
SHA256 = 'dcba7a22f16ef9de43ffcbcecfc250af8371060a93c3d703618dca7473c5d282'


def plan(unit, regions):
    steps = []
    for r in regions:
        zero = r.get('markOnMedium') == 'zero'
        name = r['name']
        if r.get('clear'):
            if not zero:
                steps += [{'do': 'zero', 'lba': r['lba'], 'sectors': unit, 'region': name}, {'do': 'flush', 'region': name}]
            continue
        units = -(-r['sectors'] // unit)
        differs = [False] * units
        for first, count in r.get('differ', []):
            for u in range(first // unit, units):
                if u * unit >= first + count:
                    break
                differs[u] = True
        for u in range(units):
            a, b = r['lba'] + u * unit, r['lba'] + (u + 1) * unit
            if any(a < lba + count and lba < b for lba, count in r.get('keep', [])):
                differs[u] = False
        if not any(differs):
            continue
        if not zero:
            steps.append({'do': 'zero', 'lba': r['lba'], 'sectors': unit, 'region': name})
        u = 1
        while u < units:
            if differs[u]:
                end = u
                while end + 1 < units and differs[end + 1]:
                    end += 1
                steps.append({'do': 'write', 'lba': r['lba'] + u * unit,
                              'sectors': min((end + 1) * unit, r['sectors']) - u * unit, 'region': name})
                u = end
            u += 1
        steps += [{'do': 'write', 'lba': r['lba'], 'sectors': min(unit, r['sectors']), 'region': name},
                  {'do': 'flush', 'region': name}]
    return steps


class Order(unittest.TestCase):
    def test_copy_is_the_shared_file(self):
        with open(VECTORS, 'rb') as f:
            self.assertEqual(hashlib.sha256(f.read()).hexdigest(), SHA256,
                             'tests/safe-write-order.json is not the shared file; copy it again, never edit it here')

    def test_vectors(self):
        with open(VECTORS) as f:
            v = json.load(f)
        self.assertEqual(v['format'], 'safe-write-order/1')
        self.assertGreaterEqual(len(v['cases']), 8)
        for c in v['cases']:
            with self.subTest(c['name']):
                self.assertEqual(plan(c['input'].get('unit', 1), c['input']['regions']), c['steps'])

    def test_what_the_order_promises(self):
        """In every case: a region's first unit is written after everything else of it, a
        flush ends each region, and no step touches a kept sector."""
        with open(VECTORS) as f:
            v = json.load(f)
        for c in v['cases']:
            unit = c['input'].get('unit', 1)
            for r in c['input']['regions']:
                mine = [s for s in c['steps'] if s['region'] == r['name']]
                if not mine:
                    continue
                with self.subTest(c['name'] + ': ' + r['name']):
                    self.assertEqual(mine[-1], {'do': 'flush', 'region': r['name']})
                    writes = [s for s in mine if s['do'] == 'write']
                    if not r.get('clear'):
                        self.assertEqual((writes[-1]['lba'], writes[-1]['sectors']), (r['lba'], min(unit, r['sectors'])))
                        self.assertTrue(all(s['lba'] > r['lba'] for s in writes[:-1]))
                    for s in mine:
                        if 'lba' in s:
                            self.assertFalse(any(s['lba'] < lba + n and lba < s['lba'] + s['sectors'] for lba, n in r.get('keep', [])))


if __name__ == '__main__':
    unittest.main()
