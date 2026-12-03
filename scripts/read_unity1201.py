"""只读解析 Unity 导出的 Lua 字面量表，不执行 Lua 或改写源工程。"""

from pathlib import Path
import json
import re

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "temp/unity1201"


class LuaTableReader:
    """识别导出表中的数字、字符串、布尔、键和数组，拒绝未识别的表达式。"""

    def __init__(self, text):
        """跳过赋值或 return 前缀，从第一个字面量表开始逐词读取。"""
        text = re.sub(r"--[^\n]*", "", text)
        text = text[text.index("{") :]
        pattern = (
            r'\s*("(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|'
            r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|"
            r"[A-Za-z_]\w*|[{}\[\]=,;])"
        )
        self.tokens = re.findall(pattern, text)
        self.index = 0

    def take(self, expected=None):
        """消费一个词并校验固定分隔符，使损坏表格明确失败。"""
        value = self.tokens[self.index]
        self.index += 1
        if expected is not None and value != expected:
            raise ValueError((expected, value, self.index))
        return value

    def value(self):
        """递归读取字面量；连续的从一开始的数值键转换成 JSON 数组。"""
        token = self.take()
        if token == "{":
            result = {}
            next_index = 1
            while self.tokens[self.index] != "}":
                if self.tokens[self.index] == "[":
                    self.take("[")
                    key = self.value()
                    self.take("]")
                    self.take("=")
                    result[key] = self.value()
                elif self.tokens[self.index + 1] == "=":
                    key = self.take()
                    self.take("=")
                    result[key] = self.value()
                else:
                    result[next_index] = self.value()
                    next_index += 1
                if self.tokens[self.index] in (",", ";"):
                    self.take()
            self.take("}")
            if result and set(result) == set(range(1, len(result) + 1)):
                return [result[i] for i in range(1, len(result) + 1)]
            return result
        if token.startswith('"'):
            return json.loads(token)
        if token in ("true", "false", "nil"):
            return {"true": True, "false": False, "nil": None}[token]
        if re.fullmatch(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?", token):
            return float(token) if any(c in token for c in ".eE") else int(token)
        raise ValueError("不允许执行 Lua 表达式: " + token)


def main():
    """将已接收的源表保存在忽略的转换目录，打印可核对的实例摘要。"""
    for path in (WORK / "export/source").glob("*.lua"):
        data = LuaTableReader(path.read_text(encoding="utf-8-sig")).value()
        (WORK / (path.stem + ".json")).write_text(json.dumps(data, ensure_ascii=False, indent=2))
    data = json.loads((WORK / "MinimartEgypt1201_config.json").read_text())
    print("general", json.dumps(data["general"], ensure_ascii=False))
    print(
        "actors", len(data["instances"]["actors"]), "buildings", len(data["instances"]["buildings"])
    )
    for building in data["instances"]["buildings"]:
        summary = {
            k: building.get(k)
            for k in (
                "id",
                "bType",
                "prefabName",
                "isLock",
                "position",
                "producer",
                "processor",
                "unlock",
                "staffHire",
                "resourcePile",
            )
            if k in building
        }
        print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    main()
