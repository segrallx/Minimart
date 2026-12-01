"""在标准 Cocos 构建后配置满屏手机外壳，使发布设置和浏览器窗口适配保持一致。"""

import argparse
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
LOADING = (
    '<div id="mm-loading"><strong>MINI MART</strong>'
    "<span data-loading-title>正在加载超市</span>"
    '<progress max="100" aria-label="加载进度"></progress>'
    '<span data-loading-stage role="status">正在启动游戏…</span>'
    '<button type="button" data-loading-retry hidden>重新加载</button></div>'
)
SHELL_STYLE = (
    "*{box-sizing:border-box}html,body{margin:0;padding:0;width:100%;"
    "height:100%;overflow:hidden;background:#a7cf82;font-family:system-ui,-apple-system,sans-serif}"
    "#GameDiv{position:fixed;inset:0;width:100%!important;height:100%!important;border:0}"
    "#Cocos3dGameContainer,canvas{width:100%!important;height:100%!important;display:block;"
    "outline:none;touch-action:none}"
    "#mm-loading{position:fixed;inset:0;z-index:100;display:grid;align-content:center;"
    "justify-items:center;gap:12px;text-align:center;padding:24px;color:#244b31;background:#e8f0d7}"
    "#mm-loading[hidden],#mm-loading [hidden]{display:none!important}"
    "#mm-loading strong{font-size:clamp(28px,7vw,38px);letter-spacing:3px}"
    "#mm-loading [data-loading-title]{font-size:19px;font-weight:750}"
    "#mm-loading [data-loading-stage]{font-size:14px;font-variant-numeric:tabular-nums}"
    "#mm-loading progress{width:min(70vw,300px);height:14px;accent-color:#467946}"
    "#mm-loading button{min-height:44px;padding:8px 20px;border:1px solid #467946;"
    "border-radius:10px;background:#f7fbed;color:#244b31;font:inherit;cursor:pointer}"
)


def prepare_frame_pacing(web):
    """修正 Creator 3.8.6 Web 限帧相位：使用 VSync 时间并容纳时间戳取整，仍每帧最多更新一次。"""
    engine = web / "cocos-js/cc.js"

    # 外壳单元夹具没有引擎文件；真实构建由打包器额外要求完整 cc.js。
    if not engine.is_file():
        return False

    source = engine.read_text()
    marker = "/* MyMinimart Web VSync 3.8.6：对齐显示帧，保留原循环 */"

    if marker in source:
        return False

    original = (
        "this._handleRAF=function(){var e=performance.now(),"
        "i=e-t._ccprivate$_startTime,n=Math.floor(i/t._ccprivate$_frameTime);"
    )
    replacement = (
        "this._handleRAF=function(stamp){"
        + marker
        + "var e=Number.isFinite(stamp)?stamp:performance.now(),"
        "i=e-t._ccprivate$_startTime,n=t._ccprivate$_frameCount;"
        "0===n||i<0?t._ccprivate$_startTime=e:"
        "i+.5>=t._ccprivate$_frameTime?"
        "t._ccprivate$_startTime=e-Math.max(0,i-t._ccprivate$_frameTime)"
        "%t._ccprivate$_frameTime:n--;"
    )

    if source.count(original) != 1:
        raise ValueError("未识别 Creator 3.8.6 Web 限帧器，请核对引擎版本后再构建。")

    # 保留高刷屏的余相位；实际刷新率略快于60或时间戳量化时，不让误差累计成漏一帧再追两步。
    # 不更改目标帧率、模拟时差、回调顺序和后台暂停，仍每个显示帧至多执行一次原回调。
    engine.write_text(source.replace(original, replacement, 1))
    return True


def prepare_web(web):
    """只修改指定构建的外壳和满屏标记；保留场景及资源配置，并允许重复执行。"""
    prepare_frame_pacing(web)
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

    if "apple-mobile-web-app-status-bar-style" not in source:
        source = source.replace(
            "</head>",
            '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">'
            "</head>",
        )

    manifest = {
        "id": "../../",
        "name": "My Mini Mart",
        "short_name": "Mini Mart",
        "start_url": "../../?home=1",
        "scope": "../../",
        "display": "standalone",
        "background_color": "#e8f0d7",
        "theme_color": "#e8f0d7",
    }
    (web / "app.webmanifest").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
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
