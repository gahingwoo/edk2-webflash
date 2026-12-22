#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0
"""The page on Windows through the USB helper, in headless Chrome that says it
is on Windows, against tests/sim_helper.py. No board and no real helper.

    python3 tests/rockusb_web.py [SHOTS_DIR]

CHROME names the browser, as in tests/browser.py. The page is served from
localhost; for the permission tests Chrome is told that this address is a
public one, so its Local Network Access rules apply.
"""
import hashlib
import http.server
import json
import os
import shutil
import sys
import tempfile
import threading
import time

import browser
from sim_helper import Board, Helper

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIB = 1 << 20
IMAGE = b''.join(i.to_bytes(4, 'little') * 128 for i in range(32 * MIB // 512))
RELEASE = {'tag': '9.9.9', 'url': 'https://example.com', 'images': {'tspi3m': {
    'version': '9.9.9', 'file': 'tspi3m-emmc-edk2.img', 'size': len(IMAGE), 'sha256': hashlib.sha256(IMAGE).hexdigest()}}}
EXTRA = {
    '/tspi3m-emmc-edk2.img': IMAGE,
    '/firmware.json': json.dumps({'channels': {'stable': RELEASE}, 'release': '9.9.9', 'images': {'tspi3m': '9.9.9'}}).encode(),
    '/helper/helper.json': json.dumps({'file': 'flash-helper.exe', 'size': 300000, 'sha256': 'ab' * 32, 'source': 'flash-helper-source.zip'}).encode(),
}
LINUX_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36'
WINDOWS_UA = LINUX_UA.replace('X11; Linux x86_64', 'Windows NT 10.0; Win64; x64')
failures = 0


def check(cond, name):
    global failures
    failures += not cond
    print(('PASS ' if cond else 'FAIL ') + name, flush=True)


class Files(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a):
        super().__init__(*a, directory=ROOT)

    def do_GET(self):
        body = EXTRA.get(self.path.split('?')[0])
        if body is None:
            return super().do_GET()
        self.send_response(200)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Files)
threading.Thread(target=server.serve_forever, daemon=True).start()
PORT = server.server_address[1]
ORIGIN = f'http://localhost:{PORT}'
PUBLIC = [f'--ip-address-space-overrides=127.0.0.1:{PORT}=public,[::1]:{PORT}=public']


class Page:
    def __init__(self, path, ua=WINDOWS_UA, platform='Windows', arch='x86', args=(), permission=None):
        def setup(ws):
            ws.call('Emulation.setUserAgentOverride', userAgent=ua, userAgentMetadata={
                'platform': platform, 'platformVersion': '15.0.0', 'architecture': arch, 'model': '', 'mobile': False})
            if permission:
                ws.call('Browser.setPermission', permission={'name': 'loopback-network'}, setting=permission, origin=ORIGIN)
        self.p, self.prof, self.ws = browser.open_page(ORIGIN + path, args, setup)

    def __enter__(self):
        self.wait("document.querySelector('#board-radios input') !== null", 'the page')
        return self

    def __exit__(self, *_):
        try:
            self.ws.call('Browser.close')
        except Exception:
            self.p.kill()
        self.p.wait()
        shutil.rmtree(self.prof, ignore_errors=True)

    def js(self, code):
        return browser.evaluate(self.ws, code)

    def wait(self, code, what, seconds=30):
        end = time.time() + seconds
        while time.time() < end:
            try:
                if self.js(code):
                    return True
            except RuntimeError:
                pass
            time.sleep(0.1)
        print(f'  waited {seconds} s for {what}; notice: {self.js("document.getElementById(\'notices\')?.innerText")!r}')
        return False

    def text(self, i):
        return self.js(f"document.getElementById('{i}').innerText")

    def notice(self, words, seconds=15):
        return self.wait(f"document.getElementById('notices').innerText.includes({json.dumps(words)})", words, seconds)

    def click(self, i):
        self.js(f"document.getElementById('{i}').click()")

    def review(self, target='uefi'):
        self.click('board-tspi3m')
        self.click('next')
        self.click('target-' + target)

    def write(self):
        self.wait("!document.getElementById('next').disabled", 'the write button')
        self.click('next')

    def finished(self, seconds=120):
        self.wait("/^(Written|Stopped)$/.test(document.getElementById('progress-title').textContent)", 'the end of the write', seconds)
        return self.js("document.getElementById('progress-title').textContent")

    def shot(self, name):
        if len(sys.argv) > 1:
            import base64
            time.sleep(0.5)
            with open(os.path.join(sys.argv[1], name + '.png'), 'wb') as f:
                f.write(base64.b64decode(self.ws.call('Page.captureScreenshot', format='png')['data']))


def connected(helper, **kw):
    page = Page('/?rockusb=1' + helper.link(), **kw).__enter__()
    page.js("localStorage.setItem('lang', 'en')")
    page.wait("document.getElementById('helper-connect') !== null", 'the connect button')
    page.click('helper-connect')
    return page


# The flag, and the other systems.
with Page('/') as p:
    check(p.notice('not supported on Windows'), 'Windows without the flag: writing stays off')
    check(not p.js("document.getElementById('notices').innerText.includes('helper')"), 'Windows without the flag: no word of the helper')
with Page('/?rockusb=1', ua=LINUX_UA, platform='Linux') as p:
    time.sleep(1)
    check('helper' not in p.js("document.getElementById('notices').innerText").lower(), 'Linux with the flag: no helper')
with Page('/?rockusb=1', arch='arm') as p:
    check(p.notice('Windows on Arm cannot'), 'Windows on Arm stays blocked')
with Page('/?rockusb=1') as p:
    check(p.notice('ab' * 32) and p.notice('More info') and p.js("document.getElementById('helper-download').getAttribute('href')").startswith('./helper/flash-helper.exe'),
          'without the helper: download, SmartScreen note and SHA-256')
    p.shot('get-en')
    p.click('lang-toggle')
    check(p.notice('仍要运行'), 'the same in Chinese')
    p.shot('get-zh')

# A whole write.
b = Board()
h = Helper(ORIGIN, [b])
with connected(h) as p:
    check(p.js('location.href') == ORIGIN + '/?rockusb=1' and p.js('self.helperLink === undefined'), 'the token is out of the address bar')
    check(not h.connected or h.token not in p.js('JSON.stringify([location.href, {...sessionStorage}, {...localStorage}])'), 'the token is stored nowhere')
    p.review()
    check(p.notice('ready'), 'a board on Rockusb is ready')
    p.click('next')
    p.shot('ready')
    p.write()
    check(p.finished() == 'Written', 'whole write: the page says Written')
    p.shot('written')
    log = p.js("document.getElementById('log').textContent")
    check(b.image(0, len(IMAGE) // 512) == IMAGE and b.written == len(IMAGE), 'whole write: the storage holds the image, each sector written once')
    check(len(b.sent[0x471]) > 1000 and len(b.sent[0x472]) > 1000 and b.resets == 1, 'whole write: loader sent, board reset')
    check('Everything written was read back' in p.text('run-alert') and 'Read back and compared: 33554432 of 33554432 bytes' in log, 'whole write: read back, all of it')
    check('$ Rockusb db' in log and '$ Rockusb wl 0' in log and 'rkdeveloptool' not in log, 'whole write: the log names the way used')
    check(h.largest < 70000, f'whole write: 64 KiB of data per message (largest {h.largest} bytes)')
check(h.ended.wait(5), 'closing the page ends the connection')
h.close()

# The loader already runs: rfi answers, so it is not sent again.
b = Board(loader=True)
h = Helper(ORIGIN, [b])
with connected(h) as p:
    p.review()
    p.click('next')
    p.write()
    check(p.finished() == 'Written' and b.sent[0x471] == b'' and b.written == len(IMAGE), 'a running loader is not sent again')
h.close()

# A short write.
b = Board()
h = Helper(ORIGIN, [b], short_at=5 * MIB)
with connected(h) as p:
    p.review()
    p.click('next')
    p.write()
    check(p.finished() == 'Stopped' and 'write it again' in p.text('run-alert') and b.resets == 0, 'a short write is a failure, and the board is not reset')
    log = p.js("document.getElementById('log').textContent")
    check('send the data' in log and '32768 bytes transferred' in log and 'stopped at sector 10240' in log, 'a short write: the log has the step, the bytes and the sector')
h.close()

# What is read back is not what was written.
b = Board(corrupt=40000)
h = Helper(ORIGIN, [b])
with connected(h) as p:
    p.review()
    p.click('next')
    p.write()
    said = p.finished() == 'Stopped' and p.text('run-alert')
    check(said and 'sector 40000' in said and 'as partly written' in said and b.resets == 0, f'a difference in the read-back is a failure: {said}')
h.close()

# Too large for the storage.
b = Board(sectors=32 * MIB // 512 - 1)
h = Helper(ORIGIN, [b])
with connected(h) as p:
    p.review()
    p.click('next')
    p.write()
    said = p.finished() == 'Stopped' and p.text('run-alert')
    check(said and 'does not fit' in said and 'Nothing was written' in said and b.written == 0, f'an image larger than the flash: {said}')
h.close()

# A write the board ends with status 2.
b = Board()
h = Helper(ORIGIN, [b], status_at=5 * MIB)
with connected(h) as p:
    p.review()
    p.click('next')
    p.write()
    said = p.finished() == 'Stopped' and p.text('run-alert')
    check(said and 'as partly written' in said and b.resets == 0 and 'phase error' in p.js("document.getElementById('log').textContent"), f'status 2 is no success: {said}')
h.close()

# Another board takes its place: after the loader answered, after the page's
# check, and after the runner's own check, when the write has begun.
for nth, words in [(1, 'Nothing was written'), (2, 'Nothing was written'), (3, 'as partly written')]:
    b, other = Board(loader=True), Board(loader=True, port=2)
    h = Helper(ORIGIN, [b])

    def swap(n, h=h, other=other, nth=nth):
        if n == nth:
            h.boards = [other]
    h.after_rfi = swap
    with connected(h) as p:
        p.review()
        p.click('next')
        p.write()
        said = p.finished() == 'Stopped' and p.text('run-alert')
        check(said and words in said and b.written == other.written == 0, f'a board swapped after answer {nth} is not written: {said}')
    h.close()

# The connection is lost in the middle.
b = Board()
h = Helper(ORIGIN, [b], drop_at=5 * MIB)
with connected(h) as p:
    p.review()
    p.click('next')
    p.write()
    check(p.finished() == 'Stopped' and 'partly written' in p.text('run-alert') and 'lost' in p.text('run-alert'), 'a lost connection: may be partly written')
    check(p.notice('no longer connected') and p.js("document.getElementById('next').disabled"), 'a lost connection: start the helper again, no write until then')
    p.shot('lost')
h.close()

# No board, and the drivers.
h = Helper(ORIGIN)
with connected(h) as p:
    check(p.notice('helper is connected'), 'connected, no board chosen yet')
    p.review()
    p.click('next')
    check(p.notice('No board is connected') and p.js("document.getElementById('next').disabled"), 'no board: nothing can be written')
    p.shot('no-board')
    for boards, words, name in [([Board(service='WinUSB')], 'uninstall the board', 'WinUSB: how to go back'),
                                ([Board(service='')], 'DriverInstall.exe', 'no driver: DriverAssistant'),
                                ([Board(service='libusbK')], 'on the libusbK driver', 'another driver is named'),
                                ([Board(pid=0x350a)], '2207:350a', 'another chip is not the chosen board'),
                                ([Board(), Board()], 'More than one', 'two boards')]:
        h.boards = boards
        check(p.notice(words) and p.js("document.getElementById('next').disabled"), name)
    h.boards = [Board()]
    check(p.notice('ready') and p.wait("!document.getElementById('next').disabled", 'the write button'), 'a board that appears is found')
    check(not any(x.opened for x in h.boards), 'looking for boards opens none')
h.close()

# A file larger than memory: 5 GB, sparse on this disk, cut off after 200 MiB.
with tempfile.TemporaryDirectory() as d:
    big = os.path.join(d, 'big.img')
    with open(big, 'wb') as f:
        f.write(IMAGE)
        f.truncate(5 * 10 ** 9 + 1)
    b = Board(loader=True)
    h = Helper(ORIGIN, [b], short_at=200 * MIB)
    with connected(h) as p:
        p.review('custom')
        root = p.ws.call('DOM.getDocument')['root']['nodeId']
        node = p.ws.call('DOM.querySelector', nodeId=root, selector='#file-input')['nodeId']
        p.ws.call('DOM.setFileInputFiles', nodeId=node, files=[big])
        p.wait("document.getElementById('file-name').textContent.includes('big.img')", 'the file')
        p.click('next')
        p.click('ack')
        p.write()
        check(p.finished() == 'Stopped' and b.written == 200 * MIB and b.image(0, len(IMAGE) // 512) == IMAGE, 'a 5 GB file is read in pieces while it is written')
        check('of 5000000512 bytes' in p.js("document.getElementById('log').textContent"), 'a 5 GB file: the size is right, rounded up to a sector')
    h.close()

# A file of 40 MiB: only its first 32 MiB can be read back.
with tempfile.TemporaryDirectory() as d:
    name = os.path.join(d, 'forty.img')
    with open(name, 'wb') as f:
        f.write(IMAGE + IMAGE[:8 * MIB])
    b = Board(loader=True)
    h = Helper(ORIGIN, [b])
    with connected(h) as p:
        p.review('custom')
        root = p.ws.call('DOM.getDocument')['root']['nodeId']
        node = p.ws.call('DOM.querySelector', nodeId=root, selector='#file-input')['nodeId']
        p.ws.call('DOM.setFileInputFiles', nodeId=node, files=[name])
        p.wait("document.getElementById('file-name').textContent.includes('forty.img')", 'the file')
        p.click('next')
        p.click('ack')
        p.write()
        said = p.finished() == 'Written' and p.text('run-alert')
        check(said and 'Only the first 32 MiB' in said and 'could not be checked' in said and b.written == 40 * MIB, f'past 32 MiB the page says it is not checked: {said}')
    h.close()

# The browser's permission for local addresses.
b = Board()
h = Helper(ORIGIN, [b])
with connected(h, args=PUBLIC, permission='denied') as p:
    check(p.notice('did not allow the connection') and not h.connected, 'a refused permission: the page says how to allow it')
    p.shot('refused')
    p.ws.call('Browser.setPermission', permission={'name': 'loopback-network'}, setting='granted', origin=ORIGIN)
    p.click('helper-connect')
    check(p.notice('helper is connected') and h.connected, 'allowed afterwards: connects with the same token')
h.close()
h = Helper(ORIGIN, [b])
with Page('/?rockusb=1' + h.link(), args=PUBLIC, permission='granted') as p:
    check(p.notice('helper is connected'), 'allowed before: connects by itself')
h.close()

# The helper is not there, or takes nobody.
h = Helper('http://localhost:1', [b])
with connected(h) as p:
    check(p.notice('does not answer') and h.refused == ['origin'], 'a helper that refuses this page')
h.close()

print(f'{failures} check(s) failed' if failures else 'all checks passed')
sys.exit(1 if failures else 0)
