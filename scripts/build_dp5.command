#!/bin/zsh
# 使用当前项目的 Cocos 配置重建，并打出完整的 DP5 发布包。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUILD="$ROOT/cocos-first/build/web-desktop"
ARCHIVE="${1:-$ROOT/output/dp5/MyMinimart-web.zip}"
MODE="${2:-build}"
# 独立试玩站点通过第三参数区分发布清单身份，缺省仍沿用原 MyMinimart 站点。
SITE="${3:-myminimart}"

case "$MODE" in
  build)
    "$ROOT/scripts/build.command"
    if ! grep -Eq 'build success in [0-9]+' "$ROOT/build-first.log"; then
      print -u2 "未在 Creator 日志确认本次构建成功，拒绝打包。"
      exit 1
    fi
    ;;
  package-only) ;;
  *) print -u2 "Usage: $0 [archive.zip] [build|package-only] [site]"; exit 2 ;;
esac

python3 "$ROOT/scripts/deploy_static.py" pack \
  --site "$SITE" --source "$BUILD" --output "$ARCHIVE" --cocos \
  --require src/settings.json --require src/import-map.json --require app.webmanifest \
  --require cocos-js/cc.js --require src/chunks/bundle.js \
  --require assets/main/config.json --require assets/resources/config.json
