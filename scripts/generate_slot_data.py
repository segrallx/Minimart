"""从核验过的 APK 布局数据生成运行时交互点与顾客需求，保留原始坐标和高度。"""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
source = ROOT / "fidelity-audit/layout/interaction-slots-runtime.json"
result = {}
for station, groups in json.loads(source.read_text()).items():
    result[station] = {
        kind: [{key: slot[key] for key in ["id", "name", "x", "y", "z"]} for slot in slots]
        for kind, slots in groups.items()
    }
output = ROOT / "cocos-first/assets/scripts/SlotData.ts"
demands = json.loads(
    (ROOT / "fidelity-audit/camera-state/customer-authored-demands-ordered.json").read_text()
)
output.write_text(
    (
        "// @ts-nocheck\n// 由 scripts/generate_slot_data.py 根据已核验的 Unity 1.89.5 世界槽位生成。\n"
        "// x/z 使用模拟坐标；y 保留原版手部与商品交换的高度。\nexport const SLOT_DATA = "
    )
    + json.dumps(result, ensure_ascii=False, separators=(",", ":"))
    + ";\nexport const AUTHORED_DEMANDS = "
    + json.dumps(demands, ensure_ascii=False, separators=(",", ":"))
    + ";\n"
)
print(output)
