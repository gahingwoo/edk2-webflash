# SPDX-License-Identifier: GPL-2.0
"""The page in Chrome with the real Windows helper, without a board. Windows
only: Chrome's own handshake and frames must be what the helper accepts.
The page must be served at http://localhost:8000/ (helper/board-test/serve.ps1).

    python tests/helper_page.py TEST.exe
"""
import json
import os
import re
import subprocess
import sys
import time

import browser

ORIGIN = 'http://localhost:8000'
failures = 0


def check(cond, name):
    global failures
    failures += not cond
    print(('PASS ' if cond else 'FAIL ') + name, flush=True)


def helper():
    p = subprocess.Popen([os.path.abspath(sys.argv[1]), '--no-browser'], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE)
    for line in p.stdout:
        if line.startswith(ORIGIN.encode()):
            return p, line.decode().strip()
    raise SystemExit('the helper ended at its start')


def ended(p):
    try:
        return p.wait(8)
    except subprocess.TimeoutExpired:
        p.kill()
        return None


def wait(ws, js, seconds=30):
    end = time.time() + seconds
    while time.time() < end:
        try:
            if browser.evaluate(ws, js):
                return True
        except RuntimeError:
            pass
        time.sleep(0.2)
    print('  notice:', browser.evaluate(ws, "document.getElementById('notices')?.innerText"))
    return False


# The page itself: connect, no board, close.
p, url = helper()
chrome, _, ws = browser.open_page(url)
check(wait(ws, "document.getElementById('helper-connect') !== null"), 'the page offers to connect')
check(browser.evaluate(ws, 'location.href') == ORIGIN + '/?rockusb=1', 'the token is out of the address bar')
browser.evaluate(ws, "document.getElementById('helper-connect').click(); document.getElementById('board-tspi3m').click()")
check(wait(ws, "document.getElementById('notices').innerText.includes('No board is connected')"), 'connected: the helper lists no board')
time.sleep(5)
check(p.poll() is None and browser.evaluate(ws, "document.getElementById('notices').innerText.includes('No board is connected')"), 'it stays connected')
ws.call('Page.navigate', url='about:blank')
code = ended(p)
check(code == 0, f'the helper ends when the page is left (exit {code})')

# The largest message, as Chrome sends it, and what comes back.
p, url = helper()
port, token = re.search(r'#helper=(\d+),(\w+)$', url).groups()
ws.call('Page.navigate', url=ORIGIN + '/?rockusb=1')
wait(ws, "document.getElementById('board-tspi3m') !== null")
answers = browser.evaluate(ws, """(async () => {
  const s = new WebSocket('ws://127.0.0.1:%s/', ['flash-helper.1', '%s']);
  s.binaryType = 'arraybuffer';
  await new Promise((r, no) => { s.onopen = r; s.onclose = () => no(new Error('refused')); });
  const out = [];
  for (let i = 0; i < 20; i++) {
    const m = new Uint8Array(40 + (1 << 20)), v = new DataView(m.buffer);
    m[0] = 0x42; v.setUint32(1, 1000, true); m.set([0x55, 0x53, 0x42, 0x43], 9); m[9 + 15] = 0x15; v.setUint16(9 + 22, 2048);
    s.send(m);
    const a = new Uint8Array((await new Promise((r, no) => { s.onmessage = r; s.onclose = () => no(new Error('closed')); })).data);
    out.push(new TextDecoder().decode(a.subarray(9)));
  }
  s.close();
  return out;
})()""" % (port, token))
check(answers == ['command: no board is open'] * 20, 'twenty messages of 1 MiB from Chrome arrive whole: ' + json.dumps(answers[:1]))
check(ended(p) == 0, 'the helper ends when the page closes the connection')
try:
    ws.call('Browser.close')
except Exception:
    chrome.kill()
print(f'{failures} check(s) failed' if failures else 'all checks passed')
sys.exit(1 if failures else 0)
