# SPDX-License-Identifier: GPL-2.0
"""A stand-in for helper/flash-helper.exe with a simulated Rockchip board
behind it, for tests/rockusb_web.py. Standard library only.

It keeps the real one's rules for a connection (origin, host, token, one at a
time) and answers the same messages. The board is a model written from the
protocol, not from a real one: it shows that the page and the protocol fit
together, not that a board accepts them.
"""
import base64
import hashlib
import secrets
import socket
import struct
import threading
import time

GUID = b'258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
IFACE = '{a5dcbf10-6530-11d2-901f-00c04fb951ed}'


class Board:
    def __init__(self, pid=0x350e, service='Rockusb', loader=False, sectors=1 << 24, port=1, corrupt=None):
        self.pid, self.service, self.loader, self.sectors = pid, service, loader, sectors
        self.port = port
        self.corrupt = corrupt    # a sector that reads back wrong
        self.back_at = 0          # until then the board is off the bus
        self.sent = {0x471: b'', 0x472: b''}
        self.data = {}            # lba of a block -> its bytes
        self.written = 0
        self.resets = 0
        self.opened = False

    def path(self):
        return rf'\\?\usb#vid_2207&pid_{self.pid:04x}#5&1&0&{self.port}#{IFACE}'

    def sector(self, s):
        if s == self.corrupt:
            return b'\x5a' * 512
        for start in (s, s & ~127):  # writes come in blocks of 128 sectors from sector 0
            block = self.data.get(start)
            if block and (s - start) * 512 < len(block):
                return block[(s - start) * 512:][:512]
        return bytes(512)

    def image(self, lba, sectors):
        out = bytearray()
        while len(out) < sectors * 512:
            block = self.data.get(lba + len(out) // 512)
            if block is None:
                return None
            out += block
        return bytes(out)


def ok(data=b''):
    return b'\0' + data


def fail(step, code, transferred=0):
    return b'\1' + struct.pack('<II', code, transferred) + step.encode()


class Helper:
    """boards: what is connected; short_at / drop_at: bytes written after which
    a write comes up short, or the connection is cut."""

    def __init__(self, origin, boards=(), short_at=None, drop_at=None, status_at=None):
        self.origin, self.boards, self.short_at, self.drop_at = origin, list(boards), short_at, drop_at
        self.status_at = status_at  # the same for a write that ends with status 2, a phase error
        self.token = secrets.token_hex(32)
        self.rfi = 0
        self.after_rfi = None     # called with the number of rfi answered so far
        self.refused = []
        self.connected = False
        self.ended = threading.Event()
        self.board = None
        self.largest = 0
        self.l = socket.create_server(('127.0.0.1', 0))
        self.port = self.l.getsockname()[1]
        threading.Thread(target=self._accept, daemon=True).start()

    def link(self):
        return f'#helper={self.port},{self.token}'

    def close(self):
        self.l.close()

    def _accept(self):
        while True:
            try:
                s, _ = self.l.accept()
            except OSError:
                return
            threading.Thread(target=self._connection, args=(s,), daemon=True).start()

    def _connection(self, s):
        with s:
            head = b''
            while b'\r\n\r\n' not in head:
                d = s.recv(1024)
                if not d:
                    return
                head += d
            lines = head.decode('latin1').split('\r\n')
            h = {k.lower(): v.strip() for k, v in (x.split(':', 1) for x in lines[1:] if ':' in x)}
            why = None
            if h.get('origin') != self.origin:
                why = 'origin'
            elif h.get('host') != f'127.0.0.1:{self.port}':
                why = 'host'
            elif h.get('sec-websocket-protocol', '').replace(' ', '') != f'flash-helper.1,{self.token}':
                why = 'token'
            elif self.connected:
                why = 'second'
            if why:
                self.refused.append(why)
                s.sendall(b'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
                return
            self.connected = True
            accept = base64.b64encode(hashlib.sha1(h['sec-websocket-key'].encode() + GUID).digest()).decode()
            s.sendall(('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                       f'Sec-WebSocket-Accept: {accept}\r\nSec-WebSocket-Protocol: flash-helper.1\r\n\r\n').encode())
            try:
                self._session(s)
            except (EOFError, OSError):
                pass
            self.ended.set()

    def _session(self, s):
        f = s.makefile('rb')

        def need(n):
            b = f.read(n)
            if len(b) != n:
                raise EOFError
            return b

        message = b''
        while True:
            b0, b1 = need(2)
            n = b1 & 0x7f
            n = struct.unpack('>H', need(2))[0] if n == 126 else struct.unpack('>Q', need(8))[0] if n == 127 else n
            mask = need(4)
            p = need(n)
            p = (int.from_bytes(p, 'big') ^ int.from_bytes((mask * (n // 4 + 1))[:n], 'big')).to_bytes(n, 'big')
            if b0 & 15 == 8:
                return
            message += p
            if not b0 & 0x80:
                continue
            self.largest = max(self.largest, len(message))
            a = self._handle(message)
            message = b''
            if a is None:
                # Cut like a killed process: no close frame.
                s.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack('ii', 1, 0))
                return
            n = len(a)
            s.sendall(b'\x82' + (bytes([n]) if n < 126 else b'\x7e' + struct.pack('>H', n) if n < 65536 else b'\x7f' + struct.pack('>Q', n)) + a)

    def _present(self):
        return [b for b in self.boards if time.time() >= b.back_at]

    def _handle(self, m):
        op = m[:1]
        if op == b'H':
            return ok(b'maskrom-studio-rockusb 1')
        if op == b'L':
            return ok(''.join(f'{b.path()}\t{b.service}\tUSB\\VID_2207&PID_{b.pid:04X}\\5&1&0&{b.port}\tPort_#{b.port:04}.Hub_#0001\n'
                              for b in self._present()).encode())
        if op == b'O':
            self.board = next((b for b in self._present() if b.path() == m[1:].decode() and b.service == 'Rockusb'), None)
            if not self.board:
                return fail('open: not a board on the Rockusb driver', 2)
            self.board.opened = True
            return ok()
        if op == b'C':
            self.board = None
            return ok()
        b = self.board
        if not b or b not in self._present():
            return fail('command: no board is open', 6)
        if op == b'V':
            request = struct.unpack('<H', m[5:7])[0]
            piece = m[7:]
            assert len(piece) <= 4096 and request in b.sent
            b.sent[request] += piece
            if request == 0x472 and len(piece) < 4096:
                b.loader, b.back_at = True, time.time() + 1.5
            return ok(struct.pack('<I', len(piece)))
        if op == b'B':
            into = struct.unpack('<I', m[5:9])[0]
            cbw, data = m[9:40], m[40:]
            if not b.loader:
                return fail('receive the data', 121)
            code, tag = cbw[15], cbw[4:8]
            lba, count = struct.unpack('>I', cbw[17:21])[0], struct.unpack('>H', cbw[22:24])[0]
            status = b'USBS' + tag + bytes(5)
            if code == 0x1a:
                self.rfi += 1
                if self.after_rfi:
                    self.after_rfi(self.rfi)
                return ok(status + struct.pack('<IH', b.sectors, 1024) + bytes([4, 0, 40, 0, 1]))
            if code == 0x15:
                assert len(data) == count * 512 and not into
                if self.short_at is not None and b.written >= self.short_at:
                    return fail('send the data', 0, len(data) // 2)
                if self.drop_at is not None and b.written >= self.drop_at:
                    return None
                if self.status_at is not None and b.written >= self.status_at:
                    return ok(b'USBS' + tag + bytes(4) + b'\2')
                b.data[lba] = data
                b.written += len(data)
                return ok(status)
            if code == 0x14:
                assert into == count * 512 and not data
                # Filler past the first 32 MiB, as RK3576 loaders were seen to give.
                out = b''.join(b'\xcc' * 512 if s >= 65536 else b.sector(s) for s in range(lba, lba + count))
                return ok(status + out)
            if code == 0xff:
                b.resets += 1
                b.back_at = time.time() + 3600
                return ok(status)
        raise AssertionError(f'unexpected message {m[:48]!r}')
