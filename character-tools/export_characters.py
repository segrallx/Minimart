from pathlib import Path
import json, struct, zlib, math, bisect
import numpy as np
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "character-export"
OUT.mkdir(exist_ok=True)
D = Path(
    "/Users/yikangzhuo/Documents/ChatGPT/rok/outputs/拆包项目归档/MyMiniMart/工作资料/全部关卡Unity数据"
)
e = UnityPy.Environment()
e.path = str(D)
f = e.load_file(str(D / "level1"))
shared = e.load_file(str(D / "sharedassets0.assets"))
cache = {f.name.split("/")[-1]: f, shared.name.split("/")[-1]: shared}


def readref(r, af):
    """解析 Unity 对象引用，按需加载并缓存外部资源文件，空引用返回 None。"""
    if not r["m_PathID"]:
        return None
    if not r["m_FileID"]:
        return af.objects[r["m_PathID"]]
    name = af.externals[r["m_FileID"] - 1].path.split("/")[-1]
    if name not in cache:
        p = D / name
        if not p.exists():
            p = D / (name + ".split0")
        cache[name] = e.load_file(str(p))
    return cache[name].objects[r["m_PathID"]]


def vec(v):
    """按类型树字段顺序提取向量或四元数分量，供原始变换计算使用。"""
    return list(v.values())


def mat(p, q, s):
    """用归一化四元数、缩放和平移构造局部矩阵，保留 Unity 原坐标方向。"""
    x, y, z, w = q
    n = x * x + y * y + z * z + w * w
    if n:
        x, y, z, w = np.array(q) / math.sqrt(n)
    r = np.array(
        [
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
        ]
    )
    m = np.eye(4)
    m[:3, :3] = r @ np.diag(s)
    m[:3, 3] = p
    return m


def decode_clip(d):
    """解码 Unity 流式、密集和常量动画曲线，按原时长采样并按绑定拆分变换轨道。"""
    c = d["m_MuscleClip"]["m_Clip"]["data"]
    st = c["m_StreamedClip"]
    buf = struct.pack("<%sI" % len(st["data"]), *st["data"])
    curves = [[] for _ in range(st["curveCount"])]
    pos = 0
    while pos < len(buf):
        t, n = struct.unpack_from("<fI", buf, pos)
        pos += 8
        for _ in range(n):
            idx, *co = struct.unpack_from("<I4f", buf, pos)
            pos += 20
            if t >= 0 and math.isfinite(t):
                curves[idx].append((t, co))
    const = c["m_ConstantClip"]["data"]
    dense = c["m_DenseClip"]
    sc = len(curves)
    dc = dense["m_CurveCount"]

    def sample(t):
        """在指定时间求值流式三次曲线并读取密集帧，随后附加常量通道以保持绑定顺序。"""
        v = []
        for curve in curves:
            j = bisect.bisect_right([a[0] for a in curve], t) - 1
            j = max(0, j)
            kt, co = curve[j]
            dt = t - kt
            v.append(((co[0] * dt + co[1]) * dt + co[2]) * dt + co[3])
        if dc:
            frame = min(
                dense["m_FrameCount"] - 1,
                max(0, int((t - dense["m_BeginTime"]) * dense["m_SampleRate"])),
            )
            v += dense["m_SampleArray"][frame * dc : (frame + 1) * dc]
        return v + const

    duration = d["m_MuscleClip"]["m_StopTime"]
    fps = 30
    times = np.linspace(0, duration, int(round(duration * fps)) + 1).tolist()
    bindings = d["m_ClipBindingConstant"]["genericBindings"]
    tracks = []
    offset = 0
    samples = [sample(t) for t in times]
    for b in bindings:
        size = {1: 3, 2: 4, 3: 3, 4: 3}.get(b["attribute"], 1) if b["typeID"] == 4 else 1
        if b["typeID"] == 4:
            tracks.append(
                {
                    "hash": b["path"],
                    "property": {1: "pos", 2: "rot", 3: "scale", 4: "euler"}.get(
                        b["attribute"], "unknown"
                    ),
                    "values": [v[offset : offset + size] for v in samples],
                }
            )
        offset += size
    assert offset == sc + dc + len(const), (offset, sc, dc, len(const))
    return {"name": d["m_Name"], "duration": duration, "fps": fps, "times": times, "tracks": tracks}


clips = [
    decode_clip(o.read_typetree())
    for o in shared.objects.values()
    if o.type.name == "AnimationClip"
]
(OUT / "original-animation-tracks.json").write_text(json.dumps(clips, separators=(",", ":")))

textures = {}
materials = {}


def material(o):
    """去重导出原角色材质与纹理，保留原颜色、浮点属性以及纹理缩放和偏移。"""
    key = o.assets_file.name.split("/")[-1] + ":" + str(o.path_id)
    if key in materials:
        return key
    d = o.read_typetree()
    props = d["m_SavedProperties"]
    item = {
        "name": d["m_Name"],
        "colors": dict(props["m_Colors"]),
        "floats": dict(props["m_Floats"]),
        "textures": {},
    }
    for k, v in props["m_TexEnvs"]:
        tex = readref(v["m_Texture"], o.assets_file)
        if tex:
            tk = tex.assets_file.name.split("/")[-1] + ":" + str(tex.path_id)
            if tk not in textures:
                td = tex.read()
                filename = "texture-" + str(len(textures)) + ".png"
                td.image.save(OUT / filename)
                textures[tk] = {"name": td.m_Name, "file": filename}
            item["textures"][k] = {
                "file": textures[tk]["file"],
                "scale": vec(v["m_Scale"]),
                "offset": vec(v["m_Offset"]),
            }
    materials[key] = item
    return key


summary = []
for role, aid in [
    ("player", 19542),
    ("customer", 19375),
    ("worker1", 19384),
    ("worker2", 19434),
    ("worker3", 19441),
    ("worker4", 19378),
]:
    a = f.objects[aid].read_typetree()
    go = f.objects[a["m_GameObject"]["m_PathID"]].read_typetree()
    rootid = next(
        c["component"]["m_PathID"]
        for c in go["m_Component"]
        if f.objects[c["component"]["m_PathID"]].type.name == "Transform"
    )
    nodes = []
    idmap = {}
    renderer_sources = []

    def add(tid, parent, path, active=True):
        """递归收集角色骨架和有效蒙皮渲染器，归一化根变换并向子节点传递激活状态。"""
        t = f.objects[tid].read_typetree()
        g = f.objects[t["m_GameObject"]["m_PathID"]].read_typetree()
        idx = len(nodes)
        idmap[tid] = idx
        active = active and bool(g["m_IsActive"])
        npth = (path + "/" + g["m_Name"]).strip("/") if parent >= 0 else ""
        node = {
            "name": g["m_Name"],
            "parent": parent,
            "path": npth,
            "pos": vec(t["m_LocalPosition"]),
            "rot": vec(t["m_LocalRotation"]),
            "scale": vec(t["m_LocalScale"]),
            "active": active,
        }
        nodes.append(node)
        if parent < 0:
            node.update(pos=[0, 0, 0], rot=[0, 0, 0, 1], scale=[1, 1, 1])
        for c in g["m_Component"]:
            obj = f.objects[c["component"]["m_PathID"]]
            if obj.type.name == "SkinnedMeshRenderer":
                rd = obj.read_typetree()
                if not any(b["m_PathID"] for b in rd["m_Bones"]):
                    continue
                if active and rd["m_Enabled"]:
                    renderer_sources.append((idx, rd, obj.assets_file))
        for ch in t["m_Children"]:
            add(ch["m_PathID"], idx, npth, active)

    add(rootid, -1, "")
    renderers = []
    for idx, rd, af in renderer_sources:
        mo = readref(rd["m_Mesh"], af)
        if mo is None:
            continue
        md = mo.read()
        h = MeshHandler(md)
        h.process()
        bind = np.array(
            [
                [[getattr(m, "e%d%d" % (i, j)) for j in range(4)] for i in range(4)]
                for m in md.m_BindPose
            ]
        )
        joints = np.array(h.m_BoneIndices)
        weights = np.array(h.m_BoneWeights)
        # UnityPy 的压缩蒙皮解码器以整数单位计算隐式第四权重，此处修正为归一化权重。
        if weights.size:
            weights[:, 3] = np.where(
                weights[:, 3] < 0, 1 - weights[:, :3].sum(axis=1), weights[:, 3]
            )
        if weights.size == 0:
            weights = np.zeros((len(h.m_Vertices), 4))
            weights[:, 0] = 1
            joints = np.zeros_like(weights, dtype=int)
        r = {
            "name": md.m_Name,
            "node": idx,
            "positions": h.m_Vertices,
            "normals": h.m_Normals,
            "uv": h.m_UV0,
            "submeshes": h.get_triangles(),
            "joints": joints.tolist(),
            "weights": weights.tolist(),
            "bindposes": bind.tolist(),
            "bones": [idmap.get(x["m_PathID"], 0) for x in rd["m_Bones"]],
            "materials": [material(readref(x, af)) for x in rd["m_Materials"]],
        }
        renderers.append(r)
    paths = {zlib.crc32(n["path"].encode()): i for i, n in enumerate(nodes)}
    # 各角色骨骼后缀一致但 Rig 根名不同，按玩家路径匹配原动画轨道。
    if role == "player":
        player_paths = {zlib.crc32(n["path"].encode()): n["path"].split("/")[-1] for n in nodes}
    roleclips = []
    baked = {}
    unknown = set()
    for clip in clips:
        tracks = []
        for track in clip["tracks"]:
            ni = paths.get(track["hash"])
            if ni is None:
                tail = player_paths.get(track["hash"])
                ni = next((i for i, n in enumerate(nodes) if n["name"] == tail), None)
            if ni is None:
                unknown.add(track["hash"])
                continue
            tracks.append({"node": ni, "property": track["property"], "values": track["values"]})
        roleclips.append({**{k: v for k, v in clip.items() if k != "tracks"}, "tracks": tracks})
        frames = []
        for fi, t in enumerate(clip["times"]):
            state = [{k: list(n[k]) for k in ["pos", "rot", "scale"]} for n in nodes]
            for track in tracks:
                state[track["node"]][track["property"]] = track["values"][fi]
            worlds = []
            for ni, n in enumerate(nodes):
                st = state[ni]
                m = mat(st["pos"], st["rot"], st["scale"])
                worlds.append(worlds[n["parent"]] @ m if n["parent"] >= 0 else m)
            outs = []
            for r in renderers:
                bm = np.stack(
                    [worlds[b] @ np.array(bp) for b, bp in zip(r["bones"], r["bindposes"])]
                )
                verts = np.c_[np.array(r["positions"]), np.ones(len(r["positions"]))]
                norms = np.array(r["normals"])
                j = np.array(r["joints"], dtype=int)
                w = np.array(r["weights"])
                skin = (bm[j] * w[:, :, None, None]).sum(axis=1)
                v = np.einsum("nij,nj->ni", skin, verts)[:, :3]
                n = np.einsum("nij,nj->ni", skin[:, :3, :3], norms)
                n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
                v[:, 2] *= -1
                n[:, 2] *= -1
                outs.append(
                    {
                        "positions": np.round(v, 5).flatten().tolist(),
                        "normals": np.round(n, 5).flatten().tolist(),
                    }
                )
            frames.append(outs)
        baked[clip["name"]] = {"duration": clip["duration"], "fps": clip["fps"], "frames": frames}
    data = {
        "role": role,
        "sourceAnimator": aid,
        "coordinateSystem": "Unity left-handed Y-up (raw); baked right-handed Y-up Z-reflected",
        "nodes": nodes,
        "renderers": renderers,
        "clips": roleclips,
        "unresolvedTrackHashes": list(unknown),
    }
    (OUT / (role + "-rig.json")).write_text(json.dumps(data, separators=(",", ":")))
    # 浏览器载荷拆为不变拓扑和逐帧网格数组；坐标反射后反转三角形绕序。
    topology = [
        {
            "name": r["name"],
            "uv": np.array(r["uv"]).flatten().tolist(),
            "submeshes": [np.array(tris)[:, ::-1].flatten().tolist() for tris in r["submeshes"]],
            "materials": r["materials"],
        }
        for r in renderers
    ]
    (OUT / (role + "-baked.json")).write_text(
        json.dumps(
            {
                "role": role,
                "coordinateSystem": "right-handed Y-up; reflected Unity Z",
                "topology": topology,
                "clips": baked,
            },
            separators=(",", ":"),
        )
    )
    summary.append(
        {
            "role": role,
            "nodes": len(nodes),
            "renderers": [(r["name"], len(r["positions"])) for r in renderers],
            "unresolved": list(unknown),
        }
    )
    print(summary[-1], flush=True)
(OUT / "materials.json").write_text(json.dumps(materials, ensure_ascii=False, indent=2))
(OUT / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2))
