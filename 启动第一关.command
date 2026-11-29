#!/bin/zsh
set -e
TASK_ROOT="$(cd "$(dirname "$0")" && pwd)"
WEB_ROOT="$TASK_ROOT/cocos-first/build/web-desktop"
if ! test -f "$WEB_ROOT/index.html"; then "$TASK_ROOT/scripts/build.command"; fi
if ! curl --silent --fail http://127.0.0.1:8768/ >/dev/null; then
 nohup python3 "$TASK_ROOT/scripts/preview_lan.py" > "$TASK_ROOT/preview-server.log" 2>&1 &
fi
PHONE_IP="$(ipconfig getifaddr en0 2>/dev/null || true)"
if [[ -n "$PHONE_IP" ]]; then
 print "手机横屏（同一 Wi-Fi）：http://$PHONE_IP:8768/?scene=store01-classic"
fi
open 'http://127.0.0.1:8768/?scene=store01-classic'
