"""运行项目规定版本的 Python 排版器，优先使用本地虚拟环境并支持只读检查。"""

from pathlib import Path
import shutil
import subprocess
import sys


root = Path(__file__).resolve().parents[1]
local_ruff = root / ".venv/bin/ruff"
executable = str(local_ruff) if local_ruff.is_file() else shutil.which("ruff")
if not executable:
    raise SystemExit(
        "Install development tools first: python3 -m pip install -r requirements-dev.txt"
    )

command = [executable, "format", "--config", str(root / "pyproject.toml")]
if "--check" in sys.argv:
    command.append("--check")
command.extend([str(root / "scripts"), str(root / "character-tools")])
raise SystemExit(subprocess.call(command, cwd=root))
