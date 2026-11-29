"""按原 sceneType 分支导出纸箱、活动篮及纸箱封盖骨骼动画，保留真实收银挂点。"""

from pathlib import Path
import json
import math
import zlib

import numpy as np

# 仅复用角色导出器的定义区域，禁止执行其生成角色资源的顶层入口。
helper_path = Path(__file__).with_name("export_characters.py")
helper_source = helper_path.read_text()
marker = "\nclips = ["
if marker not in helper_source:
    raise RuntimeError("角色导出器的定义边界已变更，拒绝执行整个资源导出入口")
exec(compile(helper_source.split(marker, 1)[0], str(helper_path), "exec"))
g = e.load_file(str(D / "sharedassets1.assets.split0"))
B = np.diag([1, 1, -1, 1])
cacheworld = {}


def transform(af, tid):
    """读取原 Transform，供预制体和收银挂点的完整父链计算使用。"""
    return af.objects[tid].read_typetree()


def world(af, tid, overrides=None, memo=None):
    """合成完整原父链；动画采样只替换指定局部轨道，不更改预制体原根。"""
    if not tid:
        return np.eye(4)
    memo = cacheworld if overrides is None else memo
    key = (af.name, tid)
    if key not in memo:
        tree = transform(af, tid)
        state = {
            "pos": vec(tree["m_LocalPosition"]),
            "rot": vec(tree["m_LocalRotation"]),
            "scale": vec(tree["m_LocalScale"]),
            **((overrides or {}).get(tid, {})),
        }
        memo[key] = world(af, tree["m_Father"]["m_PathID"], overrides, memo) @ mat(
            state["pos"], state["rot"], state["scale"]
        )
    return memo[key]


def go_transform(af, gid):
    """按原 GameObject 的组件取得 Transform，不依靠场景数组顺序。"""
    go = af.objects[gid].read_typetree()
    return next(
        item["component"]["m_PathID"]
        for item in go["m_Component"]
        if af.objects[item["component"]["m_PathID"]].type.name == "Transform"
    )


def convert_slot(af, tid, relative=None):
    """保留原槽位位置和偏航角，并统一反射 Unity 的 Z 轴。"""
    matrix = world(af, tid)
    if relative:
        matrix = np.linalg.inv(world(af, relative)) @ matrix
    matrix = B @ matrix @ B
    return {
        "sourceTransformId": tid,
        "position": np.round(matrix[:3, 3], 6).tolist(),
        "yaw": round(math.atan2(matrix[0, 2], matrix[0, 0]) * 180 / math.pi, 6),
    }


def subtree(gid):
    """遍历包装状态子树，纸箱开放状态保留真实蒙皮渲染器与骨骼路径。"""
    result = []

    def visit(tid, parent_path):
        """收集相对于动画根的节点路径，用于匹配 IL2CPP 动画路径哈希。"""
        tree = transform(g, tid)
        go = g.objects[tree["m_GameObject"]["m_PathID"]].read_typetree()
        path = (parent_path + "/" + go["m_Name"]).strip("/")
        result.append((tid, path, go))
        for child in tree["m_Children"]:
            visit(child["m_PathID"], path)

    visit(go_transform(g, gid), "")
    return result


def export_state(gid, root_tid):
    """导出每个原渲染器的真实网格和材质，普通静态网格及纸箱蒙皮分别计算。"""
    parts = []
    inverse = np.linalg.inv(world(g, root_tid))
    for tid, path, go in subtree(gid):
        components = [g.objects[item["component"]["m_PathID"]] for item in go["m_Component"]]
        for renderer in components:
            if renderer.type.name not in ["MeshRenderer", "SkinnedMeshRenderer"]:
                continue
            rd = renderer.read_typetree()
            if renderer.type.name == "SkinnedMeshRenderer":
                mesh = readref(rd["m_Mesh"], g)
            else:
                mf = next(item for item in components if item.type.name == "MeshFilter")
                mesh = readref(mf.read_typetree()["m_Mesh"], g)
            decoded = mesh.read()
            handler = MeshHandler(decoded)
            handler.process()
            vertices = np.c_[handler.m_Vertices, np.ones(len(handler.m_Vertices))]
            normals = np.array(handler.m_Normals)
            if renderer.type.name == "SkinnedMeshRenderer":
                skin = skin_matrices(rd, decoded, handler, inverse, {}, {})
                positions = np.einsum("nij,nj->ni", skin, vertices)[:, :3]
                normals = np.einsum("nij,nj->ni", skin[:, :3, :3], normals)
            else:
                matrix = inverse @ world(g, tid)
                positions = (matrix @ vertices.T).T[:, :3]
                normals = (matrix[:3, :3] @ normals.T).T
            positions[:, 2] *= -1
            normals[:, 2] *= -1
            normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-9)
            uv = np.array(handler.m_UV0)
            uv[:, 1] = 1 - uv[:, 1]
            materials = [readref(ref, g) for ref in rd["m_Materials"]]
            for index, triangles in enumerate(handler.get_triangles()):
                material = materials[min(index, len(materials) - 1)]
                parts.append(
                    {
                        "sourceMeshId": mesh.path_id,
                        "sourceRendererId": renderer.path_id,
                        "sourceTransformId": tid,
                        "sourcePath": path,
                        "material": material.assets_file.name.split("/")[-1]
                        + ":"
                        + str(material.path_id),
                        "positions": np.round(positions, 6).flatten().tolist(),
                        "normals": np.round(normals, 6).flatten().tolist(),
                        "uvs": uv.flatten().tolist(),
                        "indices": np.array(triangles)[:, ::-1].flatten().tolist(),
                    }
                )
    return {
        "sourceGameObjectId": gid,
        "sourceName": g.objects[gid].read_typetree()["m_Name"],
        "parts": parts,
    }


def skin_matrices(renderer, mesh, handler, inverse, overrides, memo):
    """用原 bindpose、权重和当前骨骼世界矩阵蒙皮，禁止用假盒盖旋转代替原动画。"""
    bindposes = np.array(
        [
            [[getattr(pose, f"e{i}{j}") for j in range(4)] for i in range(4)]
            for pose in mesh.m_BindPose
        ]
    )
    matrices = np.stack(
        [
            inverse @ world(g, bone["m_PathID"], overrides, memo) @ pose
            for bone, pose in zip(renderer["m_Bones"], bindposes)
        ]
    )
    joints = np.array(handler.m_BoneIndices, dtype=int)
    # 原纸箱每顶点仅一根骨骼，Unity 不另存权重通道；其隐式权重必须为一。
    weights = (
        np.ones_like(joints, dtype=float)
        if handler.m_BoneWeights is None
        else np.array(handler.m_BoneWeights)
    )
    if weights.shape[1] >= 4:
        weights[:, 3] = np.where(weights[:, 3] < 0, 1 - weights[:, :3].sum(axis=1), weights[:, 3])
    return (matrices[joints] * weights[:, :, None, None]).sum(axis=1)


def export_box_animation(clip_id, root_tid):
    """烘焙原纸箱开放和封盖片段，保留真实时间戳、法线与最终不循环的封盖端点。"""
    clip = decode_clip(g.objects[clip_id].read_typetree())
    nodes = subtree(3354)
    paths = {}
    for tid, path, _ in nodes:
        segments = path.split("/")
        for start in range(len(segments)):
            paths[zlib.crc32("/".join(segments[start:]).encode())] = tid
    missing = [track["hash"] for track in clip["tracks"] if track["hash"] not in paths]
    if missing:
        raise ValueError(f"原纸箱动画存在未匹配骨骼：{missing}")
    renderer = g.objects[9326].read_typetree()
    mesh = readref(renderer["m_Mesh"], g).read()
    handler = MeshHandler(mesh)
    handler.process()
    inverse = np.linalg.inv(world(g, root_tid))
    vertices = np.c_[handler.m_Vertices, np.ones(len(handler.m_Vertices))]
    normals = np.array(handler.m_Normals)
    frames = []
    normal_frames = []
    for frame in range(len(clip["times"])):
        overrides = {}
        for track in clip["tracks"]:
            overrides.setdefault(paths[track["hash"]], {})[track["property"]] = track["values"][
                frame
            ]
        skin = skin_matrices(renderer, mesh, handler, inverse, overrides, {})
        positions = np.einsum("nij,nj->ni", skin, vertices)[:, :3]
        normal = np.einsum("nij,nj->ni", skin[:, :3, :3], normals)
        positions[:, 2] *= -1
        normal[:, 2] *= -1
        normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-9)
        frames.append(np.round(positions, 6).flatten().tolist())
        normal_frames.append(np.round(normal, 6).flatten().tolist())
    return {
        "sourceClipId": clip_id,
        "sourceName": clip["name"],
        "sourceAnimatorId": 9316,
        "sourceControllerId": 1188,
        "duration": clip["duration"],
        "times": clip["times"],
        "frames": frames,
        "normalFrames": normal_frames,
        "loop": clip_id == 1077,
        "matchedTracks": len(clip["tracks"]),
        "unmatchedTracks": missing,
    }


box_root = go_transform(g, 4059)
basket_root = go_transform(g, 4060)
box_animations = {
    "opened": export_box_animation(1077, box_root),
    "closing": export_box_animation(1063, box_root),
}
box = {
    "sourcePrefab": "sharedassets1.assets:24370 BoxController PackagingBox",
    "states": {"open": export_state(3354, box_root), "closed": export_state(6539, box_root)},
    "animations": box_animations,
    "inputSlots": [convert_slot(g, tid, box_root) for tid in [8532, 8314, 8578, 8943]],
}
# 开放片段的首帧是原 Animator 的默认姿态，避免直接使用导入骨骼编辑姿态。
box["states"]["open"]["parts"][0]["positions"] = box_animations["opened"]["frames"][0]
box["states"]["open"]["parts"][0]["normals"] = box_animations["opened"]["normalFrames"][0]
basket = {
    "sourcePrefab": "sharedassets1.assets:24371 BoxController PackagingBasket",
    "states": {"open": export_state(2734, basket_root), "closed": export_state(5826, basket_root)},
    "animations": {},
    "inputSlots": [convert_slot(g, tid, basket_root) for tid in [8533, 8315, 8579, 8944]],
}
payload = {
    "sourceVersion": "My Mini Mart 1.89.5",
    "coordinateSystem": "right-handed Y-up; Unity Z and winding reflected; UV flipped once",
    **box,
    "packageSelection": {"defaultVariant": "box", "sceneTypeOverrides": {"4": "basket"}},
    "variants": {"box": box, "basket": basket},
    "selectionEvidence": (
        "MatCustomer.Awake 0x20256b8 and GameManager.GetPooledBox 0x1f34938: "
        "sceneType==4 uses boxValPrefab, otherwise boxPrefab"
    ),
    "cashiers": {"cashierA": convert_slot(f, 14500), "cashierB": convert_slot(f, 15202)},
    "cashSlot": convert_slot(f, 10755, 13226),
}
p = ROOT / "cocos-first/assets/resources/mm/characters/checkout.json"
p.write_text(json.dumps(payload, separators=(",", ":")))
(ROOT / "character-export/checkout-assets.json").write_text(json.dumps(payload, indent=2))
print(
    json.dumps(
        {
            key: {
                "source": variant["sourcePrefab"],
                "meshes": {
                    state: [part["sourceMeshId"] for part in data["parts"]]
                    for state, data in variant["states"].items()
                },
            }
            for key, variant in payload["variants"].items()
        },
        indent=2,
    )
)
