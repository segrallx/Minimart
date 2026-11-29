from pathlib import Path
import json, math
import numpy as np
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler

helper = Path(__file__).with_name("export_characters.py").read_text().split("clips=[decode_clip")[0]
exec(compile(helper, str(Path(__file__).with_name("export_characters.py")), "exec"))
g = e.load_file(str(D / "sharedassets1.assets.split0"))
node = {}
g2t = {}
for o in f.objects.values():
    if o.type.name in ["Transform", "RectTransform"]:
        t = o.read_typetree()
        go = f.objects[t["m_GameObject"]["m_PathID"]].read_typetree()
        node[o.path_id] = {
            "name": go["m_Name"],
            "parent": t["m_Father"]["m_PathID"],
            "pos": vec(t["m_LocalPosition"]),
            "rot": vec(t["m_LocalRotation"]),
            "scale": vec(t["m_LocalScale"]),
            "go": go,
        }
        g2t[t["m_GameObject"]["m_PathID"]] = o.path_id


def path(tid):
    """沿原场景父子链还原完整节点路径，供饰品实例与原始角色定位。"""
    return (path(node[tid]["parent"]) + "/" if node[tid]["parent"] else "") + node[tid]["name"]


worldcache = {}


def world(tid):
    """递归合成并缓存原始世界变换，空父节点使用单位矩阵。"""
    if not tid:
        return np.eye(4)
    if tid not in worldcache:
        n = node[tid]
        worldcache[tid] = world(n["parent"]) @ mat(n["pos"], n["rot"], n["scale"])
    return worldcache[tid]


# 原顾客模型在 StickmanParent 下旋转了 180 度；饰品需转入 customer-play.json 的相同根坐标。
customerRoot = next(
    i for i in node if path(i) == "CUSTOMERS/_CustomerAgent_1/StickmanParent/stickman_Customer01"
)
cartRoot = next(i for i in node if path(i) == "CUSTOMERS/_CustomerAgent_1/trolley")
cartRelative = np.linalg.inv(world(customerRoot)) @ world(cartRoot)
rig = json.load(open(OUT / "customer-rig.json"))
play = json.load(open(OUT / "customer-play.json"))
hatslot = next(i for i, n in enumerate(rig["nodes"]) if n["name"] == "HatSlotTransform")
slotMatrices = {}
for cname, pc in play["clips"].items():
    rc = next(c for c in rig["clips"] if c["name"] == cname)
    slotMatrices[cname] = []
    for tm in pc["times"]:
        fi = min(len(rc["times"]) - 1, round(tm * rc["fps"]))
        states = [{k: n[k] for k in ["pos", "rot", "scale"]} for n in rig["nodes"]]
        for tr in rc["tracks"]:
            states[tr["node"]][tr["property"]] = tr["values"][fi]
        wm = []
        for i, n in enumerate(rig["nodes"]):
            s = states[i]
            m = mat(s["pos"], s["rot"], s["scale"])
            wm.append(wm[n["parent"]] @ m if n["parent"] >= 0 else m)
        slotMatrices[cname].append(wm[hatslot])
materials = {}
textures = {}


def material(o):
    """按资源文件和 PathID 去重导出饰品材质，保留原调色板、颜色及 UV 变换。"""
    key = o.assets_file.name.split("/")[-1] + ":" + str(o.path_id)
    if key in materials:
        return key
    d = o.read_typetree()
    p = d["m_SavedProperties"]
    co = dict(p["m_Colors"])
    te = dict(p["m_TexEnvs"])
    base = te.get("_BaseMap") or te.get("_MainTex")
    to = readref(base["m_Texture"], o.assets_file) if base else None
    texkey = None
    if to:
        texkey = to.assets_file.name.split("/")[-1] + ":" + str(to.path_id)
        if texkey not in textures:
            td = to.read()
            fn = "accessory-palette-" + str(len(textures)) + ".png"
            td.image.save(OUT / fn)
            textures[texkey] = {
                "name": td.m_Name,
                "file": fn,
                "width": td.m_Width,
                "height": td.m_Height,
            }
    color = co.get("_BaseColor", co.get("_Color", dict(r=1, g=1, b=1, a=1)))
    materials[key] = {
        "name": d["m_Name"],
        "baseColor": [color[k] for k in "rgba"],
        "texture": texkey,
        "uvScale": vec(base["m_Scale"]) if base else [1, 1],
        "uvOffset": vec(base["m_Offset"]) if base else [0, 0],
        "originalColors": co,
    }
    return key


# 通过原渲染器取得准确材质引用，同时保留场景实例证据。
meshRenderers = {}
instances = {}
for af in [shared, g, f]:
    for o in af.objects.values():
        if o.type.name != "GameObject":
            continue
        go = o.read_typetree()
        co = [readref(c["component"], af) for c in go["m_Component"]]
        mf = next((x for x in co if x and x.type.name == "MeshFilter"), None)
        mr = next((x for x in co if x and x.type.name == "MeshRenderer"), None)
        if not (mf and mr):
            continue
        mo = readref(mf.read_typetree()["m_Mesh"], af)
        if not mo:
            continue
        key = (mo.assets_file.name.split("/")[-1], mo.path_id)
        meshRenderers.setdefault(key, mr)
        if af == f:
            ti = g2t.get(o.path_id)
            instances.setdefault(key, []).append(
                {
                    "sourceTransformId": ti,
                    "sourceRendererId": mr.path_id,
                    "path": path(ti) if ti else go["m_Name"],
                    "worldMatrixUnityRowMajor": world(ti).flatten().tolist() if ti else None,
                }
            )
assets = {}
specs = [
    ("hat_straw", shared, 14, "hat"),
    ("hat_beanie", shared, 15, "hat"),
    ("hat_fedora", shared, 21, "hat"),
    ("hat_ribbon", shared, 22, "hat"),
    ("hat_headphones", shared, 30, "hat"),
    ("hat_winter", shared, 31, "hat"),
    ("hat_cap", shared, 32, "hat"),
    ("trolley", shared, 25, "cart"),
    ("cash", g, 903, "cash"),
    ("packaging_basket", g, 910, "packaging"),
    ("event_basket", g, 984, "event"),
]
B = np.diag([1, 1, -1, 1])
for key, af, mid, kind in specs:
    mo = af.objects[mid]
    md = mo.read()
    h = MeshHandler(md)
    h.process()
    verts = np.array(h.m_Vertices)
    normals = np.array(h.m_Normals)[:, :3]
    uv = np.array(h.m_UV0)
    uv[:, 1] = 1 - uv[:, 1]
    lookup = (af.name.split("/")[-1], mid)
    mr = meshRenderers.get(lookup)
    if mr is None:
        raise RuntimeError("Original renderer missing for " + md.m_Name)
    matkeys = [material(readref(ref, mr.assets_file)) for ref in mr.read_typetree()["m_Materials"]]
    transform = np.eye(4)
    if kind == "hat":
        transform = slotMatrices["Idle_Happy"][0]
    elif kind == "cart":
        transform = cartRelative
    vv = (transform @ np.c_[verts, np.ones(len(verts))].T).T[:, :3]
    nn = (transform[:3, :3] @ normals.T).T
    vv[:, 2] *= -1
    nn[:, 2] *= -1
    nn /= np.maximum(np.linalg.norm(nn, axis=1, keepdims=True), 1e-9)
    subs = [np.array(t)[:, ::-1].flatten().tolist() for t in h.get_triangles()]
    item = {
        "sourceName": md.m_Name,
        "sourceFile": af.name.split("/")[-1],
        "sourceMeshId": mid,
        "sourceRendererId": mr.path_id,
        "sourceInstances": instances.get(lookup, []),
        "kind": kind,
        "positions": np.round(vv, 5).flatten().tolist(),
        "normals": np.round(nn, 5).flatten().tolist(),
        "uvs": uv.flatten().tolist(),
        "indices": [i for sub in subs for i in sub],
        "submeshes": [
            {"indices": s, "material": matkeys[min(i, len(matkeys) - 1)]}
            for i, s in enumerate(subs)
        ],
        "material": matkeys[0],
        "bounds": [vv.min(0).tolist(), vv.max(0).tolist()],
        "vertices": len(verts),
        "triangles": sum(len(s) // 3 for s in subs),
        "clips": {},
    }
    local = verts.copy()
    local[:, 2] *= -1
    item["originalLocalPositions"] = np.round(local, 5).flatten().tolist()
    if kind == "hat":
        item["attachment"] = (
            "Positions already aligned to normalized customer-play root; do n"
            "ot add head height. clips use identical times to customer-play; "
            "replaces static positions when animated."
        )
        for cname, mats in slotMatrices.items():
            frames = []
            for matrix in mats:
                v = (matrix @ np.c_[verts, np.ones(len(verts))].T).T[:, :3]
                v[:, 2] *= -1
                frames.append(np.round(v, 3).flatten().tolist())
            item["clips"][cname] = {
                "duration": play["clips"][cname]["duration"],
                "fps": 20,
                "times": play["clips"][cname]["times"],
                "frames": frames,
            }
    elif kind == "cart":
        item["attachment"] = (
            "Positions already translated/rotated from original CustomerAgent"
            " trolley to normalized customer-play root. Do not add extra trol"
            "ley offset."
        )
        item["relativeMatrixToCustomerRootColumnMajor"] = (B @ transform @ B).T.flatten().tolist()
    elif kind == "event":
        item["attachment"] = (
            "Original MatRV_TurkeyCart/Basket_Large event basket; optional re"
            "ference only, not an ordinary first-store customer basket."
        )
    elif kind == "packaging":
        item["attachment"] = (
            "Original packagingBasket container; not evidenced as ordinary first-store customer hand basket."
        )
    else:
        item["attachment"] = (
            "Original cash local geometry at identity origin; rectangular gre"
            "en banknote stack, not coin. SourceInputCoin placement is eviden"
            "ce only; choose payment stack position in gameplay."
        )
    assert np.isfinite(vv).all()
    assert all(max(s) < len(verts) for s in subs)
    assets[key] = item
    print(key, item["sourceName"], len(verts), item["bounds"], flush=True)
# 从原始图集解码 UI Sprite，保留其透明通道。
shared.objects[72].read().image.save(OUT / "ui-cashIcon.png")
payload = {
    "sourceVersion": "My Mini Mart 1.89.5",
    "coordinateBasis": (
        "right-handed Y-up, Unity Z reflected, triangle winding reflected"
        ", UV=(u,1-v). Hats/cart positions are in normalized customer-pla"
        "y root basis; cash/baskets stay original local geometry."
    ),
    "assets": assets,
    "textures": textures,
    "materials": materials,
    "uiSprites": {
        "cash": {
            "file": "ui-cashIcon.png",
            "sourceFile": "sharedassets0.assets",
            "sourcePathId": 72,
            "sourceName": "cashIcon",
        }
    },
    "customerAttachmentSource": {
        "customerRootTransformId": customerRoot,
        "customerRootSourcePath": path(customerRoot),
        "headSlotPath": (
            "Rig_Stickman/mixamorig:Hips/mixamorig:Spine/mixamorig:Spine1/mix"
            "amorig:Spine2/mixamorig:Neck/mixamorig:Head/HatSlotTransform"
        ),
        "trolleySourcePath": path(cartRoot),
    },
}
(OUT / "character-accessories.json").write_text(
    json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
)
print("OUTPUT", len(json.dumps(payload, separators=(",", ":"))))
