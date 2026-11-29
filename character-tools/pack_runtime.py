"""把角色烘焙帧打包为小端浮点流，并输出可定位每个动作帧的索引。"""

from pathlib import Path
import json, struct, gzip
import numpy as np

P = Path(__file__).resolve().parent.parent / "character-export"
for role in ["player", "customer", "worker1", "worker2", "worker3", "worker4"]:
    d = json.load(open(P / (role + "-baked.json")))
    b = bytearray()
    meta = {
        "role": role,
        "coordinateSystem": d["coordinateSystem"],
        "dataFile": role + ".frames.bin",
        "topology": d["topology"],
        "clips": {},
    }
    for name in ["Idle_Happy", "Run", "Idle_Happy_Carry", "Run_Carry", "Work_Cashier"]:
        c = d["clips"][name]
        nf = len(c["frames"])
        stride = sum(len(m["positions"]) + len(m["normals"]) for m in c["frames"][0])
        offset = len(b)
        # 从已烘焙的 30fps 数据中选取最邻近的 20fps 播放帧。
        indices = sorted(
            set(min(nf - 1, round(i * 1.5)) for i in range(int(c["duration"] * 20) + 1))
        )  # 原 GLB 仍保留完整的 30fps 动作曲线。
        if indices[-1] != nf - 1:
            indices.append(nf - 1)
        for idx in indices:
            for r in c["frames"][idx]:
                b.extend(np.array(r["positions"], dtype="<f4").tobytes())
                b.extend(np.array(r["normals"], dtype="<f4").tobytes())
        meta["clips"][name] = {
            "duration": c["duration"],
            "fps": 20,
            "frameCount": len(indices),
            "byteOffset": offset,
            "floatStride": stride,
            "times": [i / c["fps"] for i in indices],
        }
    meta["topology"] = [{**t, "vertexCount": len(t["uv"]) // 2} for t in meta["topology"]]
    (P / (role + ".frames.bin")).write_bytes(b)
    (P / (role + "-runtime.json")).write_text(json.dumps(meta, separators=(",", ":")))
    print(role, len(b))
