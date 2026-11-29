"""把已导出的原始静态 GLB 转为 Cocos 运行时网格数组和材质贴图。"""

import argparse
import json, pathlib, struct

root = pathlib.Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--input", type=pathlib.Path, default=root / "scene-export/level1.glb")
parser.add_argument("--output", type=pathlib.Path, default=root / "cocos-first/assets/resources/mm")
parser.add_argument(
    "--source-label", default="My Mini Mart 1.89.5 level1; repaired original static batches"
)
arguments = parser.parse_args()
p = arguments.input
dest = arguments.output
dest.mkdir(parents=True, exist_ok=True)
f = p.open("rb")
f.read(12)
n, t = struct.unpack("<II", f.read(8))
g = json.loads(f.read(n))
n, t = struct.unpack("<II", f.read(8))
binary = f.read(n)


def accessor(i):
    """按 GLB 访问器的分量类型、偏移和步长读取数组，并统一浮点精度以缩小 JSON。"""
    a = g["accessors"][i]
    v = g["bufferViews"][a["bufferView"]]
    fmt, size = {5126: ("f", 4), 5125: ("I", 4), 5123: ("H", 2), 5121: ("B", 1)}[a["componentType"]]
    count = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[a["type"]]
    start = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = v.get("byteStride", size * count)
    vals = []
    for j in range(a["count"]):
        vals.extend(struct.unpack_from("<" + fmt * count, binary, start + j * stride))
    return [round(x, 6) if isinstance(x, float) else x for x in vals]


out = {
    "nodes": [],
    "meshes": [],
    "materials": [],
    "source": arguments.source_label,
}
for node in g["nodes"]:
    if "mesh" not in node:
        continue
    node["name"] = node.get("extras", {}).get("source_path", node["name"])
    out["nodes"].append(node)
for mesh in g["meshes"]:
    out["meshes"].append(
        [
            {
                "positions": accessor(p["attributes"]["POSITION"]),
                "normals": accessor(p["attributes"]["NORMAL"])
                if "NORMAL" in p["attributes"]
                else [],
                "uvs": accessor(p["attributes"]["TEXCOORD_0"])
                if "TEXCOORD_0" in p["attributes"]
                else [],
                "indices": accessor(p["indices"]),
                "material": p.get("material", 0),
            }
            for p in mesh["primitives"]
        ]
    )
for mat in g["materials"]:
    pbr = mat.get("pbrMetallicRoughness", {})
    tex = pbr.get("baseColorTexture", {}).get("index")
    out["materials"].append(
        {
            "name": mat["name"],
            "color": pbr.get("baseColorFactor", [1, 1, 1, 1]),
            "image": g["textures"][tex]["source"] if tex is not None else None,
        }
    )
for i, img in enumerate(g.get("images", [])):
    v = g["bufferViews"][img["bufferView"]]
    (dest / f"texture{i}.png").write_bytes(
        binary[v["byteOffset"] : v["byteOffset"] + v["byteLength"]]
    )
(dest / "scene.json").write_text(json.dumps(out, separators=(",", ":")))
print("Converted", len(out["nodes"]), "nodes", len(out["meshes"]), "meshes")
