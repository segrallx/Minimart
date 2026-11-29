#!/bin/zsh
set -e
TASK_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
python3 "$TASK_ROOT/scripts/preview_lan.py"
