"""导出原第一家商店的 PackagingBasket 预制体状态与收银挂点。"""

from pathlib import Path
import json, numpy as np, math

helper = Path(__file__).with_name("export_characters.py").read_text().split("clips=[decode_clip")[0]
exec(compile(helper, str(Path(__file__).with_name("export_characters.py")), "exec"))
g = e.load_file(str(D / "sharedassets1.assets.split0"))
B = np.diag([1, 1, -1, 1])
trees = {}
cacheworld = {}


def transform(af, tid):
    """从指定 Unity 资源文件读取变换类型树，供收银道具层级计算复用。"""
    return af.objects[tid].read_typetree()


def world(af, tid):
    """按资源文件与节点标识缓存完整世界矩阵，递归保留预制体的父级变换。"""
    if not tid:
        return np.eye(4)
    key = (af.name, tid)
    if key not in cacheworld:
        t = transform(af, tid)
        cacheworld[key] = world(af, t["m_Father"]["m_PathID"]) @ mat(
            vec(t["m_LocalPosition"]), vec(t["m_LocalRotation"]), vec(t["m_LocalScale"])
        )
    return cacheworld[key]


def goTransform(af, gid):
    """从原始 GameObject 的组件列表取得 Transform 标识，供模型与挂点定位。"""
    go = af.objects[gid].read_typetree()
    return next(
        c["component"]["m_PathID"]
        for c in go["m_Component"]
        if af.objects[c["component"]["m_PathID"]].type.name == "Transform"
    )


root = goTransform(g, 4060)


def convertSlot(af, tid, relative=None):
    """导出挂点位置和偏航角，可相对指定根节点求值，并统一进行 Z 轴反射。"""
    m = world(af, tid)
    if relative:
        m = np.linalg.inv(world(af, relative)) @ m
    m = B @ m @ B
    return {
        "sourceTransformId": tid,
        "position": np.round(m[:3, 3], 6).tolist(),
        "yaw": round(math.atan2(m[0, 2], m[0, 0]) * 180 / math.pi, 6),
    }


def exportState(gid):
    """导出包装篮指定状态的网格与材质引用，将子节点变换烘焙到预制体根坐标。"""
    go = g.objects[gid].read_typetree()
    tid = goTransform(g, gid)
    m = np.linalg.inv(world(g, root)) @ world(g, tid)
    mf = next(
        g.objects[c["component"]["m_PathID"]]
        for c in go["m_Component"]
        if g.objects[c["component"]["m_PathID"]].type.name == "MeshFilter"
    )
    mr = next(
        g.objects[c["component"]["m_PathID"]]
        for c in go["m_Component"]
        if g.objects[c["component"]["m_PathID"]].type.name == "MeshRenderer"
    )
    mesh = readref(mf.read_typetree()["m_Mesh"], g)
    h = MeshHandler(mesh.read())
    h.process()
    v = (m @ np.c_[h.m_Vertices, np.ones(len(h.m_Vertices))].T).T[:, :3]
    n = (m[:3, :3] @ np.array(h.m_Normals).T).T
    v[:, 2] *= -1
    n[:, 2] *= -1
    uv = np.array(h.m_UV0)
    uv[:, 1] = 1 - uv[:, 1]
    materials = []
    for ref in mr.read_typetree()["m_Materials"]:
        o = readref(ref, g)
        materials.append(o.assets_file.name.split("/")[-1] + ":" + str(o.path_id))
    parts = []
    for i, triangles in enumerate(h.get_triangles()):
        parts.append(
            {
                "sourceMeshId": mesh.path_id,
                "material": materials[min(i, len(materials) - 1)],
                "positions": np.round(v, 6).flatten().tolist(),
                "normals": np.round(n, 6).flatten().tolist(),
                "uvs": uv.flatten().tolist(),
                "indices": np.array(triangles)[:, ::-1].flatten().tolist(),
            }
        )
    return {"sourceGameObjectId": gid, "sourceName": go["m_Name"], "parts": parts}


payload = {
    "sourceVersion": "My Mini Mart 1.89.5",
    "sourcePrefab": "sharedassets1.assets:24371 BoxController PackagingBasket",
    "coordinateSystem": (
        "right-handed Y-up, Unity Z reflected; prefab root removed, child"
        " rotation baked; UV flipped once"
    ),
    "states": {"open": exportState(2734), "closed": exportState(5826)},
    "cashiers": {"cashierA": convertSlot(f, 14500), "cashierB": convertSlot(f, 15202)},
    "inputSlots": [convertSlot(g, tid, root) for tid in [8533, 8315, 8579, 8944]],
    "cashSlot": convertSlot(f, 10755, 13226),
}
p = ROOT / "cocos-first/assets/resources/mm/characters/checkout.json"
p.write_text(json.dumps(payload, separators=(",", ":")))
(ROOT / "character-export/checkout-assets.json").write_text(json.dumps(payload, indent=2))
print({k: v for k, v in payload.items() if k != "states"})
print(
    {
        k: {
            "meshes": [p["sourceMeshId"] for p in v["parts"]],
            "vertices": [len(p["positions"]) // 3 for p in v["parts"]],
        }
        for k, v in payload["states"].items()
    }
)
