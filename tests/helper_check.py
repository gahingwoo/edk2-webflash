# SPDX-License-Identifier: GPL-2.0
"""Run the real Windows helper as far as it goes without a board: who may
connect, what is refused, and when it ends. Windows only, standard library.

    python tests/helper_check.py RELEASE.exe TEST.exe
"""
import base64
import hashlib
import os
import re
import socket
import struct
import subprocess
import sys
import time

LIVE, LOCAL = 'https://flash.gahingwoo.com', 'http://localhost:8000'
IFACE = '{a5dcbf10-6530-11d2-901f-00c04fb951ed}'
MAX_FRAME = (1 << 20) + 64
failures = 0


def check(cond, name):
    global failures
    failures += not cond
    print(('PASS ' if cond else 'FAIL ') + name, flush=True)


class Helper:
    def __init__(self, exe, origin, **env):
        self.p = subprocess.Popen([exe, '--no-browser'], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, env={**os.environ, **env})
        self.origin = origin
        self.text = b''
        while True:
            line = self.p.stdout.readline()
            assert line, 'the helper ended at its start: ' + self.text.decode('utf-8', 'replace')
            self.text += line
            m = re.match(rb'(\S+)/\?rockusb=1#helper=(\d+),([0-9a-f]{64})\r?\n', line)
            if m:
                break
        self.page, self.port, self.token = m[1].decode(), int(m[2]), m[3].decode()

    def code(self, seconds=6):
        try:
            return self.p.wait(seconds)
        except subprocess.TimeoutExpired:
            return None

    def kill(self):
        self.p.kill()
        self.p.wait()

    def connect(self, **change):
        """The status of the answer and the socket. A value of None leaves a header out."""
        key = base64.b64encode(os.urandom(16)).decode()
        h = {'Host': f'127.0.0.1:{self.port}', 'Upgrade': 'websocket', 'Connection': 'keep-alive, Upgrade', 'Origin': self.origin,
             'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Protocol': f'flash-helper.1, {self.token}'}
        line = change.pop('line', 'GET / HTTP/1.1')
        extra = change.pop('extra', '')
        after = change.pop('after', b'')
        for k, v in change.items():
            h[k.replace('_', '-')] = v
        s = socket.create_connection(('127.0.0.1', self.port), 5)
        s.settimeout(8)
        s.sendall((line + '\r\n' + ''.join(f'{k}: {v}\r\n' for k, v in h.items() if v is not None) + extra + '\r\n').encode() + after)
        head = b''
        try:
            while b'\r\n\r\n' not in head:
                d = s.recv(1)
                if not d:
                    break
                head += d
        except OSError:
            pass
        status = int(head.split(b' ')[1]) if head.startswith(b'HTTP/1.1 ') else 0
        if status == 101:
            want = base64.b64encode(hashlib.sha1((key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest())
            assert b'Sec-WebSocket-Accept: ' + want + b'\r\n' in head and b'Sec-WebSocket-Protocol: flash-helper.1\r\n' in head, head
        return status, s


def frame(data, op=2, fin=True, masked=True, rsv=0):
    n, m = len(data), 0x80 if masked else 0
    size = bytes([m | n]) if n < 126 else bytes([m | 126]) + struct.pack('>H', n) if n < 65536 else bytes([m | 127]) + struct.pack('>Q', n)
    mask = os.urandom(4)
    body = bytes(c ^ mask[i & 3] for i, c in enumerate(data)) if masked else data
    return bytes([(0x80 if fin else 0) | rsv | op]) + size + (mask if masked else b'') + body


def need(s, n):
    b = b''
    while len(b) < n:
        d = s.recv(n - len(b))
        if not d:
            raise EOFError
        b += d
    return b


def read(s):
    b0, n = need(s, 2)
    n = struct.unpack('>H', need(s, 2))[0] if n == 126 else struct.unpack('>Q', need(s, 8))[0] if n == 127 else n
    return b0 & 15, need(s, n)


def ask(s, *parts):
    s.sendall(frame(b''.join(parts)))
    op, a = read(s)
    assert op == 2
    return 'ok ' + a[1:].decode('latin1') if a[0] == 0 else f'error {struct.unpack("<I", a[1:5])[0]} {a[9:].decode()}'


u32 = lambda n: struct.pack('<I', n)


def cbw(code, sectors):
    b = bytearray(31)
    b[:4], b[15], b[22:24] = b'USBC', code, struct.pack('>H', sectors)
    return bytes(b)


release, test = map(os.path.abspath, sys.argv[1:3])

# Who may connect.
h = Helper(release, LIVE)
check(h.page == LIVE, 'the release build opens the live site')
check(b'TEST BUILD' not in h.text and 'EDK2 网页刷写'.encode() in h.text, 'it says what it is, in both languages')
rows = subprocess.run(['netstat', '-ano', '-p', 'TCP'], capture_output=True, text=True).stdout.split('\n')
mine = [r.split() for r in rows if r.split()[-1:] == [str(h.p.pid)] and 'LISTENING' in r]
check([r[1] for r in mine] == [f'127.0.0.1:{h.port}'], f'it listens on 127.0.0.1 only: {mine}')
wrong = ('0' if h.token[0] != '0' else '1') + h.token[1:]
for name, status, change in [
    ('another origin', 403, {'Origin': 'https://example.com'}),
    ('a localhost origin', 403, {'Origin': LOCAL}),
    ('the origin over http', 403, {'Origin': 'http://flash.gahingwoo.com'}),
    ('an origin that only starts like it', 403, {'Origin': LIVE + '.example.com'}),
    ('the origin with a port', 403, {'Origin': LIVE + ':443'}),
    ('origin null', 403, {'Origin': 'null'}),
    ('no origin', 403, {'Origin': None}),
    ('two origins', 400, {'extra': f'Origin: {LIVE}\r\n'}),
    ('another host name (DNS rebinding)', 403, {'Host': f'example.com:{h.port}'}),
    ('localhost as the host', 403, {'Host': f'localhost:{h.port}'}),
    ('the host without its port', 403, {'Host': '127.0.0.1'}),
    ('no host', 403, {'Host': None}),
    ('a wrong token', 403, {'Sec-WebSocket-Protocol': f'flash-helper.1, {wrong}'}),
    ('a short token', 403, {'Sec-WebSocket-Protocol': f'flash-helper.1, {h.token[:-1]}'}),
    ('no token', 403, {'Sec-WebSocket-Protocol': 'flash-helper.1'}),
    ('no subprotocol', 403, {'Sec-WebSocket-Protocol': None}),
    ('another subprotocol', 403, {'Sec-WebSocket-Protocol': f'flash-helper.2, {h.token}'}),
    ('a plain request', 400, {'Upgrade': None, 'Connection': 'close'}),
    ('a POST', 400, {'line': 'POST / HTTP/1.1'}),
    ('another path', 400, {'line': 'GET /x HTTP/1.1'}),
    ('a frame before the answer', 400, {'after': frame(b'H')}),
    ('a header of 9000 bytes', 400, {'extra': 'X: ' + 'a' * 9000 + '\r\n'}),
]:
    got, s = h.connect(**change)
    s.close()
    # An oversized head is cut off unread, so Windows may drop the answer.
    check(got == status or (name.startswith('a header of') and got == 0), f'refused: {name} ({got})')
check(h.p.poll() is None, 'refusing does not end it')
silent = [socket.create_connection(('127.0.0.1', h.port)) for _ in range(3)]
got, s = h.connect()
check(got == 101, 'the page connects, beside three connections that say nothing')
got2, s2 = h.connect()
check(got2 == 409, 'a second connection is refused')
for x in silent + [s2]:
    x.close()

# What may be asked: the operations of rockusb-core.h and no others.
check(ask(s, b'H') == 'ok maskrom-studio-rockusb 1', 'the first connection still works, and is answered')
check(ask(s, b'L') == 'ok ', 'no board here')
check(ask(s, b'X').startswith('error 1 unknown operation'), 'an unknown operation is refused')
for path in [rf'\\?\usb#vid_1234&pid_350e#5&1&0&1#{IFACE}', rf'\\?\usb#vid_2207&pid_350e#none#{IFACE}', r'\\.\PhysicalDrive0', r'C:\Windows\win.ini']:
    check(ask(s, b'O', path.encode()).startswith('error 2 open: not a board'), f'does not open {path}')
check(ask(s, b'V', u32(1000), b'\x73\x04', bytes(16)).startswith('error 87 loader request: not allowed'), 'no other vendor request')
check(ask(s, b'B', u32(1000), u32(0), cbw(0x16, 0)).startswith('error 87 command: not allowed'), 'no other command')
check(ask(s, b'B', u32(1000), u32(0), cbw(0x15, 1), bytes(512)).startswith('error 6 command: no board is open'), 'no write without a board')
big = b'B' + u32(1000) + u32(0) + cbw(0x15, 2048) + bytes(1 << 20)
check(ask(s, big).startswith('error 6 '), 'a write of 1 MiB fits a message')
s.sendall(frame(big[:70000], fin=False) + frame(b'hi', op=9) + frame(big[70000:], op=0))
first, second = read(s), read(s)
check(first == (10, b'hi') and second[0] == 2 and second[1][:1] == b'\1', 'a message in two frames, with a ping between them')
s.sendall(frame(struct.pack('>H', 1000), op=8))
check(read(s)[0] == 8 and h.code() == 0, 'it ends when the page closes the connection')

# What ends it.
for name, data, close in [
    ('a frame that is too long', bytes([0x82, 0xff]) + struct.pack('>Q', MAX_FRAME + 1), 1009),
    ('a frame of 2^63 bytes', bytes([0x82, 0xff]) + struct.pack('>Q', 1 << 63), 1009),
    ('frames that are too long together', frame(bytes(MAX_FRAME), fin=False) + bytes([0x80, 0x81]), 1009),
    ('a frame without a mask', frame(b'H', masked=False), 1002),
    ('a reserved bit', frame(b'H', rsv=0x40), 1002),
    ('text', frame(b'H', op=1), 1003),
    ('an empty message', frame(b''), 1008),
]:
    h = Helper(release, LIVE)
    s = h.connect()[1]
    s.sendall(data)
    try:
        op, a = read(s)
    except (OSError, EOFError):
        op, a = 0, b''
    check(h.code() == 3 and (op, a) == (8, struct.pack('>H', close)), f'{name} ends it (exit {h.p.poll()}, close {a!r})')
h = Helper(release, LIVE)
s = h.connect()[1]
s.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack('hh', 1, 0))
s.close()
check(h.code() == 0, 'it ends when the browser is gone without a word')

# One program at a time: the first that opens a board keeps others out until it ends.
one, two = Helper(release, LIVE), Helper(release, LIVE)
s1, s2 = one.connect()[1], two.connect()[1]
check(ask(s1, b'O', b'x').startswith('error 2 '), 'the first helper may open')
check(ask(s2, b'O', b'x').startswith('error 170 open: another program'), 'a second one may not')
s1.sendall(frame(struct.pack('>H', 1000), op=8))
one.code()
check(ask(s2, b'O', b'x').startswith('error 2 '), 'and may when the first has ended')
two.kill()

# The test build.
h = Helper(test, LOCAL, FLASH_HELPER_IDLE_MS='3000')
check(b'TEST BUILD' in h.text and h.page == LOCAL, 'the test build says so, and opens localhost')
got, s = h.connect(Origin=LIVE)
s.close()
check(got == 403, 'the test build does not take the live site')
check(h.p.poll() is None and h.code(8) == 0, 'it ends after a time without a connection')
h = Helper(test, LOCAL, FLASH_HELPER_IDLE_MS='2000')
got, s = h.connect()
time.sleep(4)
check(got == 101 and ask(s, b'H').startswith('ok'), 'that time does not run while the page is connected')
h.kill()
h = Helper(release, LIVE, FLASH_HELPER_IDLE_MS='500')
time.sleep(2)
check(h.p.poll() is None, 'the release build does not read the test setting')
h.kill()
r = subprocess.run([release, 'wl', '0'], capture_output=True, text=True)
check(r.returncode == 2, 'other arguments are refused')

print(f'{failures} check(s) failed' if failures else 'all checks passed')
sys.exit(1 if failures else 0)
