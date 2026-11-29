"""打包、校验和发布静态网页。每个项目有独立入口和不可变版本。"""

import argparse
import hashlib
import html
import json
import mimetypes
import os
import re
import shutil
import tempfile
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile

MANIFEST = ".dp5-manifest.json"
MAX_BYTES = 1024**3
SLUG = r"[a-z0-9][a-z0-9-]{0,49}"
RELEASE = r"[0-9]{8}T[0-9]{6}Z-[0-9a-f]{12}"
RESERVED = r"(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?"
MIME = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".mjs": "application/javascript",
    ".json": "application/json",
    ".wasm": "application/wasm",
}


def digest(path):
    """逐块计算文件指纹，不将整个构建包读入内存。"""
    sha = hashlib.sha256()

    with path.open("rb") as stream:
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

        for block in iter(lambda: response.read(1024 * 1024), b""):
            sha.update(block)

        if response.status != 200 or actual not in mime_types(name):
            raise ValueError(f"Unexpected HTTP status or MIME: {name} {actual}")

        if sha.hexdigest() != expected:
            raise ValueError(f"HTTP hash mismatch: {name}")


def marker(release):
    """生成不缓存的稳定入口，跳转时保留场景参数和锚点。"""
    url = f"releases/{release}/"
    link = html.escape(url)

    return (
        '<!doctype html><meta charset="utf-8"><title>Preview</title>'
        f'<script>location.replace("{url}"+location.search+location.hash)</script>'
        f'<a href="{link}">Open preview</a>'
    ).encode()


def activate(site_dir, url, release):
    """切换稳定入口；入口 HTTP 校验失败时恢复原文件。"""
    entry = site_dir / "index.html"
    content = marker(release)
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

    def list_directory(self, _path):
        """不允许浏览预览目录清单。"""
        self.send_error(404)
        return None

    def end_headers(self):
        """禁止缓存稳定入口，避免继续看见旧版本。"""
        if "/releases/" not in self.path.partition("?")[0]:
            self.send_header("Cache-Control", "no-store")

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

    for action in ("publish", "rollback"):
        command = commands.add_parser(action)
        command.add_argument("--site", type=site_slug, required=True)
        command.add_argument("--root", type=Path, required=True)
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
