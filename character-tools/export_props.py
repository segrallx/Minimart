from pathlib import Path
import json, struct, zlib, math, bisect
import numpy as np
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler

# 复用角色导出器中的解码定义，仅读取定义区域。
helper = Path(__file__).with_name("export_characters.py").read_text().split("clips=[decode_clip")[0]
exec(compile(helper, str(Path(__file__).with_name("export_characters.py")), "exec"))
g = e.load_file(str(D / "sharedassets1.assets.split0"))
clipnames = [
    "chicken_Eat",
    "chicken_TurnHead",
    "Cow_Eat",
    "Cow_LookLeftRight",
    "Plant_Idle",
    "Plant_Work",
    "Machine_Work",
    "Machine_Idle",
    "WheatMill_Idle",
    "WheatMill_Work",
    "Machine_Shake",
]
clips = {}
for o in g.objects.values():
    if o.type.name == "AnimationClip":
        td = o.read_typetree()
        if td["m_Name"] in clipnames:
            clips[td["m_Name"]] = decode_clip(td)
# 收集原场景全部节点，以保留完整的父子世界变换。
allnodes = {}
go_to_transform = {}
for o in f.objects.values():
    if o.type.name in ["Transform", "RectTransform"]:
        t = o.read_typetree()
        go = f.objects[t["m_GameObject"]["m_PathID"]].read_typetree()
        allnodes[o.path_id] = {
            "name": go["m_Name"],
            "parent": t["m_Father"]["m_PathID"],
            "pos": vec(t["m_LocalPosition"]),
            "rot": vec(t["m_LocalRotation"]),
            "scale": vec(t["m_LocalScale"]),
            "active": go["m_IsActive"],
            "children": [c["m_PathID"] for c in t["m_Children"]],
            "go": go,
        }
        go_to_transform[t["m_GameObject"]["m_PathID"]] = o.path_id
worldcache = {}


def world(tid):
    """递归合成并缓存道具节点世界变换，保留场景全部父级变换。"""
    if not tid:
        return np.eye(4)
    if tid not in worldcache:
        n = allnodes[tid]
        worldcache[tid] = world(n["parent"]) @ mat(n["pos"], n["rot"], n["scale"])
    return worldcache[tid]


def fullpath(tid):
    """沿原场景父子链拼接完整路径，用作导出网格的可追溯来源。"""
    n = allnodes[tid]
    return (fullpath(n["parent"]) + "/" if n["parent"] else "") + n["name"]


materials = {}
textures = {}


def material(o):
    """去重导出动态道具材质和原纹理，保留颜色、浮点值以及 UV 变换。"""
    key = o.assets_file.name.split("/")[-1] + ":" + str(o.path_id)
    if key in materials:
        return key
    td = o.read_typetree()
    props = td["m_SavedProperties"]
    m = {
        "name": td["m_Name"],
        "colors": dict(props["m_Colors"]),
        "floats": dict(props["m_Floats"]),
        "textures": {},
    }
    for k, v in props["m_TexEnvs"]:
        tex = readref(v["m_Texture"], o.assets_file)
        if tex:
            tk = tex.assets_file.name.split("/")[-1] + ":" + str(tex.path_id)
            if tk not in textures:
                im = tex.read()
                filename = "prop-texture-" + str(len(textures)) + ".png"
                im.image.save(OUT / filename)
                textures[tk] = {"file": filename, "name": im.m_Name}
            m["textures"][k] = {
                "file": textures[tk]["file"],
                "scale": vec(v["m_Scale"]),
                "offset": vec(v["m_Offset"]),
            }
    materials[key] = m
    return key


items = []
evidence = []
for o in f.objects.values():
    if o.type.name != "Animator":
        continue
    ad = o.read_typetree()
    tid = go_to_transform[ad["m_GameObject"]["m_PathID"]]
    name = allnodes[tid]["name"]
    names = []
    if name in ["Animal_Chicken", "Animal_Chicken2"]:
        names = ["chicken_Eat", "chicken_TurnHead"]
    elif name == "Animal_Cow":
        names = ["Cow_Eat", "Cow_LookLeftRight"]
    elif name == "Machine_Blender":
        names = ["Machine_Idle", "Machine_Work", "Machine_Shake"]
    elif name == "Machine_WheatMill":
        names = ["WheatMill_Idle", "WheatMill_Work"]
    elif name == "Machine_Oven_Tabletop":
        names = ["Machine_Idle", "Machine_Work"]
    elif name.startswith("Plant_Tomato") or name.startswith("Plant_Wheat"):
        names = ["Plant_Idle", "Plant_Work"]
    if not names:
        continue
    ids = []
    paths = {}
    parents = {}

    def visit(i, p):
        """收集可动画道具子树并建立路径哈希映射，排除升级区和装饰节点。"""
        n = allnodes[i]
        if any(x in n["name"] for x in ["UpgradeZone", "Decors"]):
            return
        ids.append(i)
        parts = p.split("/")
        for start in range(len(parts)):
            paths[zlib.crc32("/".join(parts[start:]).encode())] = i
        for c in n["children"]:
            visit(c, (p + "/" + allnodes[c]["name"]).strip("/"))

    visit(tid, "")
    renderers = []
    for ni in ids:
        n = allnodes[ni]
        for co in n["go"]["m_Component"]:
            obj = f.objects[co["component"]["m_PathID"]]
            if obj.type.name != "SkinnedMeshRenderer":
                continue
            rd = obj.read_typetree()
            if not rd["m_Enabled"] or not any(b["m_PathID"] for b in rd["m_Bones"]):
                continue
            mo = readref(rd["m_Mesh"], obj.assets_file)
            md = mo.read()
            h = MeshHandler(md)
            h.process()
            w = np.array(h.m_BoneWeights)
            j = np.array(h.m_BoneIndices, dtype=int)
            if w.ndim == 2 and w.size:
                w[:, 3] = np.where(w[:, 3] < 0, 1 - w[:, :3].sum(1), w[:, 3])
            else:
                w = np.zeros((len(h.m_Vertices), 4))
                w[:, 0] = 1
                j = np.zeros_like(w, dtype=int)
            bp = np.array(
                [
                    [[getattr(m, "e%d%d" % (i, j)) for j in range(4)] for i in range(4)]
                    for m in md.m_BindPose
                ]
            )
            materialskeys = [material(readref(r, obj.assets_file)) for r in rd["m_Materials"]]
            renderers.append(
                {
                    "sourceRendererId": obj.path_id,
                    "sourceTransformId": ni,
                    "sourcePath": fullpath(ni),
                    "name": md.m_Name,
                    "uv": np.array(h.m_UV0).flatten().tolist(),
                    "submeshes": [
                        np.array(v)[:, ::-1].flatten().tolist() for v in h.get_triangles()
                    ],
                    "defaultVisible": not (
                        name.startswith("Animal_Chicken") and md.m_Name == "chicken1"
                    ),
                    "materials": materialskeys,
                    "verts": np.c_[np.array(h.m_Vertices), np.ones(len(h.m_Vertices))],
                    "norms": np.array(h.m_Normals),
                    "weights": w,
                    "joints": j,
                    "bindposes": bp,
                    "bones": [b["m_PathID"] for b in rd["m_Bones"]],
                }
            )
    if not renderers:
        continue
    item = {
        "name": name,
        "sourceAnimatorId": o.path_id,
        "sourceTransformId": tid,
        "sourcePath": fullpath(tid),
        "topology": [],
        "clips": {},
    }
    for r in renderers:
        item["topology"].append(
            {
                k: v
                for k, v in r.items()
                if k not in ["verts", "norms", "weights", "joints", "bindposes", "bones"]
            }
        )
    itemev = {
        "name": name,
        "animatorId": o.path_id,
        "renderers": [r["sourceRendererId"] for r in renderers],
        "clips": [],
    }
    for cn in names:
        c = clips[cn]
        tracks = [(paths[tr["hash"]], tr) for tr in c["tracks"] if tr["hash"] in paths]
        unknown = [tr["hash"] for tr in c["tracks"] if tr["hash"] not in paths]
        indices = sorted(
            set(
                min(len(c["times"]) - 1, round(i * 1.5)) for i in range(int(c["duration"] * 20) + 1)
            )
        )
        if indices[-1] != len(c["times"]) - 1:
            indices.append(len(c["times"]) - 1)
        frames = []
        for fi in indices:
            states = {i: {k: allnodes[i][k] for k in ["pos", "rot", "scale"]} for i in ids}
            for ni, tr in tracks:
                states[ni][tr["property"]] = tr["values"][fi]
            wm = {}
            for ni in ids:
                n = allnodes[ni]
                s = states[ni]
                pm = wm[n["parent"]] if n["parent"] in wm else world(n["parent"])
                wm[ni] = pm @ mat(s["pos"], s["rot"], s["scale"])
            meshes = []
            for ri, r in enumerate(renderers):
                bm = np.stack(
                    [
                        (wm[b] if b in wm else world(b)) @ p
                        for b, p in zip(r["bones"], r["bindposes"])
                    ]
                )
                skin = (bm[r["joints"]] * r["weights"][:, :, None, None]).sum(1)
                v = np.einsum("nij,nj->ni", skin, r["verts"])[:, :3]
                v[:, 2] *= -1
                n = np.einsum("nij,nj->ni", skin[:, :3, :3], r["norms"])
                n[:, 2] *= -1
                n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
                if "normals" not in item["topology"][ri]:
                    item["topology"][ri]["normals"] = np.round(n, 5).flatten().tolist()
                meshes.append(np.round(v, 3).flatten().tolist())
            frames.append(meshes)
        item["clips"][cn] = {
            "duration": c["duration"],
            "fps": 20,
            "times": [round(c["times"][i], 5) for i in indices],
            "frames": frames,
        }
        itemev["clips"].append(
            {
                "name": cn,
                "matchedTracks": len(tracks),
                "totalTracks": len(c["tracks"]),
                "unresolvedHashes": unknown,
            }
        )
    items.append(item)
    evidence.append(itemev)
    print(name, len(renderers), itemev["clips"], flush=True)
out = {
    "coordinateSystem": (
        "right-handed Y-up, Unity Z reflected; vertices already in scene "
        "WORLD coordinates; attach to identity root"
    ),
    "items": items,
    "materials": materials,
}
(OUT / "props-play.json").write_text(json.dumps(out, separators=(",", ":")))
(OUT / "props-extraction-check.json").write_text(json.dumps(evidence, indent=2))
print("OUTPUT MB", (OUT / "props-play.json").stat().st_size / 1e6)
