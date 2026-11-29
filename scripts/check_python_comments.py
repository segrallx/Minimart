"""用标准库语法树检查项目 Python 函数说明，不导入或执行导出工具。"""

import ast
import io
import json
from pathlib import Path
import re
import sys
import tokenize


CHINESE = re.compile(r"[\u3400-\u9fff]")
DIRECTIVE = re.compile(r"^#!|coding[:=]|noqa|type:\s*ignore|ruff:|fmt:|mypy:")


def inspect(filename, root):
    """逐个检查函数文档、局部回调和人工注释，返回可供编辑器定位的问题。"""
    text = filename.read_text(encoding="utf8")
    tree = ast.parse(text, filename=str(filename))
    comments = {}
    issues = []
    functions = 0
    relative = filename.relative_to(root)
    for token in tokenize.generate_tokens(io.StringIO(text).readline):
        if token.type != tokenize.COMMENT:
            continue
        comments[token.start[0]] = token.string
        if not CHINESE.search(token.string) and not DIRECTIVE.search(token.string):
            if re.search(r"[a-zA-Z]", token.string):
                issues.append(f"{relative}:{token.start[0]}: 人工注释应使用中文")
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            functions += 1
            if not CHINESE.search(ast.get_docstring(node) or ""):
                issues.append(f"{relative}:{node.lineno}: 函数缺少中文意图与作用说明")
        elif isinstance(node, ast.Lambda):
            functions += 1
            nearby = "\n".join(
                comments.get(line, "") for line in range(max(1, node.lineno - 4), node.lineno + 1)
            )
            if not CHINESE.search(nearby):
                issues.append(f"{relative}:{node.lineno}: lambda 缺少紧邻的中文用途说明")
    return functions, issues


root = Path(sys.argv[1]).resolve()
count = 0
issues = []
for argument in sys.argv[2:]:
    total, found = inspect(Path(argument), root)
    count += total
    issues.extend(found)
print(json.dumps({"functions": count, "issues": issues}, ensure_ascii=False))
