#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0
"""Put the Windows helper on the site: the program, its source and notices,
and helper.json with the size and SHA-256 the page shows.

    python3 scripts/pack-helper.py flash-helper.exe _site/helper
"""
import hashlib
import json
import os
import shutil
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE = ['helper/flash-helper.cpp', 'helper/rockusb-core.h', 'helper/build.sh', 'helper/NOTICE.txt', 'LICENSE']


def main(exe, out):
    os.makedirs(out, exist_ok=True)
    name = os.path.basename(exe)
    shutil.copy(exe, os.path.join(out, name))
    with zipfile.ZipFile(os.path.join(out, 'flash-helper-source.zip'), 'w', zipfile.ZIP_DEFLATED) as z:
        for f in SOURCE:
            # A fixed date, so the same source gives the same file.
            z.writestr(zipfile.ZipInfo('flash-helper/' + os.path.basename(f), (2026, 1, 1, 0, 0, 0)), open(os.path.join(ROOT, f), 'rb').read())
    shutil.copy(os.path.join(ROOT, 'helper/NOTICE.txt'), out)
    data = open(exe, 'rb').read()
    info = {'file': name, 'size': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'source': 'flash-helper-source.zip'}
    with open(os.path.join(out, 'helper.json'), 'w') as f:
        json.dump(info, f, indent=1)
    print(json.dumps(info))


if __name__ == '__main__':
    main(*sys.argv[1:])
