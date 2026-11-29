#!/bin/zsh
set -e
TASK_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
set +e
/Applications/Cocos/Creator/3.8.6/CocosCreator.app/Contents/MacOS/CocosCreator --project "$TASK_ROOT/cocos-first" --build "configPath=$TASK_ROOT/build-config.json" > "$TASK_ROOT/build-first.log" 2>&1
BUILD_RESULT=$?
set -e
if [[ "$BUILD_RESULT" != 0 && "$BUILD_RESULT" != 36 ]]; then
 tail -40 "$TASK_ROOT/build-first.log"
 exit "$BUILD_RESULT"
fi
python3 "$TASK_ROOT/scripts/finish_web.py"
