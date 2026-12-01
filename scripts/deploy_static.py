"""打包、校验和发布静态网页。每个项目有独立入口和不可变版本。"""

import argparse
import gzip
import hashlib
import html
import json
import mimetypes
import os
import re
import shutil
import sys
import tempfile
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile

MANIFEST = ".dp5-manifest.json"
HTTP_CACHE = ".dp5-http"
GZIP_SUFFIXES = {".html", ".css", ".js", ".mjs", ".json", ".wasm", ".bin", ".svg"}
CACHE_VERSIONED = "private, max-age=31536000, immutable"
MAX_BYTES = 1024**3
SLUG = r"[a-z0-9][a-z0-9-]{0,49}"
RELEASE = r"[0-9]{8}T[0-9]{6}Z-[0-9a-f]{12}"
RESERVED = r"(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?"
MIME = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".mjs": "application/javascript",
    ".json": "application/json",
    ".webmanifest": "application/manifest+json",
    ".wasm": "application/wasm",
}


def digest(path):
    """逐块计算文件指纹，不将整个构建包读入内存。"""
    sha = hashlib.sha256()

    with path.open("rb") as stream:
        # 每次只拉取固定大小的块，遇到空字节串结束。
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(block)

    return sha.hexdigest()


def safe_name(name):
    """拒绝跨目录、隐藏项和 Windows 不安全路径，发布目录只存静态产物。"""
    parts = name.split("/")

    for part in parts:
        if (
            not part
            or part.startswith(".")
            or part.endswith((".", " "))
            or re.fullmatch(RESERVED, part, re.I)
            or re.search(r'[<>:"\\|?*\x00-\x1f]', part)
        ):
            raise ValueError(f"Unsafe path: {name}")

    return name


def pack(args):
    """只收集构建目录中的文件，生成带完整哈希清单的项目发布包。"""
    source = args.source.resolve(strict=True)
    output = args.output.resolve()

    if output.is_relative_to(source):
        raise ValueError("ZIP output must be outside build directory")

    files = {}

    for path in sorted(source.rglob("*")):
        if path.is_symlink():
            raise ValueError(f"Symlink not allowed: {path}")

        if path.is_file():
            name = path.relative_to(source).as_posix()

            if any(part.startswith(".") for part in name.split("/")):
                continue

            files[safe_name(name)] = digest(path)

    required = sorted(set(args.require) | {"index.html"})

    if not set(required) <= files.keys():
        raise ValueError(f"Missing required files: {set(required) - files.keys()}")

    if args.cocos:
        settings = json.loads((source / "src/settings.json").read_text(encoding="utf-8"))
        index = (source / "index.html").read_text(encoding="utf-8")

        if settings.get("screen", {}).get("exactFitScreen") is not True:
            raise ValueError("Cocos settings do not enable exactFitScreen")

        if 'cc_exact_fit_screen="true"' not in index:
            raise ValueError("Cocos HTML does not enable cc_exact_fit_screen")

    output.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        draft = Path(tmp) / "release.zip"

        with ZipFile(draft, "w", ZIP_DEFLATED, compresslevel=4) as archive:
            archive.writestr(
                MANIFEST,
                json.dumps(dict(site=args.site, files=files, required=required)),
            )

            for name in files:
                archive.write(source / name, name)

        os.replace(draft, output)

    print(json.dumps(dict(archive=str(output), count=len(files), sha256=digest(output))))


def unpack(path, stage, site):
    """验证归档身份及每个文件的内容后写入站点之外的暂存目录。"""
    with ZipFile(path) as archive:
        entries = archive.infolist()

        if sum(entry.file_size for entry in entries) > MAX_BYTES:
            raise ValueError("Package exceeds the 1 GiB unpacked limit")

        names = [entry.filename for entry in entries]

        if len({name.casefold() for name in names}) != len(names):
            raise ValueError("Duplicate package paths")

        manifest = json.loads(archive.read(MANIFEST))
        files = manifest["files"]

        if (
            manifest["site"] != site
            or set(names) - {MANIFEST} != files.keys()
            or "index.html" not in files
            or not set(manifest["required"]) <= files.keys()
        ):
            raise ValueError("Package does not match site or manifest")

        for name, expected in files.items():
            destination = stage / safe_name(name)
            destination.parent.mkdir(parents=True, exist_ok=True)

            with archive.open(name) as source, destination.open("xb") as target:
                shutil.copyfileobj(source, target)

            if digest(destination) != expected:
                raise ValueError(f"File hash mismatch: {name}")

    return manifest


def mime_types(name):
    """列出验收接受的关键格式，兼容常见服务器的 JavaScript MIME。"""
    suffix = Path(name).suffix
    types = {MIME.get(suffix) or mimetypes.guess_type(name)[0] or "application/octet-stream"}

    if suffix in {".js", ".mjs"}:
        types.add("text/javascript")

    return types


def check(url, name, expected):
    """通过实际 HTTP 服务比对文件字节与 MIME 类型。"""
    with urlopen(url, timeout=10) as response:
        actual = response.headers.get_content_type()
        sha = hashlib.sha256()

        # 逐块读取 HTTP 内容，避免大资源占用整段内存。
        for block in iter(lambda: response.read(1024 * 1024), b""):
            sha.update(block)

        if response.status != 200 or actual not in mime_types(name):
            raise ValueError(f"Unexpected HTTP status or MIME: {name} {actual}")

        if sha.hexdigest() != expected:
            raise ValueError(f"HTTP hash mismatch: {name}")


def marker(release, home_screen=False):
    """生成固定入口及可选 iPhone 安装页，独立窗口打开时跳转到当前版本。"""
    url = f"releases/{release}/"
    link = html.escape(url)

    if home_screen:
        return (
            '<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
            "<title>My Mini Mart</title>"
            '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
            '<meta name="apple-mobile-web-app-capable" content="yes">'
            '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">'
            f'<link rel="manifest" href="{link}app.webmanifest">'
            "<script>/* 普通链接直接开游戏；仅 Safari 安装页保留分享入口。 */"
            f'const release = "{url}";'
            "const query = new URLSearchParams(location.search);"
            'const installing = query.get("home") === "1";query.delete("home");'
            "const suffix = query.toString();"
            'const game = release + (suffix ? "?" + suffix : "") + location.hash;'
            'if (!installing || navigator.standalone || matchMedia("(display-mode: standalone)").matches)'
            "location.replace(game);</script>"
            "<style>*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;"
            "place-items:center;color:#244b31;background:#e8f0d7;font:17px/1.5 system-ui,sans-serif;"
            "padding:max(20px,env(safe-area-inset-top)) max(20px,env(safe-area-inset-right)) "
            "max(20px,env(safe-area-inset-bottom)) max(20px,env(safe-area-inset-left))}"
            "main{max-width:420px}a{display:inline-block;padding:12px 16px;background:#244b31;"
            "color:white;border-radius:8px;text-decoration:none}</style>"
            "<main><h1>My Mini Mart</h1><p>在 iPhone Safari 点「分享」→「添加到主屏幕」。</p>"
            "<p>如有「作为网页 App 打开」选项，请打开。之后从主屏幕图标进入最新版。</p>"
            f'<a id="game-link" href="{link}">先在 Safari 游玩</a></main>'
            '<script>document.getElementById("game-link").href = game;</script></html>'
        ).encode("utf-8")

    return (
        '<!doctype html><meta charset="utf-8"><title>Preview</title>'
        f'<script>location.replace("{url}"+location.search+location.hash)</script>'
        f'<a href="{link}">Open preview</a>'
    ).encode()


def activate(site_dir, url, release):
    """切换稳定入口；入口 HTTP 校验失败时恢复原文件。"""
    entry = site_dir / "index.html"
    manifest = site_dir / "releases" / release / "app.webmanifest"
    content = marker(release, home_screen=manifest.is_file())
    old = entry.read_bytes() if entry.exists() else None

    with tempfile.TemporaryDirectory(dir=site_dir.parent.parent) as tmp:
        draft = Path(tmp) / "index.html"
        draft.write_bytes(content)
        os.replace(draft, entry)

        try:
            check(url + "?dp5_verify=" + release, "index.html", hashlib.sha256(content).hexdigest())
        except Exception:
            if old is None:
                entry.unlink()
            else:
                draft.write_bytes(old)
                os.replace(draft, entry)

            raise


def gzip_release(root):
    """为可有效压缩的静态文件生成私有副本，保留原始发布文件和校验值。"""
    count = raw = compressed = 0

    for asset in sorted(root.rglob("*")):
        relative = asset.relative_to(root)

        if HTTP_CACHE in relative.parts or asset.is_symlink() or not asset.is_file():
            continue

        if asset.suffix.lower() not in GZIP_SUFFIXES or asset.stat().st_size < 1024:
            continue

        sidecar = root / HTTP_CACHE / relative.with_name(relative.name + ".gz")
        sidecar.parent.mkdir(parents=True, exist_ok=True)
        size = asset.stat().st_size

        with tempfile.TemporaryDirectory(dir=sidecar.parent) as tmp:
            draft = Path(tmp) / "asset.gz"

            with asset.open("rb") as source, draft.open("wb") as output:
                with gzip.GzipFile(
                    filename="", mode="wb", fileobj=output, compresslevel=9, mtime=0
                ) as dest:
                    shutil.copyfileobj(source, dest)

            packed = draft.stat().st_size

            if packed * 100 >= size * 95:
                sidecar.unlink(missing_ok=True)
                continue

            # 当前线上旧副本已经校验；只有更小时才原子替换，访问中的文件保持原样。
            existing = sidecar.stat().st_size if sidecar.is_file() else size

            if packed >= existing:
                packed = existing
            else:
                try:
                    os.replace(draft, sidecar)
                except PermissionError:
                    if not sidecar.is_file():
                        raise

                    packed = existing

        count += 1
        raw += size
        compressed += packed

    return dict(compressed_files=count, original_bytes=raw, gzip_bytes=compressed)


def gzip_allowed(header):
    """尊重浏览器对 gzip 的权重；未声明或明确 q=0 时仍返回原文件。"""
    qualities = {}

    for segment in header.lower().split(","):
        name, _, options = segment.strip().partition(";")
        q = re.search(r"(?:^|;)\s*q\s*=\s*([0-9.]+)\s*(?:;|$)", options)

        try:
            qualities[name.strip()] = float(q.group(1)) if q else 1
        except ValueError:
            qualities[name.strip()] = 0

    return qualities.get("gzip", qualities.get("*", 0)) > 0


def compress(args):
    """为指定的现存版本补做 HTTP 压缩，不切换版本、也不修改原文件。"""
    if not re.fullmatch(RELEASE, args.release):
        raise ValueError("Invalid release ID")

    root = args.root.resolve(strict=True) / args.site / "releases" / args.release

    if not (root / "index.html").is_file() or root.resolve() != root:
        raise ValueError("Release not found in this site")

    print(json.dumps(gzip_release(root)))


def publish(args):
    """先验收完整新版本再切入口，失败时不覆盖当前版本。"""
    root = args.root.resolve(strict=True)
    path = args.archive.resolve(strict=True)
    url = args.base_url.rstrip("/") + "/" + args.site + "/"
    fingerprint = digest(path)

    if fingerprint != args.sha256:
        raise ValueError("Transport SHA-256 mismatch")

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    release = f"{stamp}-{fingerprint[:12]}"
    site_dir = root / args.site
    releases = site_dir / "releases"

    if site_dir.resolve() != site_dir or releases.resolve() != releases:
        raise ValueError("Site directory may not redirect outside its configured location")

    releases.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(dir=root.parent) as tmp:
        stage = Path(tmp) / "build"
        stage.mkdir()
        manifest = unpack(path, stage, args.site)
        gzip_release(stage)
        stage.rename(releases / release)

    for name in manifest["required"]:
        check(f"{url}releases/{release}/{quote(name)}", name, manifest["files"][name])

    activate(site_dir, url, release)
    print(json.dumps(dict(url=url, release=release, files=len(manifest["files"]))))


def rollback(args):
    """将一个站点恢复到已保留的版本，不修改其他站点。"""
    if not re.fullmatch(RELEASE, args.release):
        raise ValueError("Invalid release ID")

    site_dir = args.root.resolve(strict=True) / args.site
    entry = site_dir / "releases" / args.release / "index.html"
    url = args.base_url.rstrip("/") + "/" + args.site + "/"

    if not entry.is_file() or entry.resolve() != entry:
        raise ValueError("Release not found in this site")

    check(f"{url}releases/{args.release}/", "index.html", digest(entry))
    activate(site_dir, url, args.release)
    print(json.dumps(dict(url=url, release=args.release)))


class PreviewHandler(SimpleHTTPRequestHandler):
    """只读服务，不列目录；稳定入口每次重新获取。"""

    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, **MIME}

    def log_message(self, format, *args):
        """无控制台的 Windows 后台进程没有标准错误流，不因日志中断 HTTP 响应。"""
        if sys.stderr is not None:
            super().log_message(format, *args)

    def list_directory(self, _path):
        """不允许浏览预览目录清单。"""
        self.send_error(404)
        return None

    def send_head(self):
        """为版本目录协商压缩副本，保持原 URL、类型和未压缩协商回退。"""
        root = Path(self.directory)
        source = Path(self.translate_path(self.path))
        relative = source.relative_to(root)

        if HTTP_CACHE in (part.casefold() for part in relative.parts):
            self.send_error(404)
            return None

        self.version_asset = False
        self.negotiated_asset = False

        if source.is_dir() and self.path.partition("?")[0].endswith("/"):
            source /= "index.html"
            relative = source.relative_to(root)

        parts = relative.parts

        for i, part in enumerate(parts[:-1]):
            if part == "releases" and re.fullmatch(RELEASE, parts[i + 1]):
                self.version_asset = source.is_file()
                self.negotiated_asset = (
                    self.version_asset and source.suffix.lower() in GZIP_SUFFIXES
                )
                break
        else:
            return super().send_head()

        if not self.negotiated_asset or not gzip_allowed(self.headers.get("Accept-Encoding", "")):
            return super().send_head()

        release_root = root.joinpath(*parts[: i + 2])
        asset_relative = source.relative_to(release_root)
        sidecar = release_root / HTTP_CACHE / asset_relative.with_name(asset_relative.name + ".gz")

        try:
            stream = sidecar.open("rb")
        except OSError:
            return super().send_head()

        self.send_response(200)
        self.send_header("Content-Type", self.guess_type(str(source)))
        self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(os.fstat(stream.fileno()).st_size))
        self.end_headers()
        return stream

    def end_headers(self):
        """稳定入口禁止缓存；已经发布的版本资源不变，允许浏览器复用。"""
        if getattr(self, "negotiated_asset", False):
            self.send_header("Vary", "Accept-Encoding")

        cache = CACHE_VERSIONED if getattr(self, "version_asset", False) else "no-store"

        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()


def serve(args):
    """仅从专用预览根目录提供只读 HTTP，不建立上传入口。"""
    from functools import partial

    root = args.root.resolve(strict=True)
    handler = partial(PreviewHandler, directory=str(root))

    with ThreadingHTTPServer((args.bind, args.port), handler) as server:
        server.serve_forever()


def site_slug(value):
    """站点名用隔离的单段路径，不接受任意目标路径。"""
    if not re.fullmatch(SLUG, value) or re.fullmatch(RESERVED, value, re.I):
        raise argparse.ArgumentTypeError("Invalid site slug")

    return value


def main():
    """提供独立打包、发布、回退以及只读预览命令。"""
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    package = commands.add_parser("pack")
    package.add_argument("--site", type=site_slug, required=True)
    package.add_argument("--source", type=Path, required=True)
    package.add_argument("--output", type=Path, required=True)
    package.add_argument("--require", action="append", default=[])
    package.add_argument("--cocos", action="store_true")

    for action in ("publish", "rollback", "compress"):
        command = commands.add_parser(action)
        command.add_argument("--site", type=site_slug, required=True)
        command.add_argument("--root", type=Path, required=True)
        if action != "compress":
            command.add_argument("--base-url", required=True)

        if action == "publish":
            command.add_argument("--archive", type=Path, required=True)
            command.add_argument("--sha256", required=True)
        else:
            command.add_argument("--release", required=True)

    server = commands.add_parser("serve")
    server.add_argument("--root", type=Path, required=True)
    server.add_argument("--bind", default="127.0.0.1")
    server.add_argument("--port", type=int, default=8787)
    args = parser.parse_args()

    try:
        globals()[args.action](args)
    except (ValueError, OSError, HTTPError, KeyError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
