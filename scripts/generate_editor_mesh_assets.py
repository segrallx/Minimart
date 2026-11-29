"""从 APK 的原始顶点数组生成可持久编辑的 Creator 网格资源。

先生成资源并让 Creator 导入，再执行一次补齐 mesh-map.json 中的原生子资源 UUID。
生成的 glTF 作为编辑源资产，游戏模拟及原始几何数据仍保留在各自模块中。
"""

from pathlib import Path
import json, struct, uuid, math

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "cocos-first/assets/editor-models"
RESOURCE = ROOT / "cocos-first/assets/resources/mm"
NAMESPACE = uuid.UUID("f7d98b6f-e2e4-4f8d-9493-a54b54ef62e3")
DEST.mkdir(exist_ok=True)


def uid(name):
    """根据固定命名空间生成稳定 UUID，重复生成资源时不破坏场景引用。"""
    return str(uuid.uuid5(NAMESPACE, name))


def write_json(path, value):
    """按统一编码保存可读 JSON，保留中文名称及末尾换行。"""
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def meta(path, importer, version, asset_uuid):
    """仅为尚未导入的源资产初始化稳定元信息，不覆盖 Creator 已生成的子资源配置。"""
    target = Path(str(path) + ".meta")
    if not target.exists():
        write_json(
            target,
            {
                "ver": version,
                "importer": importer,
                "imported": False,
                "uuid": asset_uuid,
                "files": [],
                "subMetas": {},
                "userData": {},
            },
        )


meta(DEST, "directory", "1.2.0", uid("directory"))
source = json.loads((RESOURCE / "scene.json").read_text())
ground = json.loads((RESOURCE / "original-ground.json").read_text())
binary = bytearray()
gltf = {
    "asset": {"version": "2.0", "generator": "MyMiniMart APK editor mesh conversion"},
    "scene": 0,
    "scenes": [{"nodes": []}],
    "nodes": [],
    "meshes": [],
    "accessors": [],
    "bufferViews": [],
    "buffers": [],
    "materials": [],
    "images": [],
    "textures": [],
    "samplers": [{"magFilter": 9729, "minFilter": 9729, "wrapS": 10497, "wrapT": 10497}],
    "extensionsUsed": ["KHR_materials_unlit"],
}


def buffer(data):
    """按 glTF 的四字节对齐要求追加二进制数据，并返回对应缓冲视图序号。"""
    while len(binary) % 4:
        binary.append(0)
    start = len(binary)
    binary.extend(data)
    gltf["bufferViews"].append({"buffer": 0, "byteOffset": start, "byteLength": len(data)})
    return len(gltf["bufferViews"]) - 1


def accessor(values, kind, component=5126):
    """编码顶点或索引数组，记录元素类型、数量及三维位置范围供 Creator 正确导入。"""
    count = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[kind]
    fmt = {5126: "f", 5125: "I"}[component]
    view = buffer(struct.pack("<" + fmt * len(values), *values))
    acc = {
        "bufferView": view,
        "componentType": component,
        "count": len(values) // count,
        "type": kind,
    }
    if kind == "VEC3":
        acc["min"] = [min(values[i::count]) for i in range(count)]
        acc["max"] = [max(values[i::count]) for i in range(count)]
    gltf["accessors"].append(acc)
    return len(gltf["accessors"]) - 1


for image_id in range(4):
    image_path = RESOURCE / f"texture{image_id}.png"
    if not image_path.exists():
        continue
    gltf["images"].append(
        {
            "bufferView": buffer(image_path.read_bytes()),
            "mimeType": "image/png",
            "name": f"OriginalPalette{image_id}",
        }
    )
    gltf["textures"].append({"source": image_id, "sampler": 0})
for material in source["materials"]:
    pbr = {
        "baseColorFactor": material.get("color", [1, 1, 1, 1]),
        "metallicFactor": 0,
        "roughnessFactor": 1,
    }
    if material.get("image") is not None:
        pbr["baseColorTexture"] = {"index": material["image"]}
    # 原 Toon 材质使用 _Cull=2（剔除背面）。Outline 是着色器名称，
    # 并非单独黑色子网格；其带纹理的主体必须继续显示。
    result = {
        "name": material["name"],
        "doubleSided": False,
        "pbrMetallicRoughness": pbr,
        "extensions": {"KHR_materials_unlit": {}},
    }
    if "Transparent" in material["name"]:
        result["alphaMode"] = "BLEND"
    gltf["materials"].append(result)


# 编辑定位标记也使用原生网格；进入游戏后由关卡编辑组件独立隐藏。
def boxes_geometry(boxes, material):
    """生成仅用于编辑定位标记的盒体面片，不修改任何 APK 原始设施几何。"""
    positions = []
    normals = []
    indices = []
    faces = [
        ([1, 0, 0], [(1, -1, -1), (1, 1, -1), (1, 1, 1), (1, -1, 1)]),
        ([-1, 0, 0], [(-1, -1, 1), (-1, 1, 1), (-1, 1, -1), (-1, -1, -1)]),
        ([0, 1, 0], [(-1, 1, -1), (-1, 1, 1), (1, 1, 1), (1, 1, -1)]),
        ([0, -1, 0], [(-1, -1, 1), (-1, -1, -1), (1, -1, -1), (1, -1, 1)]),
        ([0, 0, 1], [(1, -1, 1), (1, 1, 1), (-1, 1, 1), (-1, -1, 1)]),
        ([0, 0, -1], [(-1, -1, -1), (-1, 1, -1), (1, 1, -1), (1, -1, -1)]),
    ]
    for center, size in boxes:
        for normal, vertices in faces:
            base = len(positions) // 3
            for vertex in vertices:
                positions.extend([center[i] + vertex[i] * size[i] / 2 for i in range(3)])
                normals.extend(normal)
            indices.extend([base, base + 1, base + 2, base, base + 2, base + 3])
    return {"positions": positions, "normals": normals, "indices": indices, "material": material}


white = []
black = []
for x in (-2.7, 2.7):
    for z in (-2.2, 2.2):
        sx = math.copysign(1, x)
        sz = math.copysign(1, z)
        white.extend(
            [([x - sx * 0.5, 0, z], [1.5, 0.1, 0.26]), ([x, 0, z - sz * 0.5], [0.26, 0.1, 1.5])]
        )
        black.extend(
            [
                ([x - sx * 0.5, -0.015, z], [1.58, 0.09, 0.34]),
                ([x, -0.015, z - sz * 0.5], [0.34, 0.09, 1.58]),
            ]
        )
pad_parts = [boxes_geometry(black, 7), boxes_geometry(white, 6)]
spawn = boxes_geometry([([0, 1, 0], [0.22, 2, 0.22])], 8)
# 在地面建立圆环，在竖杆顶部建立四面箭头，帮助定位出生点。
for i in range(24):
    a = i * math.tau / 24
    b = (i + 1) * math.tau / 24
    base = len(spawn["positions"]) // 3
    for radius, angle in [(1.1, a), (1.4, a), (1.4, b), (1.1, b)]:
        spawn["positions"].extend([radius * math.cos(angle), 0.05, radius * math.sin(angle)])
        spawn["normals"].extend([0, 1, 0])
    spawn["indices"].extend([base, base + 1, base + 2, base, base + 2, base + 3])
for i in range(4):
    a = i * math.tau / 4
    b = (i + 1) * math.tau / 4
    base = len(spawn["positions"]) // 3
    spawn["positions"].extend(
        [
            0,
            3,
            0,
            0.7 * math.cos(a),
            1.8,
            0.7 * math.sin(a),
            0.7 * math.cos(b),
            1.8,
            0.7 * math.sin(b),
        ]
    )
    spawn["normals"].extend([0, 1, 0] * 3)
    spawn["indices"].extend([base, base + 1, base + 2])
for name, color in [
    ("EditorMarkerWhite", [1, 0.976, 0.906, 1]),
    ("EditorMarkerOutline", [0.078, 0.094, 0.09, 1]),
    ("EditorSpawnBlue", [0.31, 0.765, 1, 1]),
]:
    gltf["materials"].append(
        {
            "name": name,
            "doubleSided": True,
            "pbrMetallicRoughness": {
                "baseColorFactor": color,
                "metallicFactor": 0,
                "roughnessFactor": 1,
            },
            "extensions": {"KHR_materials_unlit": {}},
        }
    )
all_meshes = source["meshes"] + [[dict(ground, material=0)], pad_parts, [spawn]]
for index, parts in enumerate(all_meshes):
    primitives = []
    for part in parts:
        pos = part["positions"]
        normals = part.get("normals", [])
        colors = []
        for i in range(0, len(pos), 3):
            d = max(
                0,
                (normals[i] if normals else 0) * -0.35
                + (normals[i + 1] if normals else 1) * 0.8
                + (normals[i + 2] if normals else 0) * 0.48,
            )
            shade = 1 if index == len(source["meshes"]) else 0.88 + 0.12 * d
            colors.extend([shade, shade, shade, 1])
        attributes = {"POSITION": accessor(pos, "VEC3"), "COLOR_0": accessor(colors, "VEC4")}
        if normals:
            attributes["NORMAL"] = accessor(normals, "VEC3")
        if part.get("uvs"):
            attributes["TEXCOORD_0"] = accessor(part["uvs"], "VEC2")
        primitives.append(
            {
                "attributes": attributes,
                "indices": accessor(part["indices"], "SCALAR", 5125),
                "material": part.get("material", 0),
            }
        )
    gltf["meshes"].append({"name": f"static_{index:03d}", "primitives": primitives})
# GLB 本身保留可直接查看的模型节点；主场景引用下方网格子资源并另存可读的语义层级。
for node in source["nodes"]:
    result = {k: node[k] for k in ("translation", "rotation", "scale") if k in node}
    result.update({"name": node["name"], "mesh": node["mesh"]})
    gltf["scenes"][0]["nodes"].append(len(gltf["nodes"]))
    gltf["nodes"].append(result)
gltf["scenes"][0]["nodes"].append(len(gltf["nodes"]))
gltf["nodes"].append(
    {"name": "Original ground (Unity Transform 15499)", "mesh": len(source["meshes"])}
)
for name, mesh_index in [
    ("Editor unlock pad", len(source["meshes"]) + 1),
    ("Editor spawn marker", len(source["meshes"]) + 2),
]:
    gltf["scenes"][0]["nodes"].append(len(gltf["nodes"]))
    gltf["nodes"].append({"name": name, "mesh": mesh_index})
gltf["buffers"] = [{"byteLength": len(binary)}]
text = json.dumps(gltf, separators=(",", ":")).encode()
while len(text) % 4:
    text += b" "
while len(binary) % 4:
    binary.append(0)
glb = (
    struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(text) + 8 + len(binary))
    + struct.pack("<II", len(text), 0x4E4F534A)
    + text
    + struct.pack("<II", len(binary), 0x004E4942)
    + binary
)
asset = DEST / "level1-editable.glb"
if not asset.exists() or asset.read_bytes() != glb:
    asset.write_bytes(glb)
meta(asset, "gltf", "2.3.13", uid("level1-editable.glb"))
# 使用与运行显示一致的原生无光照材质，避免默认 PBR 光照改变原有配色。
unlit = "a3cd009f-0ab0-420d-9278-b9fdab939bbc"
materials = []
for index, material in enumerate(source["materials"]):
    materials.append((f"original-{index}", material, [1.18, 1.18, 1.03]))
materials += [
    ("floor", source["materials"][0], [1.43, 1.43, 1.25]),
    ("ground", source["materials"][0], [1.415, 1.35, 1.12]),
]
materials += [
    ("marker-white", {"color": [1, 0.976, 0.906, 1], "image": None}, [1, 1, 1]),
    ("marker-outline", {"color": [0.078, 0.094, 0.09, 1], "image": None}, [1, 1, 1]),
    ("marker-blue", {"color": [0.31, 0.765, 1, 1], "image": None}, [1, 1, 1]),
]
material_map = {}
for name, material, scale in materials:
    color = material.get("color", [1, 1, 1, 1])
    image = material.get("image")
    properties = {
        "mainColor": {
            "__type__": "cc.Color",
            **dict(zip(("r", "g", "b", "a"), [int(round(c * 255)) for c in color])),
        },
        "colorScale": {"__type__": "cc.Vec3", **dict(zip(("x", "y", "z"), scale))},
    }
    if image is not None:
        image_meta = json.loads((RESOURCE / f"texture{image}.png.meta").read_text())
        texture_uuid = next(
            sub["uuid"] for sub in image_meta["subMetas"].values() if sub["importer"] == "texture"
        )
        properties["mainTexture"] = {"__uuid__": texture_uuid, "__expectedType__": "cc.Texture2D"}
    transparent = "Transparent" in material.get("name", "")
    # 只有编辑定位标记需要双面显示。实体材质写入深度，原 APK 的玻璃材质关闭深度写入。
    states = {
        "rasterizerState": {"cullMode": 0 if name.startswith("marker-") else 2},
        "depthStencilState": {"depthTest": True, "depthWrite": not transparent},
    }
    mtl = {
        "__type__": "cc.Material",
        "_name": name,
        "_objFlags": 0,
        "__editorExtras__": {},
        "_native": "",
        "_effectAsset": {"__uuid__": unlit, "__expectedType__": "cc.EffectAsset"},
        "_techIdx": 1 if transparent else 0,
        "_defines": [{"USE_TEXTURE": image is not None, "USE_VERTEX_COLOR": True}],
        "_states": [states],
        "_props": [properties],
    }
    path = DEST / f"{name}.mtl"
    write_json(path, mtl)
    meta(path, "material", "1.0.21", uid(name + ".mtl"))
    material_map[name] = uid(name + ".mtl")
# 读取 Creator 导入器生成的稳定网格子资源 ID，不自行猜测其哈希算法。
asset_meta = json.loads(Path(str(asset) + ".meta").read_text())
mesh_map = {
    sub["userData"]["gltfIndex"]: sub["uuid"]
    for sub in asset_meta.get("subMetas", {}).values()
    if sub.get("importer") == "gltf-mesh"
}
mapping = {
    "source": "Exact APK geometry; editor-only persistent native mesh references",
    "glb": str(asset.relative_to(ROOT)),
    "glbUuid": asset_meta["uuid"],
    "materials": material_map,
    "meshes": {},
    "nodes": [],
    "ground": {
        "meshIndex": len(source["meshes"]),
        "meshUuid": mesh_map.get(len(source["meshes"])),
        "materialUuid": material_map["ground"],
    },
}
for index, parts in enumerate(source["meshes"]):
    mapping["meshes"][str(index)] = {
        "uuid": mesh_map.get(index),
        "materialUuids": [material_map[f"original-{p.get('material', 0)}"] for p in parts],
    }
for i, node in enumerate(source["nodes"]):
    mapping["nodes"].append(
        {
            "sourceIndex": i,
            "sourcePath": node["name"],
            "meshIndex": node["mesh"],
            "meshUuid": mesh_map.get(node["mesh"]),
            "materialUuids": mapping["meshes"][str(node["mesh"])]["materialUuids"],
            "translation": node.get("translation", [0, 0, 0]),
            "rotation": node.get("rotation", [0, 0, 0, 1]),
            "scale": node.get("scale", [1, 1, 1]),
        }
    )
mapping["editorPad"] = {
    "meshUuid": mesh_map.get(len(source["meshes"]) + 1),
    "materialUuids": [material_map["marker-outline"], material_map["marker-white"]],
}
mapping["editorSpawn"] = {
    "meshUuid": mesh_map.get(len(source["meshes"]) + 2),
    "materialUuids": [material_map["marker-blue"]],
}
write_json(DEST / "mesh-map.json", mapping)
print(
    json.dumps(
        {
            "glbBytes": len(glb),
            "nodes": len(gltf["nodes"]),
            "meshes": len(gltf["meshes"]),
            "importedMeshes": len(mesh_map),
            "mapping": str(DEST / "mesh-map.json"),
        }
    )
)
