"""후지산 공개 자료 내려받기를 지원하는 로컬 개발 서버."""
import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import urlopen

NAME = "fuji-abcd-v1.0.0.zip"
RELEASE = f"https://github.com/taeback0827/astro-alignment-map/releases/download/fuji-data-v1.0.0/{NAME}"
SIZE = 62319784


class FujiFiles(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(Path(__file__).parent), **kwargs)

    def end_headers(self):
        self.send_header("X-Fuji-Release", NAME)
        super().end_headers()

    def do_GET(self):
        if self.path != "/" + NAME:
            return super().do_GET()
        # 같은 출처의 앱만 고정된 공개 배포본을 요청
        if self.headers.get("X-Fuji-Release") != NAME:
            return self.send_error(403)
        try:
            response = urlopen(RELEASE, timeout=35)
        except OSError:
            return self.send_error(502)
        with response:
            if response.status != 200 or response.headers.get("Content-Length") != str(SIZE):
                return self.send_error(502)
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Length", str(SIZE))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                self.copyfile(response, self.wfile)
            except OSError:
                self.close_connection = True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", nargs="?", type=int, default=8000)
    with ThreadingHTTPServer(("127.0.0.1", parser.parse_args().port), FujiFiles) as server:
        print(f"http://127.0.0.1:{server.server_port}/index.html", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
