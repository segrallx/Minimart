"""从烘焙角色数据提取网页播放帧；保留原拓扑、动作时长和实际采样时间。"""

from pathlib import Path
import json

P = Path(__file__).resolve().parent.parent / "character-export"
for role in ["player", "customer", "worker1", "worker2", "worker3", "worker4"]:
    d = json.load(open(P / (role + "-baked.json")))
    out = {
        "role": role,
        "coordinateSystem": d["coordinateSystem"],
        "topology": d["topology"],
        "clips": {},
    }
    for t, f in zip(out["topology"], d["clips"]["Idle_Happy"]["frames"][0]):
        t["normals"] = f["normals"]
    names = ["Idle_Happy", "Run", "Idle_Happy_Carry", "Run_Carry", "Work_Cashier"]
    # 员工罢工复用原骨骼坐姿，不给玩家和顾客增加无关片段。
    if role.startswith("worker"):
        names.append("Sit_Caught")
    for name in names:
        c = d["clips"][name]
        nf = len(c["frames"])
        ix = sorted(set(min(nf - 1, round(i * 1.5)) for i in range(int(c["duration"] * 20) + 1)))
        if ix[-1] != nf - 1:
            ix.append(nf - 1)
        out["clips"][name] = {
            "duration": c["duration"],
            "fps": 20,
            "times": [round(i / c["fps"], 5) for i in ix],
            "frames": [[[round(v, 3) for v in r["positions"]] for r in c["frames"][i]] for i in ix],
        }
    (P / (role + "-play.json")).write_text(json.dumps(out, separators=(",", ":")))
    print(role, (P / (role + "-play.json")).stat().st_size)
