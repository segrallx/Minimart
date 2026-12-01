"""通过真实本机 HTTP 服务器验证缓存与 gzip 协商，不接触现有发布目录。"""

from functools import partial
import gzip
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest import TestCase, main

from deploy_static import PreviewHandler, ThreadingHTTPServer, gzip_release


class PreviewHttpTest(TestCase):
    """构造小型发布目录，确认同一个 URL 的压缩和原包内容相同。"""

    def test_compression_and_cache_headers(self):
        """浏览器使用 gzip；兼容回退与固定入口不能被长期缓存。"""
        data = b'{"name":"MyMinimart"}\n' * 300
        release = "20261129T135631Z-7fb810edfbb1"

        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            published = root / "releases" / release
            published.mkdir(parents=True)
            (root / "index.html").write_text("fixed entry")
            (published / "index.html").write_bytes(data)
            (published / "content.json").write_bytes(data)

            result = gzip_release(published)
            self.assertEqual(result["compressed_files"], 2)
            self.assertLess(result["gzip_bytes"], result["original_bytes"])

            handler = partial(PreviewHandler, directory=tmp)

            with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
                thread = Thread(target=server.serve_forever, daemon=True)
                thread.start()

                try:
                    for path, accept, method, content, encoding, status in [
                        (f"/releases/{release}/", "gzip", "GET", data, "gzip", 200),
                        (f"/releases/{release}/content.json", "gzip", "HEAD", b"", "gzip", 200),
                        (
                            f"/releases/{release}/content.json",
                            "gzip;q=0, *;q=1",
                            "GET",
                            data,
                            None,
                            200,
                        ),
                        (
                            f"/releases/{release}/.dp5-http/content.json.gz",
                            "gzip",
                            "GET",
                            None,
                            None,
                            404,
                        ),
                        ("/", "gzip", "GET", b"fixed entry", None, 200),
                    ]:
                        request = HTTPConnection("127.0.0.1", server.server_port, timeout=4)

                        try:
                            request.request(method, path, headers={"Accept-Encoding": accept})
                            response = request.getresponse()
                            received = response.read()
                            self.assertEqual(response.status, status)
                            self.assertEqual(response.getheader("Content-Encoding"), encoding)

                            if content is not None:
                                decoded = (
                                    gzip.decompress(received) if encoding and received else received
                                )
                                self.assertEqual(decoded, content)

                            cache = response.getheader("Cache-Control")

                            if status == 200 and path != "/":
                                self.assertIn("immutable", cache)
                                self.assertEqual(response.getheader("Vary"), "Accept-Encoding")
                            else:
                                self.assertEqual(cache, "no-store")
                        finally:
                            request.close()
                finally:
                    server.shutdown()
                    thread.join()


if __name__ == "__main__":
    main()
