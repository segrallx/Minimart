#!/bin/zsh
# 从同目录仓库定位工具；双击默认导入已核验的1201包，参数模式可选其他地图。
set -euo pipefail
TASK_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IMPORT_MCP="${MINIMART_IMPORT_MCP:-http://127.0.0.1:3003/mcp}"
if ! curl --silent --max-time 2 -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "$IMPORT_MCP" >/dev/null; then
  # 只启动当前 worktree 的 Creator；Python 入口还会再次校验工程路径。
  open -a /Applications/Cocos/Creator/3.8.6/CocosCreator.app --args --project "$TASK_ROOT/cocos-first"
  for attempt in {1..60}; do
    if curl --silent --max-time 2 -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "$IMPORT_MCP" >/dev/null; then break; fi
    sleep 2
  done
fi
if (( $# == 0 )); then
  set -- --package "$HOME/Documents/MiniMart-UnityImport/Packages/MinimartEgypt1201.zip"
fi
python3 "$TASK_ROOT/scripts/import_unity_map.py" "$@" --mcp "$IMPORT_MCP"
print "导入入口执行完成，请在 Creator 查看已保存的原生场景。"
