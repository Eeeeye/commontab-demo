#!/usr/bin/env python3
"""Open the built TokenFit site over loopback. Double-click in Finder to launch."""

import errno
import http.client
import os
import shutil
import subprocess
import sys
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parent
SITE = ROOT if (ROOT / "ethers.js").is_file() else ROOT / ".local" / "pages"
PORT = 43918
HEALTH = "/.well-known/tokenfit-preview"


class PreviewHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "text/javascript",
        ".wasm": "application/wasm",
        ".onnx": "application/octet-stream",
    }

    def health(self):
        self.send_response(204)
        self.send_header("X-TokenFit-Preview", "1")
        origin = self.headers.get("Origin", "")
        if origin == "null" or urlsplit(origin).hostname in ("127.0.0.1", "localhost", "::1"):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Expose-Headers", "X-TokenFit-Preview")
            self.send_header("Access-Control-Allow-Methods", "HEAD, GET, OPTIONS")
            self.send_header("Vary", "Origin")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def do_OPTIONS(self):
        if urlsplit(self.path).path == HEALTH:
            self.health()
        else:
            self.send_error(405)

    def send_head(self):
        route = unquote(urlsplit(self.path).path)
        if route == HEALTH:
            self.health()
            return None
        if route == "/":
            self.send_response(302)
            self.send_header("Location", "/assetcheck/?lang=zh")
            self.end_headers()
            return None
        public_file = route in ("/ethers.js", "/merchant.json", "/FEEDBACK.md")
        public_dir = route.startswith(("/assetcheck/", "/inference/"))
        if not (public_file or public_dir) or any(part.startswith(".") for part in route.split("/")):
            self.send_error(404)
            return None
        return super().send_head()

    def list_directory(self, path):
        self.send_error(404)
        return None


def already_running(port):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=1)
    try:
        connection.request("HEAD", HEALTH)
        response = connection.getresponse()
        return response.status == 204 and response.getheader("X-TokenFit-Preview") == "1"
    except (OSError, http.client.HTTPException):
        return False
    finally:
        connection.close()


def main():
    required = ("assetcheck/index.html", "ethers.js", "inference/runtime/transformers.min.js")
    if not all((SITE / asset).is_file() for asset in required):
        pnpm = shutil.which("pnpm")
        if not (ROOT / "release/build-site.mjs").is_file() or not pnpm:
            sys.exit("请先在项目根目录运行 pnpm run site:build，准备本地试玩文件。")
        subprocess.run([pnpm, "run", "site:build"], cwd=ROOT, check=True)
    server = None
    handler = partial(PreviewHandler, directory=os.fspath(SITE))
    for port in range(PORT, PORT + 4):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", port), handler)
            break
        except OSError as error:
            if error.errno != errno.EADDRINUSE:
                raise
            if already_running(port):
                break
    else:
        sys.exit("本机预览端口 43918–43921 已被占用。")
    url = f"http://127.0.0.1:{port}/assetcheck/?lang=zh"
    print(url, flush=True)
    if "--serve-only" not in sys.argv[1:]:
        webbrowser.open(url)
    if server is not None:
        print("保持此窗口打开即可试玩。按 Ctrl+C 结束本次本地预览。", flush=True)
        with server:
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    main()
