#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0
"""The texts and pictures shared with Maskrom Studio, taken from one commit of
https://github.com/gahingwoo/maskrom-studio:

    src/shared-texts.js   the texts in KEYS, from src/renderer/messages*.ts
    assets/boards/*.jpg   the pads to short, from resources/boards

Both are kept in this repository, so the site builds without the other one. Do
not edit them here: change them there, set COMMIT and run this again.

    scripts/update-maskrom.py            write them
    scripts/update-maskrom.py --check    compare them with that commit

MASKROM_STUDIO names a local checkout to read the commit from, instead of
GitHub. Needs git.
"""
import ast
import os
import re
import subprocess
import sys
import tempfile

COMMIT = 'd217dee463447628f629c6a3d64e7b394b8fc853'
FILES = ['messages.ts', 'messages-flow.ts', 'messages-help.ts']
PICTURES = ['tspi3m-maskrom.jpg', 'tspi1m-maskrom.jpg']
KEYS = """
help.what help.close
help.maskrom help.maskrom.text help.uefi help.uefi.text help.keepParts help.keepParts.text help.storage help.storage.text
help.usbDriver.text@darwin
cf.title cf.board cf.erase cf.keep cf.now.fw cf.install cf.time cf.time.short cf.tick cf.tick.fw cf.more cf.checked cf.stop
s.ready.cable s.ready.dark s.ready.photo
s.ready.tspi3m.1 s.ready.tspi3m.2 s.ready.alt.tspi3m s.ready.alt.tspi3m.1 s.ready.alt.tspi3m.2 s.ready.alt.tspi3m.3
s.ready.tspi1m.1 s.ready.tspi1m.2 s.ready.tspi1m.3 s.ready.alt.tspi1m s.ready.alt.tspi1m.1 s.ready.alt.tspi1m.2
result.partly
""".split()

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STRING = r"'(?:[^'\\\n]|\\.)*'"


def quote(s):
    return "'" + s.replace('\\', '\\\\').replace("'", "\\'") + "'"


def texts(show):
    source = '\n'.join(show(f'src/renderer/{f}').decode() for f in FILES)
    out = []
    for key in KEYS:
        found = re.findall(r"^  '%s': d\(\s*(%s),\s*(%s),?\s*\)," % (re.escape(key), STRING, STRING), source, re.M)
        if len(found) != 1:
            sys.exit(f'{key}: found {len(found)} times in Maskrom Studio {COMMIT[:7]}')
        en, zh = (ast.literal_eval(s) for s in found[0])
        out.append(f"  '{key}': [{quote(en)}, {quote(zh)}],\n")
    return f"""// SPDX-License-Identifier: GPL-2.0
// Built by scripts/update-maskrom.py from src/renderer/messages*.ts of Maskrom Studio. Do not edit.
//   https://github.com/gahingwoo/maskrom-studio
//   commit {COMMIT} (GPL-2.0)
export const SHARED = {{
{''.join(out)}}};
""".encode()


def main():
    with tempfile.TemporaryDirectory() as tmp:
        repo = os.environ.get('MASKROM_STUDIO')
        if not repo:
            repo = tmp
            subprocess.run(['git', 'init', '-q', tmp], check=True)
            subprocess.run(['git', '-C', tmp, 'fetch', '-q', '--depth=1', 'https://github.com/gahingwoo/maskrom-studio', COMMIT], check=True)
        def show(path):
            return subprocess.run(['git', '-C', repo, 'show', f'{COMMIT}:{path}'], check=True, stdout=subprocess.PIPE).stdout
        files = {'src/shared-texts.js': texts(show)}
        files.update({f'assets/boards/{p}': show(f'resources/boards/{p}') for p in PICTURES})
    differ = 0
    for path, data in files.items():
        full = os.path.join(ROOT, path)
        if '--check' in sys.argv:
            with open(full, 'rb') as f:
                if f.read() != data:
                    differ = 1
                    print(f'{path} differs from Maskrom Studio {COMMIT[:7]}')
            continue
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, 'wb') as f:
            f.write(data)
        print(path, len(data))
    return differ


if __name__ == '__main__':
    sys.exit(main())
