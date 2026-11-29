"""为已验证的 Cocos 静态构建生成文件校验记录，并连同本地启动器打包交付。"""

from pathlib import Path
import json, hashlib, zipfile

root = Path(__file__).resolve().parents[1]
web = root / "cocos-first/build/web-desktop"
out = root / "delivery/MyMiniMart-第一关-HTML.zip"
receiptPath = root / "delivery/验证记录.json"
receipt = json.loads(receiptPath.read_text())
receipt["files"] = {
    str(p.relative_to(web)): hashlib.sha256(p.read_bytes()).hexdigest()
    for p in sorted(web.rglob("*"))
    if p.is_file()
}
receipt.pop("finalState", None)
receipt["freshStartState"] = {
    "money": 0,
    "initialCashNotes": 10,
    "activeFacilities": 0,
    "served": 0,
    "completed": False,
}
receiptPath.write_text(json.dumps(receipt, ensure_ascii=False, indent=2))
launcher = """#!/bin/zsh
set -e
WEB_DIR="$(cd "$(dirname "$0")" && pwd)"
if ! curl --silent --fail http://127.0.0.1:8771/ >/dev/null; then
 nohup python3 -m http.server 8771 --bind 0.0.0.0 --directory "$WEB_DIR" > "$WEB_DIR/server.log" 2>&1 &
fi
PHONE_IP="$(ipconfig getifaddr en0 2>/dev/null || true)"
if [[ -n "$PHONE_IP" ]]; then print "手机（同一 Wi-Fi）：http://$PHONE_IP:8771/"; fi
open http://127.0.0.1:8771/
"""
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=7) as z:
    for p in sorted(web.rglob("*")):
        if p.is_file():
            z.write(p, "MyMiniMart-HTML/" + str(p.relative_to(web)))
    info = zipfile.ZipInfo("MyMiniMart-HTML/启动试玩.command")
    info.external_attr = 0o755 << 16
    info.compress_type = zipfile.ZIP_DEFLATED
    z.writestr(info, launcher)
    z.writestr(
        "MyMiniMart-HTML/试玩说明.txt",
        (
            "解压后双击启动试玩.command。需要 Python 3。Windows/Linux 可在本目录执行 python3 -m h"
            "ttp.server 8771，然后打开 http://127.0.0.1:8771/ 。\n横竖屏均可，手机与Mac连接同一Wi"
            "-Fi访问启动器显示的地址。右下角按钮进入/退出全屏，手机双指缩放；横屏默认近景。右侧视角按钮开启后单指调整朝向和俯仰，"
            "恢复默认可重置朝向，再点视角按钮回到移动。默认单指摇杆移动，WASD/方向键/点击地面也可移动，前往"
            "目标跟随开店，靠近自动操作，设施菜单可查看扩建和雇佣。自动保存本机浏览器进度。\n原资源首关经营重建；经营参数按APK默认数据和原"
            "生时序核验，材质光影、导航避让及部分过渡曲线为Cocos近似。"
        ),
    )
    z.write(receiptPath, "MyMiniMart-HTML/验证记录.json")
print(
    "Packaged",
    out,
    round(out.stat().st_size / 1e6, 2),
    "MB; SHA256",
    hashlib.sha256(out.read_bytes()).hexdigest(),
)
