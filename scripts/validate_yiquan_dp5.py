"""只读核验独立 DP5 站点的完整发布包、gzip 字节及原文件回退。"""

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import quote, urljoin, urlsplit, urlunsplit
from urllib.request import Request, urlopen
from zipfile import ZipFile

from deploy_static import MANIFEST, mime_types, safe_name


RELEASE_PATTERN = r"[0-9]{8}T[0-9]{6}Z-[0-9a-f]{12}"
ROOT = Path(__file__).resolve().parents[1]


def sha256(data):
    """对真实接收或解压后的字节计算 SHA，不能以文件长度替代内容一致性。"""
    return hashlib.sha256(data).hexdigest()


def get_bytes(url, accept, timeout):
    """明确声明压缩协商方式，并保留原始传输字节与响应头用于独立验收。"""
    request = Request(url, headers={"Accept-Encoding": accept})

    with urlopen(request, timeout=timeout) as response:
        return {
            "status": response.status,
            "url": response.geturl(),
            "mime": response.headers.get_content_type(),
            "encoding": response.headers.get("Content-Encoding", "identity").lower(),
            "cache_control": response.headers.get("Cache-Control", ""),
            "vary": response.headers.get("Vary", ""),
            "body": response.read(),
        }


def stable_location(url):
    """规范固定入口的目录地址，去除场景参数而不改变站点路径或主机。"""
    parsed = urlsplit(url)

    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("固定入口必须是 HTTP 或 HTTPS 地址")

    path = parsed.path

    if path.endswith("/index.html"):
        path = path[: -len("index.html")]
    elif not path.endswith("/"):
        path += "/"

    return urlunsplit((parsed.scheme, parsed.netloc, path, "", ""))


def locate_release(stable_url, timeout):
    """只解析发布器写入的不可变版本路径，不执行入口脚本或跟随任意脚本地址。"""
    response = get_bytes(stable_url, "identity", timeout)

    if response["status"] != 200 or response["mime"] != "text/html":
        raise ValueError("固定入口未返回 HTML 200")

    if response["encoding"] not in {"identity", ""}:
        raise ValueError("固定入口的 identity 回退返回了压缩内容")

    expected_origin = urlsplit(stable_url)
    actual_origin = urlsplit(response["url"])

    if (expected_origin.scheme, expected_origin.netloc) != (
        actual_origin.scheme,
        actual_origin.netloc,
    ):
        raise ValueError("固定入口跳转到了其他主机")

    text = response["body"].decode("utf-8")
    releases = set(re.findall(r"releases/(" + RELEASE_PATTERN + r")/", text))

    if len(releases) != 1:
        raise ValueError(f"固定入口版本不唯一或缺失：{sorted(releases)}")

    release = releases.pop()
    release_url = urljoin(stable_url, f"releases/{release}/")
    return (
        release,
        release_url,
        {
            "url": response["url"],
            "status": response["status"],
            "sha256": sha256(response["body"]),
            "bytes": len(response["body"]),
            "cache_control": response["cache_control"],
        },
    )


def inspect_archive(path, expected_site):
    """逐项核对 ZIP 原文件与包内清单，以本次构建原字节建立线上验收基准。"""
    with ZipFile(path) as archive:
        manifest = json.loads(archive.read(MANIFEST))

        if manifest.get("site") != expected_site:
            raise ValueError(f"发布包站点不匹配：{manifest.get('site')}")

        files = manifest["files"]
        names = archive.namelist()

        if len(names) != len(set(names)) or set(names) != set(files) | {MANIFEST}:
            raise ValueError("ZIP 文件与发布清单不一致")

        if "index.html" not in files or not set(manifest["required"]) <= set(files):
            raise ValueError("发布包缺少必验入口或资源")

        for name, expected in files.items():
            safe_name(name)
            digest = hashlib.sha256()

            with archive.open(name) as source:
                while chunk := source.read(1024 * 1024):
                    digest.update(chunk)

            if digest.hexdigest() != expected:
                raise ValueError(f"ZIP 原字节与清单不一致：{name}")

    digest = hashlib.sha256()

    with path.open("rb") as source:
        while chunk := source.read(1024 * 1024):
            digest.update(chunk)

    return manifest, digest.hexdigest()


def check_asset(name, expected, release_url, accept, timeout):
    """从同一不可变版本读取资源，验证 MIME、缓存、压缩协商和解压后 SHA。"""
    result = {"name": name, "accept_encoding": accept, "passed": False}

    try:
        url = urljoin(release_url, quote(name))
        response = get_bytes(url, accept, timeout)
        payload = response.pop("body")
        result.update(response)
        result["transfer_bytes"] = len(payload)

        if response["status"] != 200 or response["mime"] not in mime_types(name):
            raise ValueError(f"HTTP 状态或 MIME 错误：{response['status']} / {response['mime']}")

        if response["url"] != url:
            raise ValueError("不可变版本资源发生额外跳转")

        if "immutable" not in response["cache_control"]:
            raise ValueError("版本资源缺少不可变缓存标记")

        encoding = response["encoding"]

        if accept == "identity" and encoding not in {"identity", ""}:
            raise ValueError("identity 回退仍返回压缩内容")

        if encoding == "gzip":
            if "accept-encoding" not in response["vary"].lower():
                raise ValueError("gzip 响应缺少 Vary: Accept-Encoding")

            decoded = gzip.decompress(payload)
        elif encoding in {"identity", ""}:
            decoded = payload
        else:
            raise ValueError(f"未预期的内容编码：{encoding}")

        result["original_bytes"] = len(decoded)
        result["sha256"] = sha256(decoded)

        if result["sha256"] != expected:
            raise ValueError("HTTP 解压后原字节与 ZIP 不一致")

        result["passed"] = True
    except Exception as error:
        result["error"] = str(error)

    return result


def shared_entry_check(preflight, timeout):
    """对照发布前快照核验共享根入口，保证独立发布没有切换文兄或原站版本。"""
    if not preflight.is_file():
        return {"checked": False, "reason": "未提供可读的共享入口发布前快照"}

    before = json.loads(preflight.read_text(encoding="utf-8"))
    url = before["siteBase"]
    response = get_bytes(url, "identity", timeout)
    actual = sha256(response["body"])
    expected = before["sharedRootIndexSha256"]

    return {
        "checked": True,
        "url": url,
        "passed": response["status"] == 200 and actual == expected,
        "expected_sha256": expected,
        "actual_sha256": actual,
        "before_release_ids": before.get("sharedRootReleaseIds", []),
    }


def parse_args():
    """只接收本轮归档和目标固定入口，输出默认落入一权关验收目录。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("stable_url")
    parser.add_argument("--site", default="yiquan1")
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--timeout", type=float, default=30)
    parser.add_argument(
        "--output", type=Path, default=ROOT / "fidelity-audit/yiquan1/dp5-http-validation.json"
    )
    parser.add_argument(
        "--preflight", type=Path, default=ROOT / "fidelity-audit/yiquan1/dp5-preflight.json"
    )
    args = parser.parse_args()

    if not 1 <= args.workers <= 16 or args.timeout <= 0:
        parser.error("并发数应为 1 至 16，超时必须大于零")

    return args


def main():
    """所有线上内容只读下载，完整记录失败项，只有全部检查通过才返回成功。"""
    args = parse_args()
    report = {
        "capturedAt": datetime.now(timezone.utc).isoformat(),
        "archive": str(args.archive.resolve()),
        "site": args.site,
        "stable_url": stable_location(args.stable_url),
        "passed": False,
        "scope": "完整静态 HTTP、gzip 与原字节验收；不代表浏览器玩法验收",
    }

    try:
        manifest, archive_sha = inspect_archive(args.archive.resolve(strict=True), args.site)
        release, release_url, stable = locate_release(report["stable_url"], args.timeout)

        if not release.endswith("-" + archive_sha[:12]):
            raise ValueError("线上版本指纹与本轮 ZIP 不一致")

        report.update(
            archive_sha256=archive_sha,
            release=release,
            release_url=release_url,
            stable=stable,
            expected_files=len(manifest["files"]),
        )
        assets = []

        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futures = [
                pool.submit(check_asset, name, expected, release_url, "gzip", args.timeout)
                for name, expected in manifest["files"].items()
            ]

            for future in as_completed(futures):
                assets.append(future.result())

        by_name = {result["name"]: result for result in assets}
        report["files"] = [by_name[name] for name in sorted(by_name)]
        report["identity"] = [
            check_asset(name, manifest["files"][name], release_url, "identity", args.timeout)
            for name in manifest["required"]
        ]
        compressed = [result for result in assets if result.get("encoding") == "gzip"]
        report["summary"] = {
            "checked_files": len(assets),
            "passed_files": sum(result["passed"] for result in assets),
            "gzip_files": len(compressed),
            "gzip_original_bytes": sum(result.get("original_bytes", 0) for result in compressed),
            "gzip_transfer_bytes": sum(result.get("transfer_bytes", 0) for result in compressed),
            "identity_checks": len(report["identity"]),
            "identity_passed": sum(result["passed"] for result in report["identity"]),
        }
        final_stable = get_bytes(report["stable_url"], "identity", args.timeout)
        report["stable_unchanged_during_validation"] = (
            sha256(final_stable["body"]) == stable["sha256"]
        )
        report["shared_entry"] = shared_entry_check(args.preflight, args.timeout)
        report["passed"] = (
            len(assets) == len(manifest["files"])
            and all(result["passed"] for result in assets)
            and all(result["passed"] for result in report["identity"])
            and len(compressed) > 0
            and report["stable_unchanged_during_validation"]
            and report["shared_entry"].get("passed", True)
        )
    except Exception as error:
        report["error"] = str(error)

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(
        json.dumps(
            {
                "passed": report["passed"],
                "release": report.get("release"),
                "summary": report.get("summary"),
                "error": report.get("error"),
                "report": str(args.output.resolve()),
            },
            ensure_ascii=False,
        )
    )
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
