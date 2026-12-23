#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0
"""The page itself in headless Chrome, with a pretend tool and USB device:
the way to a write, the window before it, the hints for each system, the
question marks, an error, and Chinese. Standard library only.

    CHROME=google-chrome python3 tests/page_test.py
"""
import http.server
import json
import os
import shutil
import sys
import threading
import time

import browser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOL = b"""export default async () => {
  const FS = { mkdir() {}, stat() {}, mount() {}, unmount() {}, rmdir() {}, writeFile() {}, chdir() {}, filesystems: {} };
  return { FS, WORKERFS: {}, callMain: async (args) => (args[0] === 'db' ? 1 : 0) };
};"""
# Seen as Chrome on macOS; the device is in MaskROM mode.
SETUP = """
Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'macOS' } });
Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/146.0.0.0 Safari/537.36' });
window.asked = 0;
Object.defineProperty(navigator, 'usb', { value: { requestDevice: async () => {
  if (!navigator.userActivation.isActive) throw new Error('no click');
  window.asked++;
  return { serialNumber: '', productId: 0x350e, productName: '' };
} } });
"""


class Files(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a):
        super().__init__(*a, directory=ROOT)

    def do_GET(self):
        if self.path.startswith('/dist/rkdeveloptool.js'):
            self.send_response(200)
            self.send_header('Content-Type', 'text/javascript')
            self.end_headers()
            self.wfile.write(TOOL)
        else:
            super().do_GET()

    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'credentialless')
        super().end_headers()

    def log_message(self, *a):
        pass


def main():
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Files)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    process, profile, ws = browser.open_page('about:blank')
    failed = []

    def js(code):
        return browser.evaluate(ws, code)

    def ok(value, name):
        print('PASS' if value else 'FAIL', name)
        if not value:
            failed.append(name)

    def wait(code, name, seconds=15):
        end = time.time() + seconds
        while time.time() < end:
            if js(code):
                return ok(True, name)
            time.sleep(0.1)
        ok(False, name)

    def click(selector):
        """A real click, as the page and the browser's device prompt ask for."""
        at = js(f"""(() => {{ const e = document.querySelector({json.dumps(selector)}); e.scrollIntoView({{ block: 'nearest' }});
          const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }})()""")
        for kind in ('mousePressed', 'mouseReleased'):
            ws.call('Input.dispatchMouseEvent', type=kind, x=at[0], y=at[1], button='left', clickCount=1)

    def text(selector):
        return js(f'document.querySelector({json.dumps(selector)}).innerText')

    def in_sight():
        return js("""['#confirm-tick', '#confirm-go', '#confirm-stop'].every((s) => {
          const r = document.querySelector(s).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; })""")

    try:
        ws.call('Page.addScriptToEvaluateOnNewDocument', source=SETUP)
        ws.call('Page.navigate', url=f'http://localhost:{server.server_address[1]}/')
        wait("!!document.querySelector('#board-tspi3m')", 'the page starts')
        js("localStorage.setItem('lang', 'en')")
        ws.call('Page.reload')
        time.sleep(1)
        wait("document.querySelector('#next')?.disabled && document.documentElement.lang === 'en'", 'no board chosen: no way on')
        click('#board-tspi3m')
        click('#next')
        ok('without a USB stick' in text('#studio-note'), 'Windows: the hint to Maskrom Studio')
        click('[for="target-uefi-keep"]')
        click('.radio-line [data-help="keepParts"]')
        ok('The system and the files stay' in text('.pf-v6-c-popover'), 'a question mark explains')
        ok(js("document.querySelector('#target-uefi-keep').checked"), 'and changes no choice')
        click('#next')
        ok(js("document.querySelectorAll('.pf-v6-c-popover').length === 0"), 'the explanation goes away')
        ok('Mac' in text('#system-text') and 'udevadm' not in text('#system-text'), 'a Mac sees no Linux command')
        ok('RECOVERY' in text('#maskrom-steps') and '0.6.3' in text('#maskrom-steps') and 'MSK' in text('#maskrom-steps'), '3M: the RECOVERY key and the pads')
        click('[data-system="linux"]')
        ok('udevadm' in text('#system-text') and 'macOS' in text('#system-text'), 'Linux chosen: its command, and which system this is')
        wait("!document.querySelector('#next').disabled", 'the tool is loaded')

        click('#next')
        ok(js("document.querySelector('#confirm').open"), 'the question before the write')
        ok('Your files stay' in text('#confirm-body') and 'read back' not in text('#confirm-body').lower(), 'keep: the files stay, the rest is under Details')
        ok(in_sight(), 'the box and the buttons are in sight')
        click('#confirm-tick')
        ok(js("document.querySelector('#confirm-go').disabled"), 'not at once')
        click('#confirm-more-toggle')
        ok('32 MiB' in text('#confirm-more-content'), 'Details say what is read back')
        ok(in_sight(), 'with Details open too')
        for width, height in ((390, 600), (320, 480)):
            ws.call('Emulation.setDeviceMetricsOverride', width=width, height=height, deviceScaleFactor=1, mobile=False)
            ok(in_sight(), f'and at {width}x{height}')
            ok(js('document.querySelector("#confirm-body").scrollWidth <= document.querySelector("#confirm-body").clientWidth'), f'nothing is cut at {width}')
        ws.call('Emulation.clearDeviceMetricsOverride')
        js("document.querySelector('#confirm-go').click()")
        ok(js('asked') == 0, 'a click by a script does not start')
        click('#confirm-stop')
        ok(js("!document.querySelector('#confirm').open && asked === 0"), 'Do not start')

        click('#next')
        ok(js("!document.querySelector('#confirm-tick').checked"), 'asked again: the box is empty')
        click('#confirm-tick')
        wait("!document.querySelector('#confirm-go').disabled", 'after two seconds it can start')
        # The image is not in the repository: the download fails, with one next step.
        click('#confirm-go')
        wait("/Reload this page/.test(document.querySelector('#run-alert').innerText)", 'an error, and what to do')
        ok(js('asked') == 1, 'the device was asked for in the click')
        ok(text('#next') == 'Try again', 'Try again')

        click('#lang-toggle')
        ok('泰山派 3M (TaishanPi 3M)' in text('#review'), 'Chinese: 泰山派')
        click('#next')
        ok('你的文件会保留' in text('#confirm-body') and text('#confirm-stop') == '不开始', 'Chinese: the question')
        ok(js("!/(^|\\s)(help|cf|next|sys|fw|run|s)\\.[\\w.]+/m.test(document.body.innerText)"), 'no bare text key is shown')
    finally:
        try:
            ws.call('Browser.close')
        except Exception:
            process.kill()
        process.wait()
        shutil.rmtree(profile, ignore_errors=True)
    print(f'{len(failed)} failed')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
