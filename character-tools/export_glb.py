from pathlib import Path
import json, struct, numpy as np

P = Path(__file__).resolve().parent.parent / "character-export"
materials = json.load(open(P / "materials.json"))
for role in ["player", "customer", "worker1", "worker2", "worker3", "worker4"]:
    d = json.load(open(P / (role + "-rig.json")))
    buf = bytearray()
    g = {
        "asset": {
            "version": "2.0",
            "generator": "MM original Unity skeleton and AnimationClip decoder",
        },
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [],
        "meshes": [],
        "skins": [],
        "animations": [],
        "materials": [],
        "textures": [],
        "images": [],
        "samplers": [{"magFilter": 9728, "minFilter": 9728}],
        "bufferViews": [],
        "accessors": [],
        "extensionsUsed": ["KHR_materials_unlit"],
    }
    mi = {}
    tex = {}

    def view(b, target=None):
        """将二进制数据按四字节对齐追加到 GLB 缓冲区，并登记对应缓冲视图。"""
        while len(buf) % 4:
            buf.append(0)
        at = len(buf)
        buf.extend(b)
        v = {"buffer": 0, "byteOffset": at, "byteLength": len(b)}
        if target:
            v["target"] = target
        g["bufferViews"].append(v)
        return len(g["bufferViews"]) - 1

    def acc(a, typ, component=5126, target=None, minmax=False):
        """按 glTF 分量类型编码数组并登记访问器，必要时补充顶点或时间范围。"""
        dtype = {5126: "<f4", 5123: "<u2", 5125: "<u4"}[component]
        a = np.array(a, dtype=dtype)
        size = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[typ]
        aa = a.reshape(-1, size)
        z = {
            "bufferView": view(a.tobytes(), target),
            "componentType": component,
            "count": len(aa),
            "type": typ,
        }
        if minmax:
            z.update(min=aa.min(0).tolist(), max=aa.max(0).tolist())
        g["accessors"].append(z)
        return len(g["accessors"]) - 1

    def pos(v):
        """反射位置向量的 Z 分量，将 Unity 左手坐标转换为 glTF 右手坐标。"""
        return [v[0], v[1], -v[2]]

    def rot(v):
        """转换四元数的旋转基，使其与位置的 Z 轴反射保持一致。"""
        return [-v[0], -v[1], v[2], v[3]]

    for n in d["nodes"]:
        g["nodes"].append(
            {
                "name": n["name"],
                "translation": pos(n["pos"]),
                "rotation": rot(n["rot"]),
                "scale": n["scale"],
            }
        )
    for i, n in enumerate(d["nodes"]):
        if n["parent"] >= 0:
            g["nodes"][n["parent"]].setdefault("children", []).append(i)

    def getmat(k):
        """去重登记原材质及其嵌入纹理，并使用无光照材质保留原贴图观感。"""
        if k in mi:
            return mi[k]
        m = materials[k]
        z = {
            "name": m["name"],
            "pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 1},
            "doubleSided": True,
            "extensions": {"KHR_materials_unlit": {}},
        }
        t = m["textures"].get("_MainTex") or m["textures"].get("_BaseMap")
        if t:
            file = t["file"]
            if file not in tex:
                g["images"].append(
                    {"mimeType": "image/png", "bufferView": view((P / file).read_bytes())}
                )
                g["textures"].append({"source": len(g["images"]) - 1, "sampler": 0})
                tex[file] = len(g["textures"]) - 1
            z["pbrMetallicRoughness"]["baseColorTexture"] = {"index": tex[file]}
        g["materials"].append(z)
        mi[k] = len(g["materials"]) - 1
        return mi[k]

    B = np.diag([1, 1, -1, 1])
    for r in d["renderers"]:
        v = np.array(r["positions"])
        v[:, 2] *= -1
        n = np.array(r["normals"])
        n[:, 2] *= -1
        uv = np.array(r["uv"])
        uv[:, 1] = 1 - uv[:, 1]
        attrs = {
            "POSITION": acc(v, "VEC3", target=34962, minmax=True),
            "NORMAL": acc(n, "VEC3", target=34962),
            "TEXCOORD_0": acc(uv, "VEC2", target=34962),
            "JOINTS_0": acc(r["joints"], "VEC4", 5123, 34962),
            "WEIGHTS_0": acc(r["weights"], "VEC4", target=34962),
        }
        pr = []
        for i, sub in enumerate(r["submeshes"]):
            pr.append(
                {
                    "attributes": attrs,
                    "indices": acc(np.array(sub)[:, ::-1], "SCALAR", 5123, 34963),
                    "material": getmat(r["materials"][min(i, len(r["materials"]) - 1)]),
                }
            )
        g["meshes"].append({"name": r["name"], "primitives": pr})
        j = len(g["meshes"]) - 1
        g["skins"].append(
            {
                "name": r["name"],
                "joints": r["bones"],
                "inverseBindMatrices": acc(
                    np.array([B @ np.array(x) @ B for x in r["bindposes"]]).transpose(0, 2, 1),
                    "MAT4",
                ),
            }
        )
        nd = g["nodes"][r["node"]]
        nd["mesh"] = j
        nd["skin"] = len(g["skins"]) - 1
    for c in d["clips"]:
        a = {"name": c["name"], "samplers": [], "channels": []}
        time = acc(c["times"], "SCALAR", minmax=True)
        for tr in c["tracks"]:
            prop = tr["property"]
            v = tr["values"]
            v = (
                [pos(x) for x in v]
                if prop == "pos"
                else ([rot(x) for x in v] if prop == "rot" else v)
            )
            out = acc(v, "VEC4" if prop == "rot" else "VEC3")
            a["samplers"].append({"input": time, "output": out, "interpolation": "LINEAR"})
            a["channels"].append(
                {
                    "sampler": len(a["samplers"]) - 1,
                    "target": {
                        "node": tr["node"],
                        "path": {"pos": "translation", "rot": "rotation", "scale": "scale"}[prop],
                    },
                }
            )
        g["animations"].append(a)
    g["buffers"] = [{"byteLength": len(buf)}]
    jb = json.dumps(g, separators=(",", ":")).encode()
    jb += b" " * ((-len(jb)) % 4)
    buf += b"\0" * ((-len(buf)) % 4)
    out = (
        struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(jb) + 8 + len(buf))
        + struct.pack("<II", len(jb), 0x4E4F534A)
        + jb
        + struct.pack("<II", len(buf), 0x004E4942)
        + buf
    )
    (P / (role + ".glb")).write_bytes(out)
    print(role, len(out))
