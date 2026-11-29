"""在标准 Cocos 构建后调整 HTML 外壳，配置手机视口、全屏画布与加载提示。"""

from pathlib import Path

p = Path(__file__).resolve().parents[1] / "cocos-first/build/web-desktop"
f = p / "index.html"
s = f.read_text()
s = s.replace("<title>Cocos Creator | MiniMart</title>", "<title>My Mini Mart · 第一间超市</title>")
s = s.replace(
    "width=device-width,user-scalable=no,initial-scale=1,minimum-scale=1,maximum-scale=1,minimal-ui=true",
    "width=device-width,initial-scale=1,viewport-fit=cover",
)
s = s.replace('<meta name="screen-orientation" content="portrait"/>', "")
s = s.replace('<h1 class="header">MiniMart</h1>', "")
start = s.find('    <p class="footer">')
end = s.find("</p>", start)
if start >= 0:
    s = s[:start] + s[end + 4 :]
s = (
    s.replace("1280px; height: 960px", "1280px; height: 720px")
    .replace('height="960"', 'height="720"')
    .replace(
        "<body>",
        '<body>\n<div id="mm-loading"><strong>MINI MART</strong><span>正在布置你的第一间超市…</span><i></i></div>',
    )
)
f.write_text(s)
(p / "style.css").write_text(
    (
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
)
print("HTML shell prepared:", p)
