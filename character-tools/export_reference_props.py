"""从第三店与第十三店的有效 Animator 独立烘焙设施姿态，不复用首店世界坐标。"""

from __future__ import annotations

import argparse
import ast
import bisect
import hashlib
import json
import math
from pathlib import Path
import struct
import zlib

import numpy as np
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "work/base-res/assets/bin/Data"


def shared_decoders():
    """只加载唯一曲线解码定义，避免执行角色导出器的顶层资产写入流程。"""
    source = Path(__file__).with_name("export_characters.py").read_text()
    tree = ast.parse(source)
    selected = {"vec", "mat", "decode_clip"}
    module = ast.Module(
        body=[
            node
            for node in tree.body
            if isinstance(node, ast.FunctionDef) and node.name in selected
        ],
        type_ignores=[],
    )
    namespace = {"np": np, "math": math, "struct": struct, "bisect": bisect}
    exec(compile(module, "export_characters.py:shared-definitions", "exec"), namespace)
    return namespace["vec"], namespace["mat"], namespace["decode_clip"]


vec, mat, decode_clip = shared_decoders()


class PropExporter:
    """隔离每张场景的原资源、世界矩阵、材质和动画缓存，防止跨关卡串用坐标。"""

    def __init__(self, number, level):
        """加载当前关卡模型清单与原 Unity 资产，实际站点 ID 来自同店规则定义。"""
        self.number = number
        self.level = level
        self.output = ROOT / f"cocos-first/assets/resources/mm/store{number:02d}"
        self.env = UnityPy.Environment()
        self.env.path = str(DATA)
        self.asset = self.env.load_file(str(DATA / f"level{level}"))
        self.files = {self.asset.name.rsplit("/", 1)[-1]: self.asset}
        self.nodes = {}
        self.go_to_transform = {}
        self.worlds = {}
        self.materials = {}
        self.textures = {}
        self.clips = {}
        self.items = []
        self.evidence = []
        scene = json.loads((self.output / "scene.json").read_text())
        self.visible = {node["name"].lstrip("/"): node for node in scene["nodes"]}
        definition = json.loads((self.output / "level-definition.json").read_text())
        self.stations = {
            station["sourcePath"].lstrip("/"): station
            for station in definition["stations"]
            if station["kind"] not in {"cashier", "shelf"}
        }
        for obj in self.asset.objects.values():
            if obj.type.name not in {"Transform", "RectTransform"}:
                continue
            transform = obj.read_typetree()
            go_id = transform["m_GameObject"]["m_PathID"]
            go = self.asset.objects[go_id].read_typetree()
            self.go_to_transform[go_id] = obj.path_id
            self.nodes[obj.path_id] = {
                "name": go["m_Name"],
                "parent": transform["m_Father"]["m_PathID"],
                "pos": vec(transform["m_LocalPosition"]),
                "rot": vec(transform["m_LocalRotation"]),
                "scale": vec(transform["m_LocalScale"]),
                "children": [child["m_PathID"] for child in transform["m_Children"]],
                "go": go,
            }

    def readref(self, reference, asset):
        """按原 PPtr 加载内外部资产；不存在的引用必须报错，不能回退到另一店。"""
        if not reference["m_PathID"]:
            return None
        if not reference["m_FileID"]:
            return asset.objects[reference["m_PathID"]]
        name = asset.externals[reference["m_FileID"] - 1].path.rsplit("/", 1)[-1]
        if name not in self.files:
            source = DATA / name
            if not source.exists():
                source = DATA / (name + ".split0")
            self.files[name] = self.env.load_file(str(source))
        return self.files[name].objects[reference["m_PathID"]]

    def world(self, transform_id):
        """递归合成原父子世界矩阵，烘焙时保留根节点的旋转、缩放与偏移。"""
        if not transform_id:
            return np.eye(4)
        if transform_id not in self.worlds:
            node = self.nodes[transform_id]
            self.worlds[transform_id] = self.world(node["parent"]) @ mat(
                node["pos"], node["rot"], node["scale"]
            )
        return self.worlds[transform_id]

    def path(self, transform_id):
        """由真实父子链生成渲染器绑定路径，不根据当前 Cocos 名称猜测源对象。"""
        node = self.nodes[transform_id]
        parent = self.path(node["parent"]) + "/" if node["parent"] else ""
        return parent + node["name"]

    def material(self, obj):
        """保留原材质、纹理、颜色与 UV 参数，纹理按原字节解码为独立 PNG。"""
        key = obj.assets_file.name.rsplit("/", 1)[-1] + ":" + str(obj.path_id)
        if key in self.materials:
            return key
        data = obj.read_typetree()
        properties = data["m_SavedProperties"]
        result = {
            "name": data["m_Name"],
            "colors": dict(properties["m_Colors"]),
            "floats": dict(properties["m_Floats"]),
            "textures": {},
        }
        for name, value in properties["m_TexEnvs"]:
            texture = self.readref(value["m_Texture"], obj.assets_file)
            if texture is None:
                continue
            identity = texture.assets_file.name.rsplit("/", 1)[-1] + ":" + str(texture.path_id)
            if identity not in self.textures:
                filename = f"prop-texture-{len(self.textures)}.png"
                texture.read().image.save(self.output / filename)
                self.textures[identity] = filename
            result["textures"][name] = {
                "file": self.textures[identity],
                "scale": vec(value["m_Scale"]),
                "offset": vec(value["m_Offset"]),
            }
        self.materials[key] = result
        return key

    def subtree(self, root):
        """按原层级遍历设施，并为 Animator 相对路径建立绑定哈希。"""
        ids, paths = [], {}

        def visit(identity, relative):
            """排除升级装饰，避免一个原设施的多个皮肤同时生成重复网格。"""
            node = self.nodes[identity]
            if node["name"] in {"UpgradeZone", "Decors"}:
                return
            ids.append(identity)
            parts = relative.split("/")
            for index in range(len(parts)):
                paths[zlib.crc32("/".join(parts[index:]).encode())] = identity
            for child in node["children"]:
                visit(child, (relative + "/" + self.nodes[child]["name"]).strip("/"))

        visit(root, "")
        return ids, paths

    def renderer(self, obj, transform_id, animated, ids):
        """仅输出受当前动画影响且属于已保存场景的有效原渲染器。"""
        path = self.path(transform_id)
        if path not in self.visible:
            return None
        data = obj.read_typetree()
        if not data["m_Enabled"]:
            return None
        skinned = obj.type.name == "SkinnedMeshRenderer"
        if skinned:
            if not any(bone["m_PathID"] for bone in data["m_Bones"]):
                return None
            mesh_obj = self.readref(data["m_Mesh"], obj.assets_file)
        else:
            ancestor = transform_id
            while ancestor in ids and ancestor not in animated:
                ancestor = self.nodes[ancestor]["parent"]
            if ancestor not in animated:
                return None
            mesh_filter = next(
                self.asset.objects[component["component"]["m_PathID"]]
                for component in self.nodes[transform_id]["go"]["m_Component"]
                if self.asset.objects[component["component"]["m_PathID"]].type.name == "MeshFilter"
            )
            mesh_obj = self.readref(mesh_filter.read_typetree()["m_Mesh"], self.asset)
        mesh_data = mesh_obj.read()
        mesh = MeshHandler(mesh_data)
        mesh.process()
        vertices = np.asarray(mesh.m_Vertices)
        weights = np.asarray(mesh.m_BoneWeights) if skinned else np.empty((0,))
        if weights.ndim == 2 and weights.size:
            joints = np.asarray(mesh.m_BoneIndices, dtype=int)
            weights[:, -1] = np.where(
                weights[:, -1] < 0, 1 - weights[:, :-1].sum(1), weights[:, -1]
            )
        else:
            weights = np.zeros((len(vertices), 4))
            weights[:, 0] = 1
            joints = np.zeros_like(weights, dtype=int)
        bindposes = (
            np.array(
                [
                    [
                        [getattr(matrix, f"e{row}{column}") for column in range(4)]
                        for row in range(4)
                    ]
                    for matrix in mesh_data.m_BindPose
                ]
            )
            if skinned
            else np.array([np.eye(4)])
        )
        return {
            "sourceRendererId": obj.path_id,
            "sourceTransformId": transform_id,
            "sourcePath": path,
            "name": mesh_data.m_Name,
            "uv": np.asarray(mesh.m_UV0).flatten().tolist(),
            "submeshes": [
                np.array(triangles)[:, ::-1].flatten().tolist()
                for triangles in mesh.get_triangles()
            ],
            "defaultVisible": self.visible[path].get("extras", {}).get("runtimeVisible", True),
            "materials": [
                self.material(self.readref(value, obj.assets_file)) for value in data["m_Materials"]
            ],
            "vertices": np.c_[vertices, np.ones(len(vertices))],
            "normals": np.asarray(mesh.m_Normals)[:, :3],
            "weights": weights,
            "joints": joints,
            "bindposes": bindposes,
            "bones": [bone["m_PathID"] for bone in data["m_Bones"]] if skinned else [transform_id],
        }

    def native_states(self, controller, clip_names):
        """保留实际 Animator 的布尔条件、退出时间、状态速度和过渡，不按片段名称推测动作。"""
        names = dict(controller["m_TOS"])
        machines = controller["m_Controller"]["m_StateMachineArray"]
        if len(machines) != 1:
            raise ValueError("存在尚未核对的多层原 Animator")
        machine = machines[0]["data"]
        if machine["m_AnyStateTransitionConstantArray"]:
            raise ValueError("存在尚未核对的原 Animator 全局过渡")
        states = []
        for wrapped in machine["m_StateConstantArray"]:
            state = wrapped["data"]
            if state["m_SpeedParamID"] or state["m_Mirror"] or state["m_CycleOffset"]:
                raise ValueError("存在尚未核对的原 Animator 状态速度或偏移参数")
            clip_indices = [
                node["data"]["m_ClipID"]
                for tree in state["m_BlendTreeConstantArray"]
                for node in tree["data"]["m_NodeArray"]
            ]
            if len(clip_indices) > 1:
                raise ValueError("存在尚未核对的原 Animator 混合树")
            transitions = []
            for wrapped_transition in state["m_TransitionConstantArray"]:
                transition = wrapped_transition["data"]
                if transition["m_InterruptionSource"] or transition["m_TransitionOffset"]:
                    raise ValueError("存在尚未核对的原 Animator 可打断过渡或目标偏移")
                conditions = [
                    {
                        "parameter": names.get(condition["data"]["m_EventID"], ""),
                        "mode": condition["data"]["m_ConditionMode"],
                    }
                    for condition in transition["m_ConditionConstantArray"]
                ]
                if any(
                    condition["parameter"] != "isInProduction" or condition["mode"] not in (1, 2)
                    for condition in conditions
                ):
                    raise ValueError("存在尚未核对的原 Animator 条件")
                transitions.append(
                    {
                        "to": transition["m_DestinationState"],
                        "duration": transition["m_TransitionDuration"],
                        "fixedDuration": transition["m_HasFixedDuration"],
                        "hasExitTime": transition["m_HasExitTime"],
                        "exitTime": transition["m_ExitTime"],
                        "conditions": conditions,
                    }
                )
            states.append(
                {
                    "name": names[state["m_NameID"]],
                    "clip": clip_names[clip_indices[0]] if clip_indices else None,
                    "speed": state["m_Speed"],
                    "loop": state["m_Loop"],
                    "transitions": transitions,
                }
            )
        return {"initialState": machine["m_DefaultState"], "states": states}

    def bake(self, ids, paths, renderers, names):
        """把同店骨骼与刚体曲线烘焙为世界顶点，保持原片段时长和可追溯轨道。"""
        topology = [
            {
                key: value
                for key, value in renderer.items()
                if key not in {"vertices", "normals", "weights", "joints", "bindposes", "bones"}
            }
            for renderer in renderers
        ]
        result, evidence = {}, []
        for name in names:
            clip = self.clips[name]
            tracks = [
                (paths[track["hash"]], track) for track in clip["tracks"] if track["hash"] in paths
            ]
            unresolved = [track["hash"] for track in clip["tracks"] if track["hash"] not in paths]
            indices = sorted(
                {
                    min(len(clip["times"]) - 1, round(index * 1.5))
                    for index in range(int(clip["duration"] * 20) + 1)
                }
            )
            if indices[-1] != len(clip["times"]) - 1:
                indices.append(len(clip["times"]) - 1)
            frames = []
            for frame in indices:
                states = {
                    identity: {key: self.nodes[identity][key] for key in ("pos", "rot", "scale")}
                    for identity in ids
                }
                for identity, track in tracks:
                    if track["property"] not in {"pos", "rot", "scale"}:
                        raise ValueError("存在尚未核对的原 Transform 曲线类型")
                    states[identity][track["property"]] = track["values"][frame]
                worlds = {}
                for identity in ids:
                    node, state = self.nodes[identity], states[identity]
                    parent = worlds.get(node["parent"])
                    if parent is None:
                        parent = self.world(node["parent"])
                    worlds[identity] = parent @ mat(state["pos"], state["rot"], state["scale"])
                meshes = []
                for index, renderer in enumerate(renderers):
                    bones = np.stack(
                        [
                            (worlds[bone] if bone in worlds else self.world(bone)) @ pose
                            for bone, pose in zip(renderer["bones"], renderer["bindposes"])
                        ]
                    )
                    skin = (bones[renderer["joints"]] * renderer["weights"][:, :, None, None]).sum(
                        1
                    )
                    vertices = np.einsum("nij,nj->ni", skin, renderer["vertices"])[:, :3]
                    vertices[:, 2] *= -1
                    if "normals" not in topology[index]:
                        normals = np.einsum("nij,nj->ni", skin[:, :3, :3], renderer["normals"])
                        normals[:, 2] *= -1
                        normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-9)
                        topology[index]["normals"] = np.round(normals, 5).flatten().tolist()
                    meshes.append(np.round(vertices, 3).flatten().tolist())
                frames.append(meshes)
            result[name] = {
                "duration": clip["duration"],
                "fps": 20,
                "times": [round(clip["times"][index], 5) for index in indices],
                "frames": frames,
            }
            evidence.append(
                {
                    "clip": name,
                    "duration": clip["duration"],
                    "matchedTracks": len(tracks),
                    "totalTracks": len(clip["tracks"]),
                    "unresolvedHashes": unresolved,
                }
            )
        return topology, result, evidence

    def export(self):
        """仅处理本店有效设施根 Animator，并写出独立姿态资产与来源核对报告。"""
        for obj in self.asset.objects.values():
            if obj.type.name != "Animator":
                continue
            animator = obj.read_typetree()
            root = self.go_to_transform[animator["m_GameObject"]["m_PathID"]]
            path = self.path(root)
            if path not in self.stations:
                continue
            controller_obj = self.readref(animator["m_Controller"], obj.assets_file)
            if controller_obj is None:
                continue
            controller = controller_obj.read_typetree()
            names = []
            for reference in controller["m_AnimationClips"]:
                clip_obj = self.readref(reference, controller_obj.assets_file)
                clip = clip_obj.read_typetree()
                name = clip["m_Name"]
                if name not in self.clips:
                    self.clips[name] = decode_clip(clip)
                names.append(name)
            ids, paths = self.subtree(root)
            animated = {
                paths[track["hash"]]
                for name in names
                for track in self.clips[name]["tracks"]
                if track["hash"] in paths
            }
            renderers = []
            for identity in ids:
                for component in self.nodes[identity]["go"]["m_Component"]:
                    candidate = self.asset.objects[component["component"]["m_PathID"]]
                    if candidate.type.name in {"MeshRenderer", "SkinnedMeshRenderer"}:
                        renderer = self.renderer(candidate, identity, animated, ids)
                        if renderer:
                            renderers.append(renderer)
            if not renderers:
                raise ValueError(f"原有效 Animator 没有可见网格：{path}")
            topology, clips, evidence = self.bake(ids, paths, renderers, names)
            native = self.native_states(controller, names)
            for state in native["states"]:
                if state["clip"]:
                    clips[state["clip"]]["loop"] = state["loop"]
            station = self.stations[path]
            item = {
                "name": self.nodes[root]["name"],
                "stationId": station["id"],
                "sourceAnimatorId": obj.path_id,
                "sourceTransformId": root,
                "sourcePath": path,
                "nativeAnimator": native,
                "topology": topology,
                "clips": clips,
            }
            self.items.append(item)
            self.evidence.append(
                {
                    "stationId": station["id"],
                    "sourceAnimatorId": obj.path_id,
                    "sourcePath": path,
                    "nativeAnimator": native,
                    "clips": evidence,
                    "renderers": [renderer["sourceRendererId"] for renderer in renderers],
                }
            )
            print(self.number, item["name"], len(renderers), names, flush=True)
        output = {
            "coordinateSystem": "同店 Unity 世界顶点，反转 Z；运行时只施加作者差量",
            "items": self.items,
            "materials": self.materials,
        }
        (self.output / "props.json").write_text(json.dumps(output, separators=(",", ":")))
        audit = ROOT / "fidelity-audit/reference-stores"
        audit.mkdir(parents=True, exist_ok=True)
        original = DATA / f"level{self.level}"
        files = [original] if original.exists() else sorted(DATA.glob(original.name + ".split*"))
        report = {
            "scene": f"level{self.level}",
            "sceneSHA256": hashlib.sha256(
                b"".join(file.read_bytes() for file in files)
            ).hexdigest(),
            "items": self.evidence,
            "boundaries": [
                "只包含原有效设施根 Animator；未默认开启升级装饰 Animator",
                "粒子与着色器顶点动画不伪装成骨骼动作",
                "混合权重沿用现有 PosePlayback 平滑曲线，尚未逐帧比对原 Animator 底层混合权重",
            ],
        }
        (audit / f"store{self.number:02d}-prop-animation-evidence.json").write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + "\n"
        )
        return {
            "store": self.number,
            "items": len(self.items),
            "bytes": (self.output / "props.json").stat().st_size,
        }


def main():
    """默认导出两店；显式选择仅用于重跑单个已核对的数据集。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store", type=int, choices=[3, 13])
    args = parser.parse_args()
    for number, level in ((3, 3), (13, 18)):
        if args.store is None or args.store == number:
            print(json.dumps(PropExporter(number, level).export()), flush=True)


if __name__ == "__main__":
    main()
