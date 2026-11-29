"""导出 Big_Store_1 五个收银台的真实打包箱世界锚点，复用原箱体几何。"""

from pathlib import Path
import json
import math
import numpy as np

helper_path = Path(__file__).with_name("export_characters.py")
helper = helper_path.read_text().split("\nclips = [", 1)[0]
exec(compile(helper, str(helper_path), "exec"))
f = e.load_file(str(D / "level21"))
OUT = ROOT / "cocos-first/assets/resources/mm/big-store1"
rows = json.loads(
    (ROOT / "fidelity-audit/mobile-first-level/scene21-business-components.json").read_text()
)
transforms = {}
for obj in f.objects.values():
    if obj.type.name in ["Transform", "RectTransform"]:
        transforms[obj.path_id] = obj.read_typetree()


def multiply(a, b):
    """按父子顺序组合原 Unity 四元数，保持锚点旋转不被世界缩放污染。"""
    x, y, z, w = a
    bx, by, bz, bw = b
    return [
        w * bx + x * bw + y * bz - z * by,
        w * by - x * bz + y * bw + z * bx,
        w * bz + x * by - y * bx + z * bw,
        w * bw - x * bx - y * by - z * bz,
    ]


cache = {}


def world(tid):
    """递归计算原始世界位置与旋转，保留所有场景父级和收银台局部槽位。"""
    if not tid:
        return np.eye(4), [0, 0, 0, 1]
    if tid not in cache:
        data = transforms[tid]
        parent, rotation = world(data["m_Father"]["m_PathID"])
        local = vec(data["m_LocalRotation"])
        cache[tid] = (
            parent @ mat(vec(data["m_LocalPosition"]), local, vec(data["m_LocalScale"])),
            multiply(rotation, local),
        )
    return cache[tid]


cashiers = {}
for row in rows:
    if row["class"] != "CashierController" or not row["path"].startswith("/BigMart01/"):
        continue
    tid = row["data"]["boxTransformSlot"]["m_PathID"]
    matrix, rotation = world(tid)
    x, y, z, w = rotation
    reflected = [-x, -y, z, w]
    rm = mat([0, 0, 0], reflected, [1, 1, 1])
    cashiers[row["name"]] = {
        "sourceTransformId": tid,
        "sourceComponentId": row["componentId"],
        "position": [float(matrix[0, 3]), float(matrix[1, 3]), float(-matrix[2, 3])],
        "rotation": reflected,
        "yaw": math.degrees(math.atan2(rm[0, 2], rm[0, 0])),
    }
assert len(cashiers) == 5, len(cashiers)
(OUT / "checkout-anchors.json").write_text(
    json.dumps({"sourceVersion": "My Mini Mart 1.89.5", "cashiers": cashiers}, indent=2)
)
print(json.dumps(cashiers))
