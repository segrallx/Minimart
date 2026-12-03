"""把已还原的 Cocos 资源与原始 CCON 动画整理为可移植 GLB。"""

import argparse
import base64
import bisect
import json
import math
import io
from pathlib import Path
import re
import struct
import zlib

import msgpack
from PIL import Image


# 引擎格式枚举按源包保留，半精度统一展开为 glTF 支持的单精度。
FORMATS = {
    11: ("f", 1),
    18: ("e", 2),
    21: ("f", 2),
    29: ("e", 3),
    32: ("f", 3),
    35: ("B", 4),
    39: ("B", 4),
    41: ("e", 4),
    42: ("H", 4),
    44: ("f", 4),
}
ATTRIBUTES = {
    "a_position": "POSITION",
    "a_normal": "NORMAL",
    "a_texCoord": "TEXCOORD_0",
    "a_texCoord1": "TEXCOORD_1",
    "a_tangent": "TANGENT",
    "a_color": "COLOR_0",
    "a_joints": "JOINTS_0",
    "a_weights": "WEIGHTS_0",
}
BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"


def expand_uuid(value):
    """将构建配置中的短 UUID 还原，保留模型子资源后缀以避免混淆。"""
    if not value:
        return value

    body, *suffix = value.split("@", 1)

    if len(body) == 22:
        hex_body = body[:2]

        for index in range(2, 22, 2):
            left = BASE64.index(body[index])
            right = BASE64.index(body[index + 1])
            hex_body += f"{left >> 2:x}{((left & 3) << 2) | (right >> 4):x}{right & 15:x}"

        body = "-".join(
            [hex_body[:8], hex_body[8:12], hex_body[12:16], hex_body[16:20], hex_body[20:]]
        )

    return body + ("@" + suffix[0] if suffix else "")


def safe_name(value):
    """限制资源文件名中的路径符号，同时保留源素材的中文名称。"""
    return re.sub(r"[^\w.\-\u4e00-\u9fff]+", "_", value).strip("_.") or "unnamed"


def vector(value, size, default):
    """兼容运行时数组与 Cocos 标准 Vec/Quat 对象，缺失值采用引擎默认姿态。"""
    if isinstance(value, list):
        return value[-size:]

    if isinstance(value, dict):
        return [value.get(key, default[i]) for i, key in enumerate("xyzw"[:size])]

    return list(default)


def read_ccon(path):
    """只解析源包的 CCON v2 容器，不运行其中任何脚本。"""
    data = path.read_bytes()
    magic, version, total, json_length = struct.unpack_from("<4sIII", data)

    if magic != b"CCON" or version != 2 or total != len(data):
        raise ValueError(f"不支持或损坏的 CCON: {path}")

    document = msgpack.unpackb(data[16 : 16 + json_length], raw=False)
    position = 16 + json_length
    chunks = []

    while position < len(data):
        position = (position + 7) & ~7
        length = struct.unpack_from("<I", data, position)[0]
        position += 4
        chunks.append(data[position : position + length])
        position += length

    if position != len(data):
        raise ValueError(f"CCON 分块长度错误: {path}")

    return document, chunks


def typed_values(value, chunks):
    """按原生 TypedArrayRef 的字节偏移读取曲线，防止把长度误当成字节数。"""
    if isinstance(value, list):
        return value

    formats = {
        "Float32Array": "f",
        "Float64Array": "d",
        "Uint8Array": "B",
        "Uint16Array": "H",
        "Uint32Array": "I",
    }
    code = formats[value["ctor"]]
    chunk = chunks[value.get("chunk", 0)]
    return list(struct.unpack_from("<" + str(value["length"]) + code, chunk, value["offset"]))


def runtime_prefab(prefab, selected=None, name=None, category=None):
    """把运行时扁平节点表改写为本地对象引用，可选提取单个可复用子树。"""
    nodes = prefab["nodes"]
    included = []

    for index, node in enumerate(nodes):
        ancestor = index

        while ancestor >= 0 and ancestor != selected:
            ancestor = nodes[ancestor]["parent"]

        if selected is None or ancestor == selected:
            included.append(index)

    remap = {old: new + 1 for new, old in enumerate(included)}
    root_name = name or prefab["name"]
    objects = [{"__type__": "cc.Prefab", "_name": root_name, "data": {"__id__": 1}}]

    for index in included:
        node = nodes[index]
        components = []

        if node.get("meshUuid"):
            renderer = {
                "__type__": "cc.SkinnedMeshRenderer"
                if node.get("skeletonUuid")
                else "cc.MeshRenderer",
                "_mesh": {"__uuid__": node["meshUuid"]},
                "_materials": [
                    {"__uuid__": uuid} for uuid in node.get("materialUuids", []) if uuid
                ],
            }

            if node.get("skeletonUuid"):
                renderer["_skeleton"] = {"__uuid__": node["skeletonUuid"]}
                renderer["_skinningRoot"] = {"__id__": remap.get(node.get("rootBone"), 1)}

            components.append(renderer)

        if node.get("animationUuids"):
            components.append(
                {
                    "__type__": "cc.SkeletalAnimation",
                    "_clips": [{"__uuid__": uuid} for uuid in node["animationUuids"]],
                }
            )

        visible = node.get("rendererEnabled", True)
        ancestor = index

        while ancestor in remap and ancestor != included[0]:
            visible = visible and nodes[ancestor].get("active", True)
            ancestor = nodes[ancestor]["parent"]

        result = {
            "__type__": "cc.Node",
            "_name": node["name"],
            "_lpos": node["position"],
            "_lrot": node["rotation"],
            "_lscale": node["scale"],
            "_components": components,
            "_sourceActive": node.get("active", True),
            "_sourceRendererEnabled": node.get("rendererEnabled", True),
            "_exportVisible": visible,
            "_children": [{"__id__": remap[i]} for i in included if nodes[i]["parent"] == index],
        }

        if selected is not None and index == selected:
            result["_lpos"] = [0, 0, 0]

        objects.append(result)

    if selected is not None:
        ancestors = []
        ancestor = nodes[selected]["parent"]

        while ancestor >= 0:
            ancestors.append(ancestor)
            ancestor = nodes[ancestor]["parent"]

        child = 1

        for ancestor in ancestors:
            node = nodes[ancestor]
            wrapper = {
                "__type__": "cc.Node",
                "_name": node["name"],
                "_lpos": [0, 0, 0],
                "_lrot": node["rotation"],
                "_lscale": node["scale"],
                "_children": [{"__id__": child}],
            }
            child = len(objects)
            objects.append(wrapper)

        objects[0]["data"] = {"__id__": child}

    return {
        "uuid": prefab["uuid"] + ("__node_" + str(selected) if selected is not None else ""),
        "objects": objects,
        "category": category,
        "provenance": {
            "kind": "scene-node" if selected is not None else "prefab",
            "uuid": prefab["uuid"],
            "nodeIndex": selected,
        },
    }


def adapt_runtime(raw):
    """统一原引擎导出契约，并按真实网格依赖补齐场景独有角色与道具。"""
    entries = []

    for asset in raw["assets"]:
        root = {"__type__": asset["type"], "_name": asset.get("name", "")}

        for source, target in (
            ("struct", "_struct"),
            ("joints", "_joints"),
            ("bindposes", "_bindposes"),
            ("props", "_props"),
            ("defines", "_defines"),
        ):
            if source in asset:
                root[target] = asset[source]

        entries.append({**asset, "objects": [root]})

    hints = {}
    node_names = {}

    for prefab in raw["prefabs"]:
        for node in prefab["nodes"]:
            if node.get("meshUuid") and node.get("materialUuids"):
                hints[node["meshUuid"]] = node["materialUuids"]
                node_names[node["meshUuid"]] = node["name"]

    for entry in entries:
        if entry["uuid"] in hints:
            entry["materialHints"] = hints[entry["uuid"]]
            entry["nodeNameHint"] = node_names[entry["uuid"]]

    represented = set()

    for prefab in raw["prefabs"]:
        if prefab["uuid"] == "runtime-scene":
            continue

        entries.append(runtime_prefab(prefab))
        represented.update(node["meshUuid"] for node in prefab["nodes"] if node.get("meshUuid"))

    scenes = [prefab for prefab in raw["prefabs"] if prefab["uuid"] == "runtime-scene"]

    for scene in scenes:
        nodes = scene["nodes"]
        character_roots = []

        for index, node in enumerate(nodes):
            if "cc.SkeletalAnimation" in node.get("components", []):
                descendants = []

                for child_index, child in enumerate(nodes):
                    ancestor = child_index

                    while ancestor >= 0 and ancestor != index:
                        ancestor = nodes[ancestor]["parent"]

                    if ancestor == index and child.get("meshUuid"):
                        descendants.append(child["meshUuid"])

                if any(uuid not in represented for uuid in descendants):
                    character_roots.append(index)
                    entries.append(runtime_prefab(scene, index, node["name"], "characters"))
                    represented.update(descendants)

        for index, node in enumerate(nodes):
            uuid = node.get("meshUuid")

            if not uuid or uuid in represented:
                continue

            entries.append(runtime_prefab(scene, index, node["name"], "scene-props"))
            represented.add(uuid)

    return {"assets": entries}


def crop_track(times, values, width, duration, rotation=False):
    """按原引擎的夹取与插值规则裁切负时间关键帧，并显式保留起止姿态。"""

    def sample(time):
        """在相邻关键帧之间插值，旋转采用最短路径的球面插值。"""
        right = bisect.bisect_right(times, time)

        if right == 0:
            return values[:width]

        if right >= len(times):
            return values[-width:]

        left = right - 1
        factor = (time - times[left]) / (times[right] - times[left])
        before = values[left * width : (left + 1) * width]
        after = values[right * width : (right + 1) * width]

        if rotation:
            dot = sum(a * b for a, b in zip(before, after))

            if dot < 0:
                after = [-value for value in after]
                dot = -dot

            if dot < 0.9995:
                angle = math.acos(max(-1, min(1, dot)))
                first = math.sin((1 - factor) * angle) / math.sin(angle)
                second = math.sin(factor * angle) / math.sin(angle)
                return [first * a + second * b for a, b in zip(before, after)]

        result = [a * (1 - factor) + b * factor for a, b in zip(before, after)]

        if rotation:
            length = math.sqrt(sum(value * value for value in result))
            result = [value / length for value in result]

        return result

    if len(times) == 1:
        return [0], values

    cropped_times = [0] + [time for time in times if 1e-7 < time < duration - 1e-7] + [duration]
    cropped_values = []

    for time in cropped_times:
        cropped_values.extend(sample(time))

    return cropped_times, cropped_values


class Source:
    """集中解析标准对象引用，外部依赖始终按完整 UUID 查找。"""

    def __init__(self, index_path, unpacked):
        """读取解包索引；每项以 objects 数组和 UUID 描述单个 Cocos 资产。"""
        self.root = index_path.parent
        self.unpacked = unpacked
        raw = json.loads(index_path.read_text())
        if isinstance(raw, dict) and "prefabs" in raw:
            raw = adapt_runtime(raw)

        entries = raw.get("assets", raw) if isinstance(raw, dict) else raw

        if isinstance(entries, dict):
            entries = [dict(value, uuid=key) for key, value in entries.items()]

        self.assets = {}

        for entry in entries:
            objects = entry.get("objects", entry.get("data"))

            if isinstance(objects, str):
                objects = json.loads((self.root / objects).read_text())

            if isinstance(objects, dict):
                objects = [objects]

            if objects:
                self.assets[expand_uuid(entry["uuid"])] = {
                    **entry,
                    "objects": objects,
                }

        self.native = {p.stem: p for p in unpacked.glob("assets/*/native/**/*") if p.is_file()}
        self.animations = []

        for path in sorted(unpacked.glob("assets/*/import/**/*.bin")):
            if path.read_bytes()[:4] == b"CCON":
                objects, chunks = read_ccon(path)

                if objects[0].get("__type__") == "cc.AnimationClip":
                    self.animations.append((path.stem, objects, chunks))

    def deref(self, value, objects):
        """只展开当前资源的对象引用，保留跨资源 UUID 供依赖解析。"""
        if isinstance(value, dict) and "__id__" in value:
            return objects[value["__id__"]]

        return value

    def asset(self, value):
        """返回外部依赖的根对象及其对象表，缺失依赖明确返回空值。"""
        uuid = value.get("__uuid__") if isinstance(value, dict) else value
        entry = self.assets.get(expand_uuid(uuid))
        return (entry["objects"][0], entry["objects"]) if entry else (None, [])

    def binary(self, uuid, root):
        """优先采用引擎导出的数据，否则无损解开源模型的 zlib 顶点缓冲。"""
        entry = self.assets[expand_uuid(uuid)]
        encoded = entry.get("dataBase64") or entry.get("binaryBase64")

        if encoded:
            data = base64.b64decode(encoded)
        else:
            path = self.native.get(expand_uuid(uuid))

            if path is None:
                raise ValueError(f"缺少模型缓冲: {uuid}")

            data = path.read_bytes()

        if root["_struct"].get("compressed"):
            data = zlib.decompress(data)

        if root["_struct"].get("encoded"):
            raise ValueError(f"meshopt 编码需先由原引擎解码: {uuid}")

        return data


class Glb:
    """构建自包含 glTF 二进制，保留节点、材质、蒙皮与逐骨骼曲线。"""

    def __init__(self, source, name):
        """建立互不共享状态的资产文件，避免多个模型的骨骼引用串联。"""
        self.source = source
        self.document = {
            "asset": {"version": "2.0", "generator": "MyMinimart ROK PA extractor"},
            "scene": 0,
            "scenes": [{"name": name, "nodes": []}],
            "nodes": [],
            "meshes": [],
            "materials": [],
            "accessors": [],
            "bufferViews": [],
            "buffers": [],
        }
        self.data = bytearray()
        self.warnings = []
        self.materials = {}
        self.images = {}
        self.path_nodes = {}
        self.node_indices = {}
        self.pending_skins = []
        self.allowed_animations = set()

    def view(self, data, target=None):
        """按四字节边界装入二进制块，供顶点、贴图和动画共同复用。"""
        self.data.extend(b"\x00" * (-len(self.data) % 4))
        result = {"buffer": 0, "byteOffset": len(self.data), "byteLength": len(data)}

        if target:
            result["target"] = target

        index = len(self.document["bufferViews"])
        self.document["bufferViews"].append(result)
        self.data.extend(data)
        return index

    def accessor(self, values, width, code="f", bounds=False, target=None):
        """写入紧凑访问器并检查数值有效性，位置和时间保留精确范围。"""
        if not values or len(values) % width:
            raise ValueError("访问器为空或分量数量不匹配")

        if not all(math.isfinite(value) for value in values):
            raise ValueError("访问器含有非有限数值")

        component = {"f": 5126, "H": 5123, "I": 5125, "B": 5121}[code]
        result = {
            "bufferView": self.view(struct.pack("<" + str(len(values)) + code, *values), target),
            "componentType": component,
            "count": len(values) // width,
            "type": {1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4", 16: "MAT4"}[width],
        }

        if bounds:
            result["min"] = [min(values[i::width]) for i in range(width)]
            result["max"] = [max(values[i::width]) for i in range(width)]

        index = len(self.document["accessors"])
        self.document["accessors"].append(result)
        return index

    def texture(self, reference):
        """沿 Texture2D 到 ImageAsset 的 UUID 依赖定位原始贴图并嵌入 GLB。"""
        uuid = expand_uuid(reference.get("__uuid__", ""))

        if not uuid:
            return None

        if uuid in self.images:
            return self.images[uuid]

        image_uuid = uuid.split("@")[0]
        texture_entry = self.source.assets.get(uuid, {})
        image_uuid = texture_entry.get("imageUuid", image_uuid)
        path = self.source.native.get(image_uuid)
        root, objects = self.source.asset(uuid)

        if root:
            candidates = []
            self.collect_uuids(root, candidates)

            for candidate in candidates:
                candidate_path = self.source.native.get(expand_uuid(candidate).split("@")[0])

                if candidate_path and candidate_path.suffix.lower() in (
                    ".png",
                    ".jpg",
                    ".jpeg",
                    ".webp",
                ):
                    path = candidate_path
                    break

        if path is None or path.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
            self.warnings.append(f"未转换贴图 {uuid}")
            return None

        image_data = path.read_bytes()
        mime = "image/png" if path.suffix.lower() in (".png", ".webp") else "image/jpeg"

        if path.suffix.lower() == ".webp":
            buffer = io.BytesIO()
            Image.open(path).save(buffer, format="PNG")
            image_data = buffer.getvalue()

        images = self.document.setdefault("images", [])
        images.append({"name": path.stem, "bufferView": self.view(image_data), "mimeType": mime})
        textures = self.document.setdefault("textures", [])
        index = len(textures)
        textures.append({"source": len(images) - 1})
        self.images[uuid] = index
        return index

    def collect_uuids(self, value, result):
        """递归收集资源依赖，避免把材质标量和节点引用误判为贴图。"""
        if isinstance(value, dict):
            if "__uuid__" in value:
                result.append(value["__uuid__"])

            for item in value.values():
                self.collect_uuids(item, result)

        elif isinstance(value, list):
            for item in value:
                self.collect_uuids(item, result)

    def material(self, reference):
        """映射常见 Cocos 主色与主纹理，原始自定义 shader 参数保留在 extras。"""
        uuid = expand_uuid(reference.get("__uuid__", ""))

        if uuid in self.materials:
            return self.materials[uuid]

        root, objects = self.source.asset(uuid)
        root = root or {}
        props = root.get("_props", [{}])
        props = props[0] if isinstance(props, list) and props else props
        props = props if isinstance(props, dict) else {}
        pbr = {
            "metallicFactor": props.get("metallic", 0),
            "roughnessFactor": props.get("roughness", 1),
        }
        result = {"name": root.get("_name", uuid), "pbrMetallicRoughness": pbr, "doubleSided": True}
        color = props.get("mainColor", props.get("albedo"))

        if isinstance(color, dict):
            if "C" in color:
                pbr["baseColorFactor"] = [value / 255 for value in color["C"]]
            elif "r" in color:
                pbr["baseColorFactor"] = [color.get(key, 255) / 255 for key in "rgba"]
            elif "x" in color:
                pbr["baseColorFactor"] = vector(color, 4, [1, 1, 1, 1])

        reference = props.get("mainTexture", props.get("albedoMap"))

        if isinstance(reference, dict):
            texture = self.texture(reference)

            if texture is not None:
                pbr["baseColorTexture"] = {"index": texture}

        if pbr.get("baseColorFactor", [1, 1, 1, 1])[3] < 1:
            result["alphaMode"] = "BLEND"

        result["extras"] = {"sourceUuid": uuid, "cocosProperties": props}
        index = len(self.document["materials"])
        self.document["materials"].append(result)
        self.materials[uuid] = index
        return index

    def mesh(self, reference, material_refs):
        """逐顶点展开交错缓冲，完整保留 glTF 支持的 UV、法线、颜色及权重。"""
        uuid = expand_uuid(reference["__uuid__"])
        root, objects = self.source.asset(uuid)

        if root is None:
            raise ValueError(f"缺少网格资源 {uuid}")

        data = self.source.binary(uuid, root)
        description = root["_struct"]
        primitives = []

        for primitive_index, primitive in enumerate(description["primitives"]):
            attributes = {}

            for bundle_index in primitive["vertexBundelIndices"]:
                bundle = description["vertexBundles"][bundle_index]
                offset = 0

                for attribute in bundle["attributes"]:
                    code, width = FORMATS[attribute["format"]]
                    size = struct.calcsize("<" + code) * width
                    semantic = ATTRIBUTES.get(attribute["name"])

                    if semantic:
                        values = []

                        for index in range(bundle["view"]["count"]):
                            position = (
                                bundle["view"]["offset"] + index * bundle["view"]["stride"] + offset
                            )
                            values.extend(struct.unpack_from("<" + code * width, data, position))

                        output_code = "H" if semantic == "JOINTS_0" else "f"

                        if semantic == "JOINTS_0":
                            joint_map_index = primitive.get("jointMapIndex")
                            joint_maps = description.get("jointMaps", [])

                            if joint_map_index is not None and joint_maps:
                                values = [
                                    joint_maps[joint_map_index][int(value)] for value in values
                                ]

                            values = [int(value) for value in values]

                        if semantic.startswith("TEXCOORD") and width > 2:
                            values = [value for i, value in enumerate(values) if i % width < 2]
                            width = 2

                        if semantic == "TANGENT":
                            for start in range(0, len(values), 4):
                                length = math.sqrt(
                                    sum(value * value for value in values[start : start + 3])
                                )

                                if length > 0:
                                    values[start : start + 3] = [
                                        value / length for value in values[start : start + 3]
                                    ]
                                else:
                                    values[start : start + 3] = [1, 0, 0]

                                values[start + 3] = -1 if values[start + 3] < 0 else 1

                        if code == "B" and attribute.get("isNormalized"):
                            values = [value / 255 for value in values]

                        attributes[semantic] = self.accessor(
                            values, width, output_code, semantic == "POSITION", 34962
                        )

                    offset += size

            output = {
                "attributes": attributes,
                "mode": {0: 0, 1: 1, 2: 2, 3: 3, 7: 4, 8: 5, 9: 6}.get(
                    primitive["primitiveMode"], 4
                ),
            }
            view = primitive.get("indexView")

            if view:
                code = {1: "B", 2: "H", 4: "I"}[view["stride"]]
                indices = struct.unpack_from("<" + str(view["count"]) + code, data, view["offset"])
                output["indices"] = self.accessor(indices, 1, code, target=34963)

            if material_refs:
                output["material"] = self.material(
                    material_refs[min(primitive_index, len(material_refs) - 1)]
                )

            primitives.append(output)

        index = len(self.document["meshes"])
        self.document["meshes"].append(
            {
                "name": root.get("_name", uuid),
                "primitives": primitives,
                "extras": {"sourceUuid": uuid},
            }
        )
        return index

    def add_node(self, node, objects, parent_path=""):
        """按原父子顺序恢复模型节点，保留几何轴转换与骨骼根姿态。"""
        name = node.get("_name", "Node")
        path = parent_path + "/" + name if parent_path else name
        output = {
            "name": name,
            "translation": vector(node.get("_lpos"), 3, [0, 0, 0]),
            "rotation": vector(node.get("_lrot"), 4, [0, 0, 0, 1]),
            "scale": vector(node.get("_lscale"), 3, [1, 1, 1]),
            "extras": {
                "cocosActive": node.get("_sourceActive", True),
                "cocosRendererEnabled": node.get("_sourceRendererEnabled", True),
                "exportVisible": node.get("_exportVisible", True),
            },
        }
        index = len(self.document["nodes"])
        self.document["nodes"].append(output)
        self.path_nodes[path] = index
        self.node_indices[id(node)] = index

        for reference in node.get("_components", []):
            component = self.source.deref(reference, objects)

            if component.get("__type__") == "cc.SkeletalAnimation":
                self.allowed_animations.update(
                    expand_uuid(clip["__uuid__"]) for clip in component.get("_clips", []) if clip
                )

            if component.get("__type__") in ("cc.MeshRenderer", "cc.SkinnedMeshRenderer"):
                if component.get("_mesh") and node.get("_exportVisible", True):
                    output["mesh"] = self.mesh(component["_mesh"], component.get("_materials", []))

                if component.get("_mesh") and not node.get("_exportVisible", True):
                    self.warnings.append(
                        f"按源可见性隐藏辅助或未启用几何 {path}；保留节点占位与源可见性参数"
                    )

                if component.get("_skeleton") and "mesh" in output:
                    self.pending_skins.append((index, component, objects, path))

        children = []

        for reference in node.get("_children", []):
            child = self.source.deref(reference, objects)
            children.append(self.add_node(child, objects, path))

        if children:
            output["children"] = children

        return index

    def bind_skins(self):
        """把 Cocos 骨骼路径与逆绑定矩阵连接到恢复后的真实骨骼节点。"""
        for node_index, component, objects, path in self.pending_skins:
            skeleton, skeleton_objects = self.source.asset(component["_skeleton"])
            root_reference = component.get("_skinningRoot", component.get("_rootBone"))
            root_node = self.source.deref(root_reference, objects)
            root_index = self.node_indices.get(id(root_node))
            root_path = next(
                (key for key, value in self.path_nodes.items() if value == root_index), ""
            )
            joints = []

            for joint in skeleton["_joints"]:
                candidate = root_path + ("/" + joint if joint else "")
                matches = [
                    value
                    for key, value in self.path_nodes.items()
                    if key == candidate or key.endswith("/" + joint)
                ]

                if not matches:
                    raise ValueError(f"骨骼路径无法匹配: {joint}")

                joints.append(matches[0])

            matrices = []

            for reference in skeleton["_bindposes"]:
                matrix = self.source.deref(reference, skeleton_objects)

                if isinstance(matrix, list):
                    matrices.extend(matrix[-16:])
                elif "m00" in matrix:
                    matrices.extend(matrix[f"m{i:02}"] for i in range(16))
                elif "m" in matrix:
                    matrices.extend(matrix["m"])
                else:
                    raise ValueError("不识别的骨骼逆绑定矩阵")

            skin = {"joints": joints, "inverseBindMatrices": self.accessor(matrices, 16)}

            if root_index is not None:
                skin["skeleton"] = root_index

            skins = self.document.setdefault("skins", [])
            original = self.document["nodes"][node_index]
            geometry = {
                "name": original["name"] + "_SkinnedGeometry",
                "mesh": original.pop("mesh"),
                "skin": len(skins),
            }
            self.document["scenes"][0]["nodes"].append(len(self.document["nodes"]))
            self.document["nodes"].append(geometry)
            skins.append(skin)

    def add_animations(self):
        """把原骨骼曲线转换为 glTF LINEAR 通道，UI 时间线不强行附到角色上。"""
        for uuid, objects, chunks in self.source.animations:
            if uuid not in self.allowed_animations:
                continue

            root = objects[0]
            exotic = self.source.deref(root.get("_exoticAnimation"), objects)

            if not exotic:
                continue

            animation = {
                "name": root["_name"],
                "samplers": [],
                "channels": [],
                "extras": {
                    "sourceUuid": uuid,
                    "duration": root["_duration"],
                    "wrapMode": root.get("wrapMode"),
                },
            }
            matched = []

            for reference in exotic.get("_nodeAnimations", []):
                node_animation = self.source.deref(reference, objects)
                path = node_animation["_path"]
                candidates = [
                    index
                    for key, index in self.path_nodes.items()
                    if key == path or key.endswith("/" + path)
                ]
                matched.append((node_animation, candidates))

            if not matched or not any(candidates for _, candidates in matched):
                continue

            for node_animation, candidates in matched:
                if not candidates:
                    self.warnings.append(f"原场景缺少动画目标节点 {node_animation['_path']}")
                    continue

                for source_key, target_key, width in (
                    ("_position", "translation", 3),
                    ("_rotation", "rotation", 4),
                    ("_scale", "scale", 3),
                ):
                    track = self.source.deref(node_animation.get(source_key), objects)

                    if not track:
                        continue

                    values_object = self.source.deref(track["values"], objects)

                    if values_object.get("_isQuantized"):
                        raise ValueError(f"动画使用了待支持的量化曲线: {uuid}")

                    times = typed_values(track["times"], chunks)
                    values = typed_values(values_object["_values"], chunks)

                    if len(values) != len(times) * width:
                        raise ValueError(f"动画曲线长度不匹配: {uuid}")

                    times, values = crop_track(
                        times, values, width, root["_duration"], target_key == "rotation"
                    )
                    sampler = {
                        "input": self.accessor(times, 1, bounds=True),
                        "output": self.accessor(values, width),
                        "interpolation": "LINEAR",
                    }
                    animation["channels"].append(
                        {
                            "sampler": len(animation["samplers"]),
                            "target": {"node": candidates[0], "path": target_key},
                        }
                    )
                    animation["samplers"].append(sampler)

            if animation["channels"]:
                self.document.setdefault("animations", []).append(animation)

    def save(self, path):
        """按 glTF 2.0 容器规范写出自包含文件，并返回清点信息。"""
        self.document["buffers"] = [{"byteLength": len(self.data)}]
        document = json.dumps(
            {key: value for key, value in self.document.items() if value != []},
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode()
        document += b" " * (-len(document) % 4)
        self.data.extend(b"\0" * (-len(self.data) % 4))
        total = 12 + 8 + len(document) + 8 + len(self.data)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(
            struct.pack("<4sII", b"glTF", 2, total)
            + struct.pack("<I4s", len(document), b"JSON")
            + document
            + struct.pack("<I4s", len(self.data), b"BIN\0")
            + self.data
        )
        return {
            "file": path.name,
            "bytes": total,
            "nodes": len(self.document["nodes"]),
            "meshes": len(self.document["meshes"]),
            "materials": len(self.document["materials"]),
            "skins": len(self.document.get("skins", [])),
            "animations": [
                {
                    "name": animation["name"],
                    "duration": animation["extras"]["duration"],
                    "channels": len(animation["channels"]),
                }
                for animation in self.document.get("animations", [])
            ],
            "warnings": sorted(set(self.warnings)),
        }


def export_models(index_path, unpacked, output):
    """逐预制体导出独立 GLB，任何缺失依赖均记入报告并使调用者可判断完整性。"""
    source = Source(index_path, unpacked)
    report = {"models": [], "failures": [], "sourceAnimations": len(source.animations)}
    exported_meshes = set()

    for uuid, entry in sorted(source.assets.items()):
        objects = entry["objects"]
        root = objects[0]

        if root.get("__type__") != "cc.Prefab":
            continue

        name = root.get("_name", uuid)
        glb = Glb(source, name)

        try:
            node = source.deref(root.get("data"), objects)
            glb.document["scenes"][0]["nodes"] = [glb.add_node(node, objects)]
            glb.bind_skins()
            glb.add_animations()

            if not glb.document["meshes"]:
                continue

            category = entry.get("category") or (
                "characters" if glb.document.get("skins") else "props"
            )
            relative = (
                Path("models") / category / (safe_name(name) + "__" + safe_name(uuid[:14]) + ".glb")
            )
            item = glb.save(output / relative)
            item.update(
                {
                    "file": relative.as_posix(),
                    "category": category,
                    "source": entry.get("provenance", {"kind": "prefab", "uuid": uuid}),
                }
            )
            item.update({"name": name, "uuid": uuid})
            report["models"].append(item)
            exported_meshes.update(mesh["extras"]["sourceUuid"] for mesh in glb.document["meshes"])

        except (ValueError, KeyError, TypeError, struct.error, IndexError) as error:
            report["failures"].append({"name": name, "uuid": uuid, "error": str(error)})

    for uuid, entry in sorted(source.assets.items()):
        root = entry["objects"][0]

        if root.get("__type__") != "cc.Mesh" or uuid in exported_meshes:
            continue

        name = root.get("_name") or "unreferenced_" + uuid
        glb = Glb(source, name)
        glb.document["meshes"] = []
        material_refs = [{"__uuid__": value} for value in entry.get("materialHints", [])]
        mesh_index = glb.mesh({"__uuid__": uuid}, material_refs)
        glb.document["nodes"] = [{"name": name, "mesh": mesh_index}]
        glb.document["scenes"][0]["nodes"] = [0]
        glb.warnings.append(
            "源场景未启用该网格，独立保留几何与原材质"
            if material_refs
            else "源包未发现该网格的场景节点或预制体引用，保留几何并使用 glTF 默认材质"
        )
        relative = Path("models/unreferenced-meshes") / (safe_name(name) + ".glb")
        item = glb.save(output / relative)
        item.update(
            {
                "name": entry.get("nodeNameHint") or name,
                "uuid": uuid,
                "file": relative.as_posix(),
                "category": "unreferenced-meshes",
                "source": {"kind": "unreferenced-mesh", "uuid": uuid},
            }
        )
        report["models"].append(item)

    output.mkdir(parents=True, exist_ok=True)
    (output / "catalog.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    return report


def main():
    """接收可复现的输入目录，将可复用资源写入独立素材库。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", type=Path, required=True)
    parser.add_argument("--unpacked", type=Path, default=Path("temp/rok-pa-unpacked"))
    parser.add_argument("--output", type=Path, default=Path("asset-library/rok-refugee-20261110"))
    arguments = parser.parse_args()
    report = export_models(arguments.index, arguments.unpacked, arguments.output)
    print(
        json.dumps(
            {"models": len(report["models"]), "failures": report["failures"]}, ensure_ascii=False
        )
    )


if __name__ == "__main__":
    main()
