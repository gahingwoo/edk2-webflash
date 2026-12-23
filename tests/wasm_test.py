#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0
"""Run tests/wasm.test.html in headless Chrome: the WASM rkdeveloptool in
dist/ writes a simulated board. Serves the repository with the headers that
coi-serviceworker.js adds on the site.

    CHROME=google-chrome python3 tests/wasm_test.py
"""
import http.server
import os
import sys
import threading

import browser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Files(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a):
        super().__init__(*a, directory=ROOT)

    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'credentialless')
        super().end_headers()

    def log_message(self, *a):
        pass


server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Files)
threading.Thread(target=server.serve_forever, daemon=True).start()
sys.exit(browser.main(['browser.py', 'test', f'http://localhost:{server.server_address[1]}/tests/wasm.test.html']))
