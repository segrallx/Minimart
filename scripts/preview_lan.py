#!/usr/bin/env python3
"""仅向同一局域网的手机提供已构建游戏，限制目录浏览并禁用缓存。"""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import socket
import subprocess

WEB = Path(__file__).resolve().parents[1] / "cocos-first" / "build" / "web-desktop"
PORT = 8768
ENTRY = "/?scene=store01-classic"


class GameServer(ThreadingHTTPServer):
    """容纳手机与桌面同时冷加载的资源连接，避免默认五个待接连接溢出后被重置。"""

    request_queue_size = 64


class GameHandler(SimpleHTTPRequestHandler):
    """沿用静态文件服务，只开放构建目录内资源并确保手机刷新能取得新版本。"""

    def list_directory(self, path):
        """禁止列出目录内容，避免把构建包内部文件作为索引暴露。"""
        self.send_error(403, "Directory listing is disabled")
        return None

    def end_headers(self):
        """为每次响应附加禁用缓存指令，使反复试玩能够加载最新构建资源。"""
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def lan_ip():
    """优先读取 Mac 网卡地址，再用 UDP 路由推断局域网地址，失败时回退本机地址。"""
    for interface in ("en0", "en1"):
        try:
            result = subprocess.run(
                ["ipconfig", "getifaddr", interface], capture_output=True, text=True
            )
            if result.returncode == 0 and result.stdout.strip():
                return result.stdout.strip()
        except FileNotFoundError:
            break
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as connection:
        try:
            connection.connect(("192.0.2.1", 9))
            return connection.getsockname()[0]
        except OSError:
            return "127.0.0.1"


if __name__ == "__main__":
    if not (WEB / "index.html").is_file():
        raise SystemExit("Build the Cocos project first: scripts/build.command")
    print(f"Mac: http://127.0.0.1:{PORT}{ENTRY}", flush=True)
    print(f"Phone (same Wi-Fi, landscape): http://{lan_ip()}:{PORT}{ENTRY}", flush=True)
    try:
        server = GameServer(("0.0.0.0", PORT), partial(GameHandler, directory=str(WEB)))
    except OSError as error:
        if error.errno == 48:
            raise SystemExit("Port 8768 is already running. Use the address above.")
        raise
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
