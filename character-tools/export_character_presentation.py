"""导出原顾客网格的 UV 变体与搬运挂点变换。

通过已有类型树核验记录查找脚本引用，再读取实际 Unity Transform 和 Mesh；
仅使用原始资源数据，不添加顶点颜色或额外染色。
"""

from pathlib import Path
import json, numpy as np, struct

helper = Path(__file__).with_name("export_characters.py").read_text().split("clips=[decode_clip")[0]
exec(compile(helper, str(Path(__file__).with_name("export_characters.py")), "exec"))
audit = ROOT / "fidelity-audit/full-run"
nodes = {}
for o in f.objects.values():
    if o.type.name not in ["Transform", "RectTransform"]:
        continue
    t = o.read_typetree()
    nodes[o.path_id] = t
worldcache = {}


def world(tid):
    """递归还原角色节点的原始世界变换并缓存，保留完整父级缩放和旋转。"""
    if not tid:
        return np.eye(4)
    if tid not in worldcache:
        t = nodes[tid]
        worldcache[tid] = world(t["m_Father"]["m_PathID"]) @ mat(
            vec(t["m_LocalPosition"]), vec(t["m_LocalRotation"]), vec(t["m_LocalScale"])
        )
    return worldcache[tid]


def goTransform(goid):
    """从原始 GameObject 组件列表取得其 Transform 或 RectTransform 引用。"""
    go = f.objects[goid].read_typetree()
    return next(
        c["component"]["m_PathID"]
        for c in go["m_Component"]
        if f.objects[c["component"]["m_PathID"]].type.name in ["Transform", "RectTransform"]
    )


def componentTransform(pid):
    """将组件引用解析为所属节点变换，仅接受当前资源文件内的组件引用。"""
    o = f.objects[pid]
    if o.type.name in ["Transform", "RectTransform"]:
        return pid
    fi, goid = struct.unpack_from("<iq", o.get_raw_data(), 0)
    assert fi == 0
    return goTransform(goid)


def animatorRoot(aid):
    """通过 Animator 的所属 GameObject 找到角色根变换，作为挂点相对坐标基准。"""
    return goTransform(f.objects[aid].read_typetree()["m_GameObject"]["m_PathID"])


B = np.diag([1, 1, -1, 1])


def slot(tid, root):
    """导出相对于指定角色根的挂点矩阵和位置，并通过 Z 轴反射转换坐标系。"""
    m = B @ np.linalg.inv(world(root)) @ world(tid) @ B
    return {
        "sourceTransformId": tid,
        "position": np.round(m[:3, 3], 6).tolist(),
        "matrix": np.round(m, 7).flatten().tolist(),
    }


variants = []
base = None
validation = []
for mid in [24, 29, 28, 20, 27, 16, 33, 19, 23]:
    mo = shared.objects[mid]
    h = MeshHandler(mo.read())
    h.process()
    uv = np.array(h.m_UV0)
    assert np.all(uv == uv[0])
    geometry = (h.m_Vertices, h.m_BoneIndices, h.m_BoneWeights, h.get_triangles())
    if base is None:
        base = geometry
    else:
        assert (
            all(np.array_equal(a, b) for a, b in zip(geometry[:3], base[:3]))
            and geometry[3] == base[3]
        )
    variants.append({"sourceMeshId": mid, "name": mo.read().m_Name, "uv": uv[0].tolist()})
    validation.append(
        {
            "sourceMeshId": mid,
            "vertices": len(h.m_Vertices),
            "samePositionsWeightsJointsIndicesAsCustomer01": True,
            "singleUV": True,
        }
    )
anchors = {}
player = json.load(open(ROOT / "fidelity-audit/camera-state/player-serialized-decoded.json"))
anchors["player"] = slot(player["carryingSlotTransform"]["m_PathID"], animatorRoot(19542))
workers = json.load(open(ROOT / "fidelity-audit/camera-state/worker-serialized-decoded.json"))
for role, aid in [("worker1", 19384), ("worker3", 19441), ("worker4", 19378)]:
    w = next(
        (
            w["data"]
            for w in workers
            if w["data"].get("animator", {}).get("m_PathID") == aid
            and "carryingSlotTransform" in w["data"]
        ),
        None,
    )
    if w:
        anchors[role] = slot(w["carryingSlotTransform"]["m_PathID"], animatorRoot(aid))
cs = json.load(open(ROOT / "fidelity-audit/camera-state/customer-serialized-decoded.json"))
customer = next(x["data"] for x in cs if x["name"] == "_CustomerAgent_1")
mc = json.load(open(audit / "mat-customer-serialized.json"))
root = json.load(open(OUT / "character-accessories.json"))["customerAttachmentSource"][
    "customerRootTransformId"
]
anchors["customer"] = {
    "hand": [slot(componentTransform(r["m_PathID"]), root) for r in mc["slotCustomerHandList"]],
    "trolley": [slot(componentTransform(r["m_PathID"]), root) for r in mc["slotTrolleyList"]],
    "box": slot(customer["boxTransformSlot"]["m_PathID"], root),
}
g = e.load_file(str(D / "sharedassets1.assets.split0"))
objectHeight = struct.unpack_from("<f", g.objects[18144].get_raw_data(), 40)[0]
mo = g.objects[697]
h = MeshHandler(mo.read())
h.process()
v = np.array(h.m_Vertices)
n = np.array(h.m_Normals)
uv = np.array(h.m_UV0)
v[:, 2] *= -1
n[:, 2] *= -1
uv[:, 1] = 1 - uv[:, 1]
smoke = {
    "source": "sharedassets1.assets:697, SmokePuff particle9380 renderer9443",
    "positions": v.flatten().tolist(),
    "normals": n.flatten().tolist(),
    "uvs": uv.flatten().tolist(),
    "indices": [i for sub in h.get_triangles() for tri in sub for i in tri[::-1]],
}
(ROOT / "cocos-first/assets/resources/mm/characters/smoke-puff.json").write_text(
    json.dumps(smoke, separators=(",", ":"))
)
ordinaryHatSpecs = [
    (26743, None),
    (24228, "hat_beanie"),
    (24236, "hat_winter"),
    (24387, "hat_cap"),
    (24410, "hat_fedora"),
    (25012, "hat_headphones"),
    (25011, "hat_ribbon"),
    (25009, "hat_straw"),
]
ordinaryCustomerHats = [{"sourceHatControllerId": pid, "key": key} for pid, key in ordinaryHatSpecs]
payload = {
    "ordinaryCustomerHats": ordinaryCustomerHats,
    "hatPoolSource": "HatManager level1:24416 customerHatsList first8 ordinary variants; event hats excluded",
    "stackHeight": objectHeight,
    "stackHeightSource": (
        "sharedassets1.assets:18144 MyObjectController.objectHeight; SetType leaves this unchanged"
    ),
    "customerStackHeight": 1.5,
    "customerStackHeightSource": "MatCustomer.ReceiveInput native RVA0x20260c0, 1.5 * _slotHeight",
    "sourceVersion": "My Mini Mart 1.89.5",
    "coordinateSystem": "normalized character root; Unity Z reflected; original mesh UV (flip V for Cocos)",
    "customerVariants": variants,
    "anchors": anchors,
}
(OUT / "character-presentation.json").write_text(json.dumps(payload, indent=2))
(ROOT / "cocos-first/assets/resources/mm/characters/presentation.json").write_text(
    json.dumps(payload, separators=(",", ":"))
)
(audit / "character-presentation-validation.json").write_text(json.dumps(validation, indent=2))
print(json.dumps(payload, indent=2))
