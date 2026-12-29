#!/usr/bin/env python3
"""web/ 폴더를 이 컴퓨터에서만 접속할 수 있게 띄운다. 사용법: python3 scripts/serve_web.py [포트]"""

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"


class Handler(SimpleHTTPRequestHandler):
    # 운영체제 설정과 무관하게 고정한다. 틀리면 모듈과 WASM이 로드되지 않는다.
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".wasm": "application/wasm",
        ".json": "application/json",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", nargs="?", type=int, default=8000)
    port = parser.parse_args().port

    if not (WEB / "pkg" / "wasm_viewer.js").exists():
        print("주의: web/pkg가 없습니다. 먼저 scripts/build_web.sh를 실행하세요.", flush=True)
    with ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, directory=WEB)) as server:
        print(f"http://127.0.0.1:{server.server_port}  (끝내기: Ctrl+C)", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
