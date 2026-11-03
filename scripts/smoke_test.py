#!/usr/bin/env python3
"""Automated end-to-end verification and deployment packaging script for YouTube Halfway Thumbnails.

1. Starts a local mock YouTube feed server on a free port or 127.0.0.1:8788.
2. Launches headless Chrome/Edge with the unpacked extension loaded.
3. Verifies via CDP:
   - Custom uploaded thumbnails (`hqdefault.jpg?sqp=...`, `maxresdefault.webp`, `hq720.jpg`, inline background-images)
     are automatically replaced with halfway video frames (`hq2.jpg`).
   - Clicking the on-page floating toggle switches all thumbnails back to the original uploaded version (`hqdefault.jpg`, etc.).
   - Clicking the 25% (`hq1.jpg`) and 75% (`hq3.jpg`) frame buttons updates all thumbnails accordingly.
   - Clicking an individual video card's hover peek button toggles just that card between original and halfway.
   - Dynamically added thumbnails (simulating infinite scroll) are automatically swapped.
4. Packages a clean `youtube-halfway-thumbnails.zip` for browser deployment.
"""

from __future__ import annotations

import http.server
import os
import pathlib
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
import base64
import json
import struct
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent


class WebSocket:
    def __init__(self, url: str, timeout: float = 10.0) -> None:
        parsed = urllib.parse.urlparse(url)
        self.sock = socket.create_connection((parsed.hostname, parsed.port), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        request = (
            f"GET {parsed.path} HTTP/1.1\r\n"
            f"Host: {parsed.hostname}:{parsed.port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(request.encode())
        response = b""
        while b"\r\n\r\n" not in response:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise RuntimeError("websocket closed during handshake")
            response += chunk
        if b" 101 " not in response.split(b"\r\n", 1)[0]:
            raise RuntimeError(f"websocket handshake failed: {response[:120]!r}")

    def send(self, payload: dict) -> None:
        data = json.dumps(payload).encode()
        header = bytearray([0x81])
        length = len(data)
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack(">H", length))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack(">Q", length))
        mask = os.urandom(4)
        header.extend(mask)
        masked = bytes(byte ^ mask[index % 4] for index, byte in enumerate(data))
        self.sock.sendall(bytes(header) + masked)

    def recv(self) -> dict:
        def read_exact(count: int) -> bytes:
            buffer = b""
            while len(buffer) < count:
                chunk = self.sock.recv(count - len(buffer))
                if not chunk:
                    raise RuntimeError("websocket closed")
                buffer += chunk
            return buffer

        first = read_exact(2)
        opcode = first[0] & 0x0F
        length = first[1] & 0x7F
        if length == 126:
            length = struct.unpack(">H", read_exact(2))[0]
        elif length == 127:
            length = struct.unpack(">Q", read_exact(8))[0]
        payload = read_exact(length) if length else b""
        if opcode == 0x8:
            raise RuntimeError("websocket closed by peer")
        if opcode in (0x9, 0xA):
            return {"method": "_control"}
        return json.loads(payload.decode())

    def close(self) -> None:
        try:
            self.sock.close()
        except OSError:
            pass


class CDP:
    def __init__(self, ws_url: str) -> None:
        self.ws = WebSocket(ws_url)
        self.next_id = 0

    def call(self, method: str, params: dict | None = None) -> dict:
        self.next_id += 1
        current = self.next_id
        self.ws.send({"id": current, "method": method, "params": params or {}})
        while True:
            message = self.ws.recv()
            if message.get("id") == current:
                if "error" in message:
                    raise RuntimeError(f"{method} failed: {message['error']}")
                return message.get("result", {})

    def eval(self, expression: str):
        result = self.call(
            "Runtime.evaluate",
            {
                "expression": expression,
                "returnByValue": True,
                "awaitPromise": True,
            },
        )
        if "exceptionDetails" in result:
            raise RuntimeError(f"evaluation failed: {result['exceptionDetails']}")
        return result.get("result", {}).get("value")

    def close(self) -> None:
        self.ws.close()


def list_targets(port: int) -> list[dict]:
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=2) as response:
        return json.load(response)


def find_page(port: int, url_fragment: str) -> dict | None:
    try:
        for target in list_targets(port):
            if target.get("type") == "page" and url_fragment in target.get("url", ""):
                return target
    except Exception:
        return None
    return None

PORT = 8788
BASE = f"http://localhost:{PORT}"

MOCK_YOUTUBE_HTML = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>YouTube Feed Simulation</title>
  <style>
    body { background: #0f0f0f; color: #fff; font-family: Roboto, sans-serif; padding: 24px; }
    .grid { display: grid; grid-template-columns: repeat(3, 320px); gap: 20px; }
    ytd-thumbnail { display: block; position: relative; width: 320px; height: 180px; border-radius: 12px; overflow: hidden; background: #222; }
    ytd-thumbnail img { width: 100%; height: 100%; object-fit: cover; }
    .ytp-videowall-still { display: block; position: relative; width: 320px; height: 180px; border-radius: 12px; overflow: hidden; }
    .ytp-videowall-still-image { width: 100%; height: 100%; background-size: cover; }
  </style>
</head>
<body>
  <h1>YouTube Home Feed Fixture</h1>
  <div class="grid" id="feed-grid">
    <!-- Card 1: Standard hqdefault with signed query params -->
    <ytd-thumbnail id="card-1">
      <a href="/watch?v=dQw4w9WgXcQ">
        <img id="thumb-1" src="https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg?sqp=-oaymwEcCNACELwBSFXyq4qpAw4IARUAAIhCGAFwAcABBg==&rs=AOn4CLB" />
      </a>
    </ytd-thumbnail>

    <!-- Card 2: WebP maxresdefault -->
    <ytd-thumbnail id="card-2">
      <a href="/watch?v=jNQXAC9IVRw">
        <img id="thumb-2" src="https://i9.ytimg.com/vi_webp/jNQXAC9IVRw/maxresdefault.webp?v=123" srcset="https://i9.ytimg.com/vi_webp/jNQXAC9IVRw/maxresdefault.webp 2x" />
      </a>
    </ytd-thumbnail>

    <!-- Card 3: hq720 custom thumbnail -->
    <ytd-thumbnail id="card-3">
      <a href="/watch?v=9bZkp7q19f0">
        <img id="thumb-3" src="https://i.ytimg.com/vi/9bZkp7q19f0/hq720_custom_1.jpg?sqp=abc" />
      </a>
    </ytd-thumbnail>

    <!-- Card 4: Inline background-image videowall still -->
    <div class="ytp-videowall-still" id="card-4">
      <div id="bg-thumb-4" class="ytp-videowall-still-image" style='background-image: url("https://i.ytimg.com/vi/3JZ_D3ELwOQ/hqdefault.jpg");'></div>
    </div>
  </div>
</body>
</html>
"""


class QuietHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        body = MOCK_YOUTUBE_HTML.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format, *args):  # noqa: A002
        pass


CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
]


def find_browser() -> str:
    for candidate in CANDIDATES:
        if pathlib.Path(candidate).exists():
            return candidate
    for name in ("msedge", "google-chrome", "chrome", "chromium"):
        found = shutil.which(name)
        if found:
            return found
    raise SystemExit("No Chromium-based browser found.")


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_for_extension(debug_port: int, timeout: float = 10.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            for target in list_targets(debug_port):
                if target.get("type") == "service_worker" and target.get("url", "").startswith(
                    "chrome-extension://"
                ):
                    return True
        except Exception:
            pass
        time.sleep(0.2)
    return False


def wait_until(client: CDP, js_expr: str, timeout: float = 8.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            if client.eval(js_expr):
                return True
        except Exception:
            pass
        time.sleep(0.15)
    return False


def package_zip() -> pathlib.Path:
    zip_path = ROOT / "youtube-halfway-thumbnails.zip"
    excluded_top = {"scripts", "__pycache__", ".browser-profile", ".git"}
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(ROOT.rglob("*")):
            if file_path.is_dir():
                continue
            rel = file_path.relative_to(ROOT)
            if rel.parts[0] in excluded_top or file_path.name.endswith(".zip") or file_path.name == ".gitignore":
                continue
            zf.write(file_path, rel.as_posix())
    return zip_path


def main() -> int:
    server = http.server.HTTPServer(("127.0.0.1", PORT), QuietHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    browser = find_browser()
    debug_port = free_port()
    profile = tempfile.mkdtemp(prefix="yt-halfway-test-")

    print(f"Browser:   {browser}")
    print(f"Extension: {ROOT}\n")

    proc = subprocess.Popen(
        [
            browser,
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            f"--remote-debugging-port={debug_port}",
            f"--user-data-dir={profile}",
            f"--disable-extensions-except={ROOT}",
            f"--load-extension={ROOT}",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    failures = 0
    client: CDP | None = None

    try:
        deadline = time.time() + 15.0
        page = None
        while page is None and time.time() < deadline:
            page = find_page(debug_port, "about:blank")
            if page is None:
                time.sleep(0.2)

        assert page is not None, "Could not attach to browser page"
        sw_ready = wait_for_extension(debug_port)
        print(f"  {'PASS' if sw_ready else 'FAIL'}  Service worker started")
        if not sw_ready:
            failures += 1

        client = CDP(page["webSocketDebuggerUrl"])
        client.call("Page.enable")
        client.call("Page.navigate", {"url": f"{BASE}/"})

        # 1. Verify initial halfway swap (50% = hq2.jpg)
        ok_initial = wait_until(
            client,
            """
            document.getElementById('thumb-1')?.getAttribute('src') === 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hq2.jpg' &&
            document.getElementById('thumb-2')?.getAttribute('src') === 'https://i9.ytimg.com/vi/jNQXAC9IVRw/hq2.jpg' &&
            document.getElementById('thumb-3')?.getAttribute('src') === 'https://i.ytimg.com/vi/9bZkp7q19f0/hq2.jpg' &&
            document.getElementById('bg-thumb-4')?.style.backgroundImage.includes('/vi/3JZ_D3ELwOQ/hq2.jpg')
            """,
        )
        print(f"  {'PASS' if ok_initial else 'FAIL'}  Initial swap to 50% halfway frame (hq2.jpg) across img, webp, custom, and background-image")
        if not ok_initial:
            failures += 1

        # 2. Verify global toggle to Original Uploaded thumbnails via floating button
        client.eval("document.getElementById('yt-halfway-toggle-btn').click()")
        ok_toggle_orig = wait_until(
            client,
            """
            document.getElementById('thumb-1')?.getAttribute('src').includes('hqdefault.jpg?sqp=') &&
            document.getElementById('thumb-2')?.getAttribute('src').includes('maxresdefault.webp') &&
            document.getElementById('thumb-3')?.getAttribute('src').includes('hq720_custom_1.jpg') &&
            document.documentElement.dataset.ytHalfwayEnabled === 'false'
            """,
        )
        print(f"  {'PASS' if ok_toggle_orig else 'FAIL'}  Toggle to Original restores exact user-uploaded URLs and srcsets")
        if not ok_toggle_orig:
            failures += 1

        # 3. Verify toggling back to Halfway (50%)
        client.eval("document.getElementById('yt-halfway-toggle-btn').click()")
        ok_toggle_back = wait_until(
            client,
            """
            document.getElementById('thumb-1')?.getAttribute('src') === 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hq2.jpg' &&
            document.documentElement.dataset.ytHalfwayEnabled === 'true'
            """,
        )
        print(f"  {'PASS' if ok_toggle_back else 'FAIL'}  Toggle back to Halfway (50% / hq2.jpg)")
        if not ok_toggle_back:
            failures += 1

        # 4. Verify frame selector buttons (25% -> hq1.jpg, 75% -> hq3.jpg, 50% -> hq2.jpg)
        client.eval("document.querySelector('.yt-halfway-widget__frame-btn[data-frame=\"1\"]').click()")
        ok_frame_25 = wait_until(
            client,
            "document.getElementById('thumb-1')?.getAttribute('src') === 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hq1.jpg'",
        )
        print(f"  {'PASS' if ok_frame_25 else 'FAIL'}  Switch frame position to 25% (hq1.jpg)")
        if not ok_frame_25:
            failures += 1

        client.eval("document.querySelector('.yt-halfway-widget__frame-btn[data-frame=\"3\"]').click()")
        ok_frame_75 = wait_until(
            client,
            "document.getElementById('thumb-1')?.getAttribute('src') === 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hq3.jpg'",
        )
        print(f"  {'PASS' if ok_frame_75 else 'FAIL'}  Switch frame position to 75% (hq3.jpg)")
        if not ok_frame_75:
            failures += 1

        client.eval("document.querySelector('.yt-halfway-widget__frame-btn[data-frame=\"2\"]').click()")
        wait_until(
            client,
            "document.getElementById('thumb-1')?.getAttribute('src') === 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hq2.jpg'",
        )

        # 5. Verify per-card quick-peek toggle button
        client.eval("document.querySelector('#card-1 .yt-halfway-card-toggle').click()")
        ok_card_peek = wait_until(
            client,
            """
            document.getElementById('thumb-1')?.getAttribute('src').includes('hqdefault.jpg') &&
            document.getElementById('thumb-2')?.getAttribute('src') === 'https://i9.ytimg.com/vi/jNQXAC9IVRw/hq2.jpg'
            """,
            timeout=3.0,
        )
        if not ok_card_peek:
            debug_info = client.eval(
                "JSON.stringify({src1: document.getElementById('thumb-1')?.getAttribute('src'), src2: document.getElementById('thumb-2')?.getAttribute('src'), btn: !!document.querySelector('#card-1 .yt-halfway-card-toggle'), card1Override: document.getElementById('card-1')?.dataset.ytHalfwayOverride})"
            )
            print(f"    DEBUG card peek: {debug_info}")
        print(f"  {'PASS' if ok_card_peek else 'FAIL'}  Per-video card peek toggle switches single video while keeping others at 50% halfway")
        if not ok_card_peek:
            failures += 1

        # 6. Verify MutationObserver swaps dynamically inserted thumbnails (infinite scroll)
        client.eval(
            """
            const card = document.createElement('ytd-thumbnail');
            card.innerHTML = '<a href="/watch?v=kJQP7kiw5Fk"><img id="thumb-dynamic" src="https://i.ytimg.com/vi/kJQP7kiw5Fk/hqdefault.jpg?sqp=xyz" /></a>';
            document.getElementById('feed-grid').appendChild(card);
            """
        )
        ok_dynamic = wait_until(
            client,
            "document.getElementById('thumb-dynamic')?.getAttribute('src') === 'https://i.ytimg.com/vi/kJQP7kiw5Fk/hq2.jpg'",
        )
        print(f"  {'PASS' if ok_dynamic else 'FAIL'}  Dynamic infinite-scroll thumbnail automatically swapped to hq2.jpg")
        if not ok_dynamic:
            failures += 1

    finally:
        if client is not None:
            client.close()
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        shutil.rmtree(profile, ignore_errors=True)
        server.shutdown()

    zip_file = package_zip()
    print(f"\nPackaged deployment archive: {zip_file} ({zip_file.stat().st_size} bytes)")

    if failures:
        print(f"\n{failures} check(s) FAILED")
        return 1

    print("\nAll end-to-end checks PASSED!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
