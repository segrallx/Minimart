"""在标准 Cocos 构建后配置满屏手机外壳，使发布设置和浏览器窗口适配保持一致。"""

import argparse
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
LOADING = (
    '<div id="mm-loading"><strong>MINI MART</strong>'
    "<span>正在布置你的第一间超市…</span><i></i></div>"
)
SHELL_STYLE = (
    "*{box-sizing:border-box}html,body{margin:0;padding:0;width:100%;"
    "height:100%;overflow:hidden;background:#a7cf82;font-family:syste"
    "m-ui,-apple-system,sans-serif}#GameDiv{position:fixed;inset:0;wi"
    "dth:100%!important;height:100%!important;border:0}#Cocos3dGameCo"
    "ntainer,canvas{width:100%!important;height:100%!important;displa"
    "y:block;outline:none;touch-action:none}#mm-loading{position:fixe"
    "d;inset:0;z-index:100;display:flex;align-items:center;justify-co"
    "ntent:center;flex-direction:column;gap:18px;color:#245e36;backgr"
    "ound:#e8f0d7}#mm-loading strong{font-size:38px;letter-spacing:3p"
    "x}#mm-loading span{font-size:14px}#mm-loading i{width:100px;heig"
    "ht:5px;border-radius:6px;background:linear-gradient(90deg,#62a54"
    "b,#d8e9bb,#62a54b);background-size:200% 100%;animation:loading 1"
    ".3s linear infinite}@keyframes loading{to{background-position:20"
    "0% 0}}"
)


def prepare_web(web):
    """只修改指定构建的外壳和满屏标记；保留场景及资源配置，并允许重复执行。"""
    index_path = web / "index.html"
    settings_path = web / "src/settings.json"
    source = index_path.read_text()
    settings = json.loads(settings_path.read_text())
    game_div = re.search(r"<div\b[^>]*\bid\s*=\s*([\"'])GameDiv\1[^>]*>", source)
    if not game_div:
        raise ValueError("构建缺少 GameDiv，不能配置浏览器窗口适配。")

    # CSS 将 GameDiv 铺满视窗时，必须走 BrowserWindow 分支才能正常通知投影尺寸变化。
    opening = game_div.group()
    attribute = r"\bcc_exact_fit_screen\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s>]+)"
    if re.search(attribute, opening):
        opening = re.sub(attribute, 'cc_exact_fit_screen="true"', opening)
    else:
        opening = opening[:-1] + ' cc_exact_fit_screen="true">'
    source = source[: game_div.start()] + opening + source[game_div.end() :]
    settings.setdefault("screen", {})["exactFitScreen"] = True

    source = source.replace(
        "<title>Cocos Creator | MiniMart</title>",
        "<title>My Mini Mart · 第一间超市</title>",
    )
    source = source.replace(
        "width=device-width,user-scalable=no,initial-scale=1,minimum-scale=1,"
        "maximum-scale=1,minimal-ui=true",
        "width=device-width,initial-scale=1,viewport-fit=cover",
    )
    source = source.replace('<meta name="screen-orientation" content="portrait"/>', "")
    source = source.replace('<h1 class="header">MiniMart</h1>', "")
    start = source.find('    <p class="footer">')
    end = source.find("</p>", start)
    if start >= 0 and end >= 0:
        source = source[:start] + source[end + 4 :]
    source = source.replace("1280px; height: 960px", "1280px; height: 720px")
    source = source.replace('height="960"', 'height="720"')

    if not re.search(r"\bid\s*=\s*([\"'])mm-loading\1", source):
        body = re.search(r"<body\b[^>]*>", source)
        if not body:
            raise ValueError("构建缺少 body，不能插入加载提示。")
        source = source[: body.end()] + "\n" + LOADING + source[body.end() :]

    index_path.write_text(source)
    settings_path.write_text(json.dumps(settings, ensure_ascii=False, indent=2) + "\n")
    (web / "style.css").write_text(SHELL_STYLE)


def main():
    """默认处理项目标准发布目录，也支持将临时构建目录注入独立回归。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--web", type=Path, default=ROOT / "cocos-first/build/web-desktop")
    args = parser.parse_args()
    prepare_web(args.web)
    print("HTML shell prepared:", args.web)


if __name__ == "__main__":
    main()
