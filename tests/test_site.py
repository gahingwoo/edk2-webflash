#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""What the page asks for is on the site, and every text is there in both languages.

A missing file or text shows up only when somebody comes to that step: a
loader that is not copied is a 404 with the board already in MaskROM mode.
Reads the sources; needs no browser and no network, and takes milliseconds.

    python3 -m unittest tests.test_site -v                       all of it
    python3 -m unittest tests.test_site.Texts.test_used -v       one of them
"""
import importlib.util
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read(*path):
    with open(os.path.join(ROOT, *path), encoding='utf-8') as f:
        return f.read()


def bundler():
    spec = importlib.util.spec_from_file_location('bundle_firmware', os.path.join(ROOT, 'scripts', 'bundle-firmware.py'))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


SHARED = 'shared-texts.js'
JS = {n: read('src', n) for n in sorted(os.listdir(os.path.join(ROOT, 'src'))) if n.endswith('.js')}
HTML = read('index.html')
DEPLOY = read('.github', 'workflows', 'deploy.yml')
BOARDS = JS['boards.js']


def no_comments(js):
    return re.sub(r'(^|\s)//[^\n]*', r'\1', js)


def messages():
    """key -> [English, Chinese] of i18n.js and shared-texts.js, the escapes left as they are."""
    text = r"""(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")"""
    table = '\n'.join(JS[f].split(start, 1)[1].split('\n};', 1)[0] for f, start in [('i18n.js', 'const M = {'), (SHARED, 'export const SHARED = {')])
    found = {m[1]: [m[2] or m[3], m[4] or m[5]] for m in re.finditer(r"^  '([\w.@]+)': \[%s,\s*%s,?\s*\]," % (text, text), table, re.M)}
    keys = re.findall(r"^  '([\w.@]+)':", table, re.M)
    return found, keys


class Files(unittest.TestCase):
    def test_copied(self):
        """Every loader and image boards.js names is copied to the site, or put there by the bundler."""
        b = bundler()
        bundled = {f for _, f in b.BOARDS.values()} | {v[2] for v in b.OTHER_BOARDS.values()} | {b.MSK_PADS[1]}
        named = set(re.findall(r"(?:loader|file|href): '([^':]+)'", no_comments(BOARDS)))
        self.assertIn('rk3576_spl_loader.bin', named)
        copied = set(re.findall(r'^\s*cp (\S+)\s+_site/\s*$', DEPLOY, re.M))
        for f in sorted(named - bundled):
            with self.subTest(file=f):
                self.assertIn(f, copied, f'deploy.yml, "Assemble site", does not copy {f}: the page would get a 404')
                self.assertTrue(os.path.exists(os.path.join(ROOT, f)), f'{f} is not in the repository')

    def test_boards(self):
        """The boards with a UEFI image are those the bundler gets one for, under the same file name."""
        b = bundler()
        want = {k: v[1] for k, v in b.BOARDS.items()} | {k: v[2] for k, v in b.OTHER_BOARDS.items()}
        page = {}
        for board, file in re.findall(r"image: '(\w+)', file: '([^']+)'", BOARDS):
            self.assertEqual(page.setdefault(board, file), file, f'{board} has two file names')
        self.assertEqual(page, want, 'src/boards.js and scripts/bundle-firmware.py disagree')

    def test_page_files(self):
        """index.html and the scripts load only files that exist."""
        for f in re.findall(r'(?:href|src)="((?:src|assets)/[^"?]+)', HTML):
            with self.subTest(file=f):
                self.assertTrue(os.path.exists(os.path.join(ROOT, f)), f'index.html loads {f}, which is not there')
        for name, js in JS.items():
            for f in re.findall(r"(?:from|new URL\() ?'\./([\w-]+\.js)", js):
                self.assertIn(f, JS, f'src/{name} loads ./{f}, which is not there')

    def test_cache(self):
        """Every script is loaded with ?v=WASM_HASH. Without it a browser mixes files of two deploys, and a module
        loaded under two addresses is there twice, each with a language of its own."""
        for name, js in JS.items():
            for f in re.findall(r"""(?:from|import|new URL\()\s*\(?\s*['"](\.[^'"]+)['"]""", no_comments(js)):
                self.assertTrue(f.endswith('?v=WASM_HASH'), f'src/{name} loads {f} without ?v=WASM_HASH')
        for f in re.findall(r'(?:href|src)="((?:src|assets)/[^"]+)"', HTML):
            self.assertTrue(f.endswith('?v=WASM_HASH'), f'index.html loads {f} without ?v=WASM_HASH')


class Texts(unittest.TestCase):
    def test_read(self):
        """This test reads every entry of i18n.js; one it cannot read has only one language, or another shape."""
        found, keys = messages()
        self.assertEqual(sorted(set(keys) - set(found)), [], 'not of the form \'key\': [\'English\', \'Chinese\'],')
        self.assertEqual(len(keys), len(set(keys)), 'a key is there twice; the second one wins')

    def test_used(self):
        """Every text the page asks for is in i18n.js. The page shows the bare key otherwise."""
        found, _ = messages()
        used = set()
        for js in JS.values():
            used |= set(re.findall(r"\bt\('([\w.@]+)'", no_comments(js)))
            used |= set(re.findall(r"'((?:step|alert|channel|review|flash|status|fw|board|win|cf|run|next|note|sys|s\.ready|notice)\.[\w.]+)'", no_comments(js)))
        used |= {f'help.{i}{end}' for i in re.findall(r'data-help-slot="(\w+)"', HTML) + ['uboot', 'whole', 'keepParts', 'uefi', 'spi', 'storage', 'sha'] for end in ('', '.text')}
        used |= {f'next.{n}' for n in re.findall(r"stop\('(\w+)', ", JS['flash.js'])}
        used |= {f'file.{k}{end}' for k in re.findall(r"return '(\w+)';", JS['system.js'].split('wrongFile', 1)[1]) for end in ('', '.title')}
        used |= set(re.findall(r'data-i18n(?:-\w+)?="([^"]+)"', HTML))
        self.assertGreater(len(used), 80)
        self.assertEqual(sorted(used - set(found)), [], 'not in src/i18n.js')

    def test_placeholders(self):
        """Both languages have the same {placeholders}, both are filled in, and neither has an en or em dash."""
        for key, (en, zh) in messages()[0].items():
            with self.subTest(key=key):
                self.assertTrue(en and zh)
                self.assertEqual(sorted(set(re.findall(r'\{\w+\}', en))), sorted(set(re.findall(r'\{\w+\}', zh))))
                self.assertNotRegex(en + zh, '[\u2013\u2014]')

    def test_boards_both(self):
        """Every text of boards.js that is a sentence is an L(English, Chinese)."""
        src = no_comments(BOARDS)
        for word in ('label', 'note', 'erases', 'done', 'maskromNote', 'text'):
            for m in re.finditer(r"\b%s: (['\"])" % word, src):
                line = src[src.rfind('\n', 0, m.start()) + 1:src.find('\n', m.start())].strip()
                self.fail(f'src/boards.js: {word} is in one language only: {line[:100]}')


if __name__ == '__main__':
    unittest.main()
