"""从 APK 顶点数组生成 Creator 可编辑网格，并读取导入后的真实子资源 UUID。

无参数时兼容既有首店资源。独立输出目录不手写元信息：先生成源资产，经过 Creator
导入后再次执行，将真实 UUID 补入 mesh-map.json；两轮之间不猜测任何新资产标识。
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
import re
import struct
import uuid
from dataclasses import dataclass

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT = ROOT / "cocos-first/assets/editor-models"
DEFAULT_RESOURCE = ROOT / "cocos-first/assets/resources/mm"
DEFAULT_SCENE_NAME = "OriginalMeshes"
DEFAULT_MODEL_BASENAME = "level1-editable"
LEGACY_NAMESPACE = uuid.UUID("f7d98b6f-e2e4-4f8d-9493-a54b54ef62e3")
UNLIT_EFFECT_UUID = "a3cd009f-0ab0-420d-9278-b9fdab939bbc"


@dataclass(frozen=True)
class GeneratorOptions:
    """隔离关卡输入和输出；只有原默认目录组合允许保留旧元信息初始化行为。"""

    resource_root: Path = DEFAULT_RESOURCE
    output_root: Path = DEFAULT_OUTPUT
    scene_name: str = DEFAULT_SCENE_NAME
    model_basename: str = DEFAULT_MODEL_BASENAME
    creator_meta: bool = False

    @property
    def legacy_mode(self):
        """判断是否使用原始无参数资源组合，避免新关卡复用旧 UUID 命名空间。"""
        return (
            self.resource_root.resolve() == DEFAULT_RESOURCE.resolve()
            and self.output_root.resolve() == DEFAULT_OUTPUT.resolve()
            and self.model_basename == DEFAULT_MODEL_BASENAME
        )


def parse_options(argv=None):
    """读取命令行路径与模型名称，拒绝会逃逸输出目录的模型文件名。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--resource-root", type=Path, default=DEFAULT_RESOURCE)
    parser.add_argument("--output-root", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--scene-name", default=DEFAULT_SCENE_NAME)
    parser.add_argument("--model-basename", default=DEFAULT_MODEL_BASENAME)
    parser.add_argument(
        "--creator-meta", action="store_true", help="即使使用旧目录，也只读 Creator 元信息"
    )
    args = parser.parse_args(argv)
    if not args.model_basename or Path(args.model_basename).name != args.model_basename:
        parser.error("--model-basename 必须是没有目录分隔符的文件名")
    return GeneratorOptions(
        resource_root=args.resource_root.resolve(),
        output_root=args.output_root.resolve(),
        scene_name=args.scene_name,
        model_basename=args.model_basename,
        creator_meta=args.creator_meta,
    )


def read_json(path):
    """读取输入或 Creator 导入结果，让损坏的 JSON 明确报错而非生成错误引用。"""
    return json.loads(path.read_text())


def write_json(path, value):
    """保存可读资源映射，保留原文字和末尾换行。"""
    content = json.dumps(value, ensure_ascii=False, indent=2) + "\n"
    if not path.exists() or path.read_text() != content:
        path.write_text(content)


def legacy_uuid(name):
    """仅为旧目录兼容既有稳定标识，新关卡禁止调用其结果作为资产引用。"""
    return str(uuid.uuid5(LEGACY_NAMESPACE, name))


def read_meta(path):
    """只读取 Creator 的元信息；尚未导入时返回空值供两轮导入流程记录。"""
    target = Path(str(path) + ".meta")
    return read_json(target) if target.exists() else None


def initialize_legacy_meta(path, importer, version, asset_uuid):
    """兼容旧生成器首次初始化，但绝不覆盖 Creator 已存在的元信息。"""
    if read_meta(path) is None:
        write_json(
            Path(str(path) + ".meta"),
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


def project_path(path):
    """项目内映射使用相对路径，临时测试或外部输入保留绝对路径。"""
    try:
        return str(path.relative_to(ROOT))
    except ValueError:
        return str(path)


def boxes_geometry(boxes, material):
    """生成编辑定位盒体，保持原角标尺寸且不修改 APK 的设施顶点。"""
    positions, normals, indices = [], [], []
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


def editor_marker_meshes(material_count):
    """用动态材质索引追加角标和出生点，支持任意数量的源材质。"""
    white, black = [], []
    for x in (-2.7, 2.7):
        for z in (-2.2, 2.2):
            sx, sz = math.copysign(1, x), math.copysign(1, z)
            white.extend(
                [
                    ([x - sx * 0.5, 0, z], [1.5, 0.1, 0.26]),
                    ([x, 0, z - sz * 0.5], [0.26, 0.1, 1.5]),
                ]
            )
            black.extend(
                [
                    ([x - sx * 0.5, -0.015, z], [1.58, 0.09, 0.34]),
                    ([x, -0.015, z - sz * 0.5], [0.34, 0.09, 1.58]),
                ]
            )
    pad_parts = [
        boxes_geometry(black, material_count + 1),
        boxes_geometry(white, material_count),
    ]
    spawn = boxes_geometry([([0, 1, 0], [0.22, 2, 0.22])], material_count + 2)
    for i in range(24):
        a, b = i * math.tau / 24, (i + 1) * math.tau / 24
        base = len(spawn["positions"]) // 3
        for radius, angle in [(1.1, a), (1.4, a), (1.4, b), (1.1, b)]:
            spawn["positions"].extend([radius * math.cos(angle), 0.05, radius * math.sin(angle)])
            spawn["normals"].extend([0, 1, 0])
        spawn["indices"].extend([base, base + 1, base + 2, base, base + 2, base + 3])
    for i in range(4):
        a, b = i * math.tau / 4, (i + 1) * math.tau / 4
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
    return pad_parts, [spawn]


class GltfBuilder:
    """为单个数据集保存 glTF 缓冲，避免不同关卡生成时共享可变状态。"""

    def __init__(self):
        """建立与旧导出一致的无光照 glTF 基础结构。"""
        self.binary = bytearray()
        self.gltf = {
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

    def buffer(self, data):
        """按四字节对齐追加二进制数组，并返回 glTF 缓冲视图序号。"""
        while len(self.binary) % 4:
            self.binary.append(0)
        start = len(self.binary)
        self.binary.extend(data)
        views = self.gltf["bufferViews"]
        views.append({"buffer": 0, "byteOffset": start, "byteLength": len(data)})
        return len(views) - 1

    def accessor(self, values, kind, component=5126):
        """编码顶点或索引并记录数量和三维边界，保留原始顶点顺序。"""
        count = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[kind]
        fmt = {5126: "f", 5125: "I"}[component]
        acc = {
            "bufferView": self.buffer(struct.pack("<" + fmt * len(values), *values)),
            "componentType": component,
            "count": len(values) // count,
            "type": kind,
        }
        if kind == "VEC3":
            acc["min"] = [min(values[i::count]) for i in range(count)]
            acc["max"] = [max(values[i::count]) for i in range(count)]
        self.gltf["accessors"].append(acc)
        return len(self.gltf["accessors"]) - 1

    def mesh(self, parts, index, ground_index, name=None):
        """追加原几何与既有明暗顶点色，仅独立地形使用纯白顶点色。"""
        primitives = []
        for part in parts:
            pos, normals = part["positions"], part.get("normals", [])
            colors = []
            for i in range(0, len(pos), 3):
                d = max(
                    0,
                    (normals[i] if normals else 0) * -0.35
                    + (normals[i + 1] if normals else 1) * 0.8
                    + (normals[i + 2] if normals else 0) * 0.48,
                )
                shade = 1 if index == ground_index else 0.88 + 0.12 * d
                colors.extend([shade, shade, shade, 1])
            attributes = {"POSITION": self.accessor(pos, "VEC3")}
            attributes["COLOR_0"] = self.accessor(colors, "VEC4")
            if normals:
                attributes["NORMAL"] = self.accessor(normals, "VEC3")
            if part.get("uvs"):
                attributes["TEXCOORD_0"] = self.accessor(part["uvs"], "VEC2")
            primitives.append(
                {
                    "attributes": attributes,
                    "indices": self.accessor(part["indices"], "SCALAR", 5125),
                    "material": part.get("material", 0),
                }
            )
        self.gltf["meshes"].append(
            {"name": name or f"static_{index:03d}", "primitives": primitives}
        )

    def node(self, value):
        """将源节点放入默认场景，保留其网格编号和世界变换。"""
        self.gltf["scenes"][0]["nodes"].append(len(self.gltf["nodes"]))
        self.gltf["nodes"].append(value)

    def encode(self):
        """编码标准 GLB 文件头、JSON 和二进制段，兼容原导出格式。"""
        self.gltf["buffers"] = [{"byteLength": len(self.binary)}]
        text = json.dumps(self.gltf, separators=(",", ":")).encode()
        while len(text) % 4:
            text += b" "
        while len(self.binary) % 4:
            self.binary.append(0)
        return (
            struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(text) + 8 + len(self.binary))
            + struct.pack("<II", len(text), 0x4E4F534A)
            + text
            + struct.pack("<II", len(self.binary), 0x004E4942)
            + self.binary
        )


def add_source_materials(builder, source, options):
    """按实际引用嵌入纹理，重映射稀疏图像编号并保留旧目录的图像顺序。"""
    gltf = builder.gltf
    if options.legacy_mode:
        image_ids = range(4)
    else:
        image_ids = sorted({m["image"] for m in source["materials"] if m.get("image") is not None})
    # 原生作者节点另绑材质时无需在 GLB 重复嵌入同一批贴图，默认保持旧导出。
    embed_textures = source.get("embedEditorTextures", True)
    if not embed_textures:
        image_ids = []
    texture_map = {}
    for image_id in image_ids:
        path = options.resource_root / f"texture{image_id}.png"
        if not path.exists() and options.legacy_mode:
            continue
        if not path.exists():
            raise FileNotFoundError(f"源材质引用的纹理不存在：{path}")
        texture_map[image_id] = len(gltf["textures"])
        gltf["images"].append(
            {
                "bufferView": builder.buffer(path.read_bytes()),
                "mimeType": "image/png",
                "name": f"OriginalPalette{image_id}",
            }
        )
        image_index = image_id if options.legacy_mode else len(gltf["images"]) - 1
        gltf["textures"].append({"source": image_index, "sampler": 0})
    for material in source["materials"]:
        pbr = {
            "baseColorFactor": material.get("color", [1, 1, 1, 1]),
            "metallicFactor": 0,
            "roughnessFactor": 1,
        }
        if material.get("image") is not None and embed_textures:
            image_id = material["image"]
            pbr["baseColorTexture"] = {
                "index": image_id if options.legacy_mode else texture_map[image_id]
            }
        value = {
            "name": material["name"],
            "doubleSided": False,
            "pbrMetallicRoughness": pbr,
            "extensions": {"KHR_materials_unlit": {}},
        }
        if "Transparent" in material["name"]:
            value["alphaMode"] = "BLEND"
        gltf["materials"].append(value)


def marker_materials():
    """返回仅供编辑器定位使用的三种材质，保持旧角标和出生点配色。"""
    return [
        ("EditorMarkerWhite", [1, 0.976, 0.906, 1]),
        ("EditorMarkerOutline", [0.078, 0.094, 0.09, 1]),
        ("EditorSpawnBlue", [0.31, 0.765, 1, 1]),
    ]


def native_material_sources(source, ground):
    """生成原生材质配置；独立地形缺省时不生成无来源的地形材质。"""
    values = [(f"original-{i}", m, [1.18, 1.18, 1.03]) for i, m in enumerate(source["materials"])]
    if source["materials"]:
        values.append(("floor", source["materials"][0], [1.43, 1.43, 1.25]))
        if ground is not None:
            values.append(
                ("ground", source["materials"][ground.get("material", 0)], [1.415, 1.35, 1.12])
            )
    values.extend(
        [
            ("marker-white", {"color": [1, 0.976, 0.906, 1], "image": None}, [1, 1, 1]),
            ("marker-outline", {"color": [0.078, 0.094, 0.09, 1], "image": None}, [1, 1, 1]),
            ("marker-blue", {"color": [0.31, 0.765, 1, 1], "image": None}, [1, 1, 1]),
        ]
    )
    return values


def export_native_materials(source, ground, options, pending):
    """写出材质源文件；新目录等待 Creator 导入，随后读取真实材质与纹理 UUID。"""
    mapping = {}
    prefix = "" if options.legacy_mode else re.sub(r"[^\w.-]+", "-", options.scene_name) + "-"
    for name, material, scale in native_material_sources(source, ground):
        asset_name = prefix + name
        path = options.output_root / f"{asset_name}.mtl"
        image = material.get("image")
        texture_uuid = None
        if image is not None:
            image_path = options.resource_root / f"texture{image}.png"
            image_meta = read_meta(image_path)
            if image_meta is not None:
                texture_uuid = next(
                    (
                        sub["uuid"]
                        for sub in image_meta.get("subMetas", {}).values()
                        if sub.get("importer") == "texture"
                    ),
                    None,
                )
            if texture_uuid is None:
                pending.append({"type": "texture", "path": project_path(image_path)})
        color = material.get("color", [1, 1, 1, 1])
        properties = {
            "mainColor": {
                "__type__": "cc.Color",
                **dict(zip(("r", "g", "b", "a"), [int(round(c * 255)) for c in color])),
            },
            "colorScale": {"__type__": "cc.Vec3", **dict(zip(("x", "y", "z"), scale))},
        }
        if texture_uuid is not None:
            properties["mainTexture"] = {
                "__uuid__": texture_uuid,
                "__expectedType__": "cc.Texture2D",
            }
        transparent = "Transparent" in material.get("name", "")
        states = {
            "rasterizerState": {"cullMode": 0 if name.startswith("marker-") else 2},
            "depthStencilState": {"depthTest": True, "depthWrite": not transparent},
        }
        mtl = {
            "__type__": "cc.Material",
            "_name": asset_name,
            "_objFlags": 0,
            "__editorExtras__": {},
            "_native": "",
            "_effectAsset": {"__uuid__": UNLIT_EFFECT_UUID, "__expectedType__": "cc.EffectAsset"},
            "_techIdx": 1 if transparent else 0,
            "_defines": [{"USE_TEXTURE": texture_uuid is not None, "USE_VERTEX_COLOR": True}],
            "_states": [states],
            "_props": [properties],
        }
        write_json(path, mtl)
        if options.legacy_mode and not options.creator_meta:
            initialize_legacy_meta(path, "material", "1.0.21", legacy_uuid(name + ".mtl"))
        imported = read_meta(path)
        mapping[name] = imported.get("uuid") if imported else None
        if mapping[name] is None:
            pending.append({"type": "material", "path": project_path(path)})
    return mapping


def source_node_mapping(node, index, mesh_map, material_map, source, legacy_mode):
    """保留源节点变换和显式设施关联，交由场景生成器解释而非按路径推断。"""
    value = {
        "sourceIndex": index,
        "sourcePath": node["name"],
        "meshIndex": node["mesh"],
        "meshUuid": mesh_map.get(node["mesh"]),
        "materialUuids": [
            material_map[f"original-{part.get('material', 0)}"]
            for part in source["meshes"][node["mesh"]]
        ],
        "translation": node.get("translation", [0, 0, 0]),
        "rotation": node.get("rotation", [0, 0, 0, 1]),
        "scale": node.get("scale", [1, 1, 1]),
    }
    if not legacy_mode and "extras" in node:
        value["extras"] = node["extras"]
        for key in ("facilityId", "sourceRoot"):
            if key in node["extras"]:
                value[key] = node["extras"][key]
    return value


def generate_assets(options):
    """生成单个关卡源资产与映射；独立关卡的整个流程不创建或改写元信息。"""
    dest, resource = options.output_root, options.resource_root
    source = read_json(resource / "scene.json")
    ground_path = resource / "original-ground.json"
    ground = read_json(ground_path) if ground_path.exists() else None
    if not source["materials"]:
        raise ValueError("scene.json 至少需要一种原始材质")
    dest.mkdir(parents=True, exist_ok=True)
    if options.legacy_mode and not options.creator_meta:
        initialize_legacy_meta(dest, "directory", "1.2.0", legacy_uuid("directory"))
    builder = GltfBuilder()
    if not options.legacy_mode:
        builder.gltf["scenes"][0]["name"] = options.scene_name
    add_source_materials(builder, source, options)
    for name, color in marker_materials():
        builder.gltf["materials"].append(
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
    all_meshes = list(source["meshes"])
    ground_index = len(all_meshes) if ground is not None else None
    if ground is not None:
        all_meshes.append([dict(ground, material=ground.get("material", 0))])
    pad_index = len(all_meshes)
    all_meshes.extend(editor_marker_meshes(len(source["materials"])))
    for index, parts in enumerate(all_meshes):
        stable_name = None
        if not options.legacy_mode:
            if index == ground_index:
                stable_name = "__originalGround"
            elif index == pad_index:
                stable_name = "EditorUnlockPadMesh"
            elif index == pad_index + 1:
                stable_name = "EditorSpawnMarkerMesh"
        builder.mesh(parts, index, ground_index, stable_name)
    for node in source["nodes"]:
        value = {k: node[k] for k in ("translation", "rotation", "scale") if k in node}
        value.update({"name": node["name"], "mesh": node["mesh"]})
        if not options.legacy_mode and "extras" in node:
            value["extras"] = node["extras"]
        builder.node(value)
    if ground is not None:
        ground_name = (
            "Original ground (Unity Transform 15499)" if options.legacy_mode else "__originalGround"
        )
        builder.node({"name": ground_name, "mesh": ground_index})
    builder.node({"name": "Editor unlock pad", "mesh": pad_index})
    builder.node({"name": "Editor spawn marker", "mesh": pad_index + 1})
    glb = builder.encode()
    asset = dest / f"{options.model_basename}.glb"
    if not asset.exists() or asset.read_bytes() != glb:
        if not asset.exists() or asset.read_bytes() != glb:
            asset.write_bytes(glb)
    if options.legacy_mode and not options.creator_meta:
        initialize_legacy_meta(asset, "gltf", "2.3.13", legacy_uuid("level1-editable.glb"))
    pending = []
    material_map = export_native_materials(source, ground, options, pending)
    asset_meta = read_meta(asset)
    mesh_map = {
        sub["userData"]["gltfIndex"]: sub["uuid"]
        for sub in (asset_meta or {}).get("subMetas", {}).values()
        if sub.get("importer") == "gltf-mesh"
    }
    glb_uuid = asset_meta.get("uuid") if asset_meta else None
    if glb_uuid is None or len(mesh_map) != len(all_meshes):
        pending.append({"type": "gltf", "path": project_path(asset)})
    mapping = {
        "source": "Exact APK geometry; editor-only persistent native mesh references",
        "glb": project_path(asset),
        "glbUuid": glb_uuid,
        "materials": material_map,
        "meshes": {},
        "nodes": [],
        "ground": (
            {
                "meshIndex": ground_index,
                "meshUuid": mesh_map.get(ground_index),
                "materialUuid": material_map["ground"],
            }
            if ground is not None
            else None
        ),
    }
    for index, parts in enumerate(source["meshes"]):
        mapping["meshes"][str(index)] = {
            "uuid": mesh_map.get(index),
            "materialUuids": [material_map[f"original-{p.get('material', 0)}"] for p in parts],
        }
    mapping["nodes"] = [
        source_node_mapping(n, i, mesh_map, material_map, source, options.legacy_mode)
        for i, n in enumerate(source["nodes"])
    ]
    mapping["editorPad"] = {
        "meshUuid": mesh_map.get(pad_index),
        "materialUuids": [material_map["marker-outline"], material_map["marker-white"]],
    }
    mapping["editorSpawn"] = {
        "meshUuid": mesh_map.get(pad_index + 1),
        "materialUuids": [material_map["marker-blue"]],
    }
    if not options.legacy_mode:
        mapping["sceneName"] = options.scene_name
        mapping["pendingImports"] = [
            dict(entry) for entry in {json.dumps(p, sort_keys=True): p for p in pending}.values()
        ]
    write_json(dest / "mesh-map.json", mapping)
    return {
        "glbBytes": len(glb),
        "nodes": len(builder.gltf["nodes"]),
        "meshes": len(all_meshes),
        "importedMeshes": len(mesh_map),
        "mapping": str(dest / "mesh-map.json"),
    }


def main():
    """执行命令行生成并仅打印简洁的导入统计，便于后续刷新 Creator。"""
    print(json.dumps(generate_assets(parse_options())))


if __name__ == "__main__":
    main()
