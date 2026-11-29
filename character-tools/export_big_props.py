"""按 Big_Store_1 原生产设施控制器导出世界姿态，普通首店资源保持不变。"""

from pathlib import Path
import json, struct, zlib, math, bisect
import numpy as np
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler

# 复用角色导出器的曲线解码定义，截取数据导出主循环之前的定义区。
helper_path = Path(__file__).with_name("export_characters.py")
helper = helper_path.read_text().split("\nclips = [", 1)[0]
exec(compile(helper, str(helper_path), "exec"))
f = e.load_file(str(D / "level21"))
OUT = ROOT / "cocos-first/assets/resources/mm/big-store1"
OUT.mkdir(parents=True, exist_ok=True)
AUDIT = ROOT / "fidelity-audit/mobile-first-level/render"
AUDIT.mkdir(parents=True, exist_ok=True)
clips = {}
runtime_visibility = {
    node["name"]: node.get("extras", {}).get("runtimeVisible", True)
    for node in json.loads((OUT / "scene.json").read_text())["nodes"]
}
business = json.loads((AUDIT.parent / "scene21-business-components.json").read_text())
station_by_path = {
    row["path"].lstrip("/"): row for row in business if row["class"].startswith("Factory")
}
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


def slot_pose(matrix):
    """将车厢槽位的原世界矩阵反射到渲染坐标，保留随车骨骼动作的旋转和缩放。"""
    scale = np.linalg.norm(matrix[:3, :3], axis=0)
    rotation = matrix[:3, :3] / scale
    reflection = np.diag([1, 1, -1])
    r = reflection @ rotation @ reflection
    k = (
        np.array(
            [
                [
                    r[0, 0] - r[1, 1] - r[2, 2],
                    r[0, 1] + r[1, 0],
                    r[0, 2] + r[2, 0],
                    r[2, 1] - r[1, 2],
                ],
                [
                    r[0, 1] + r[1, 0],
                    r[1, 1] - r[0, 0] - r[2, 2],
                    r[1, 2] + r[2, 1],
                    r[0, 2] - r[2, 0],
                ],
                [
                    r[0, 2] + r[2, 0],
                    r[1, 2] + r[2, 1],
                    r[2, 2] - r[0, 0] - r[1, 1],
                    r[1, 0] - r[0, 1],
                ],
                [r[2, 1] - r[1, 2], r[0, 2] - r[2, 0], r[1, 0] - r[0, 1], np.trace(r)],
            ]
        )
        / 3
    )
    values, vectors = np.linalg.eigh(k)
    quaternion = vectors[:, np.argmax(values)]
    if quaternion[3] < 0:
        quaternion = -quaternion
    return {
        "position": [float(matrix[0, 3]), float(matrix[1, 3]), float(-matrix[2, 3])],
        "rotation": np.round(quaternion, 7).tolist(),
        "scale": np.round(scale, 7).tolist(),
    }


def cargo_idle_clip(root, clip, slot_ids):
    """保留旧 Animator 的空闲货槽动画；原初始化只替换车身 Animator，不移动旧货槽父级。"""
    cargo_ids = []
    cargo_paths = {}

    def collect(tid, path):
        """只索引旧车骨架，避免新旧同名 Rig 路径互相覆盖。"""
        node = allnodes[tid]
        if node["name"] == "pickupTruck_new":
            return
        cargo_ids.append(tid)
        parts = path.split("/")
        for start in range(len(parts)):
            cargo_paths[zlib.crc32("/".join(parts[start:]).encode())] = tid
        for child in node["children"]:
            collect(child, (path + "/" + allnodes[child]["name"]).strip("/"))

    collect(root, "")
    tracks = [
        (cargo_paths[track["hash"]], track)
        for track in clip["tracks"]
        if track["hash"] in cargo_paths
    ]
    indices = sorted(
        set(
            min(len(clip["times"]) - 1, round(i * 1.5))
            for i in range(int(clip["duration"] * 20) + 1)
        )
    )
    if indices[-1] != len(clip["times"]) - 1:
        indices.append(len(clip["times"]) - 1)
    frames = []
    for frame in indices:
        states = {
            tid: {key: allnodes[tid][key] for key in ["pos", "rot", "scale"]} for tid in cargo_ids
        }
        for tid, track in tracks:
            states[tid][track["property"]] = track["values"][frame]
        matrices = {}
        for tid in cargo_ids:
            node = allnodes[tid]
            state = states[tid]
            parent = (
                matrices[node["parent"]] if node["parent"] in matrices else world(node["parent"])
            )
            matrices[tid] = parent @ mat(state["pos"], state["rot"], state["scale"])
        frames.append([slot_pose(matrices[tid]) for tid in slot_ids])
    return {
        "duration": clip["duration"],
        "fps": 20,
        "times": [round(clip["times"][i], 5) for i in indices],
        "frames": frames,
    }


items = []
evidence = []
for o in f.objects.values():
    if o.type.name != "Animator":
        continue
    ad = o.read_typetree()
    tid = go_to_transform[ad["m_GameObject"]["m_PathID"]]
    name = allnodes[tid]["name"]
    if not fullpath(tid).startswith("BigMart01/"):
        continue
    if not name.startswith(("Plant_", "Animal_", "Machine_")) and name != "pickupTruck":
        continue
    controller = readref(ad["m_Controller"], o.assets_file)
    if controller is None:
        continue
    names = []
    controller_data = controller.read_typetree()
    for clip_ref in controller_data.get("m_AnimationClips", []):
        clip_obj = readref(clip_ref, controller.assets_file)
        if clip_obj is None:
            continue
        clip_data = clip_obj.read_typetree()
        clip_name = clip_data["m_Name"]
        if clip_name not in clips:
            clips[clip_name] = decode_clip(clip_data)
        if clip_name not in names:
            names.append(clip_name)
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
    if name == "pickupTruck":
        native_root = next(
            child
            for child in allnodes[tid]["children"]
            if allnodes[child]["name"] == "pickupTruck_new"
        )
        native_animator = next(
            f.objects[component["component"]["m_PathID"]]
            for component in allnodes[native_root]["go"]["m_Component"]
            if f.objects[component["component"]["m_PathID"]].type.name == "Animator"
        )
        native_path = fullpath(native_root)
        paths = {}
        for child in ids:
            child_path = fullpath(child)
            if child != native_root and not child_path.startswith(native_path + "/"):
                continue
            relative = child_path[len(native_path) :].strip("/")
            parts = relative.split("/")
            for start in range(len(parts)):
                paths[zlib.crc32("/".join(parts[start:]).encode())] = child
    animated_transforms = {
        paths[track["hash"]]
        for clip_name in names
        for track in clips[clip_name]["tracks"]
        if track["hash"] in paths
    }
    renderers = []
    for ni in ids:
        n = allnodes[ni]
        for co in n["go"]["m_Component"]:
            obj = f.objects[co["component"]["m_PathID"]]
            if obj.type.name not in ["SkinnedMeshRenderer", "MeshRenderer"]:
                continue
            rd = obj.read_typetree()
            if not rd["m_Enabled"]:
                continue
            skinned = obj.type.name == "SkinnedMeshRenderer"
            if not skinned:
                ancestor = ni
                affected = False
                while ancestor in ids:
                    if ancestor in animated_transforms:
                        affected = True
                        break
                    ancestor = allnodes[ancestor]["parent"]
                if not affected:
                    continue
            if skinned:
                if not any(b["m_PathID"] for b in rd["m_Bones"]):
                    continue
                mo = readref(rd["m_Mesh"], obj.assets_file)
            else:
                mesh_filter = next(
                    (
                        f.objects[component["component"]["m_PathID"]]
                        for component in n["go"]["m_Component"]
                        if f.objects[component["component"]["m_PathID"]].type.name == "MeshFilter"
                    ),
                    None,
                )
                if mesh_filter is None:
                    continue
                mo = readref(mesh_filter.read_typetree()["m_Mesh"], mesh_filter.assets_file)
            if mo is None:
                continue
            md = mo.read()
            h = MeshHandler(md)
            h.process()
            w = np.array(h.m_BoneWeights) if skinned else np.zeros((len(h.m_Vertices), 4))
            j = (
                np.array(h.m_BoneIndices, dtype=int)
                if skinned
                else np.zeros((len(h.m_Vertices), 4), dtype=int)
            )
            if w.ndim == 2 and w.size:
                w[:, 3] = np.where(w[:, 3] < 0, 1 - w[:, :3].sum(1), w[:, 3])
            else:
                w = np.zeros((len(h.m_Vertices), 4))
                w[:, 0] = 1
                j = np.zeros_like(w, dtype=int)
            bp = (
                np.array(
                    [
                        [[getattr(m, "e%d%d" % (i, j)) for j in range(4)] for i in range(4)]
                        for m in md.m_BindPose
                    ]
                )
                if skinned
                else np.array([np.eye(4)])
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
                    "defaultVisible": runtime_visibility.get("/" + fullpath(ni), True),
                    "materials": materialskeys,
                    "verts": np.c_[np.array(h.m_Vertices), np.ones(len(h.m_Vertices))],
                    "norms": np.array(h.m_Normals)[:, :3],
                    "weights": w,
                    "joints": j,
                    "bindposes": bp,
                    "bones": [b["m_PathID"] for b in rd["m_Bones"]] if skinned else [ni],
                }
            )
    if not renderers:
        continue
    source_path = fullpath(tid)
    station_path = max(
        (
            path
            for path in station_by_path
            if source_path == path or source_path.startswith(path + "/")
        ),
        key=len,
    )
    station = station_by_path[station_path]
    item = {
        "name": name,
        "stationId": station["name"],
        "stationComponentId": station["componentId"],
        "sourceAnimatorId": o.path_id,
        "sourceTransformId": tid,
        "sourcePath": fullpath(tid),
        "idleClip": next(
            (clip for clip in names if "idle" in clip.lower()),
            "Cow_LookLeftRight"
            if name.startswith("Animal_Cow")
            else "chicken_TurnHead"
            if name.startswith("Animal_Chicken")
            else names[-1],
        ),
        "workClip": next(
            (clip for clip in names if "work" in clip.lower() or "move" in clip.lower()),
            "Cow_Eat"
            if name.startswith("Animal_Cow")
            else "chicken_Eat"
            if name.startswith("Animal_Chicken")
            else names[0],
        ),
        "topology": [],
        "clips": {},
    }
    if station["class"] == "FactoryAutoHarvester":
        native = json.loads((AUDIT.parent / "cola-truck-rules.json").read_text())
        away = world(allnodes[tid]["parent"]) @ np.array(
            [0, 0, native["departureTween"]["target"] - allnodes[tid]["pos"][2], 0]
        )
        visual_config = json.loads(
            (AUDIT.parent / "general-config-visual-evidence.json").read_text()
        )
        assert visual_config["data"]["rcGeneralConfigData"]["isNewVisualsActive"] is True
        output = next(
            row
            for row in business
            if row["componentId"] == station["data"]["matTruckOutputInstance"]["m_PathID"]
        )
        delivery_slot_ids = [
            child
            for child in allnodes[output["transformId"]]["children"]
            if allnodes[child]["name"].startswith("OutputSlots")
        ]
        item["sourceAnimatorId"] = native_animator.path_id
        item["sourceAnimationTransformId"] = native_root
        state_names = dict(controller_data["m_TOS"])
        states = controller_data["m_Controller"]["m_StateMachineArray"][0]["data"][
            "m_StateConstantArray"
        ]
        animation_rates = {
            state_names[state["data"]["m_NameID"]]: state["data"]["m_Speed"] for state in states
        }
        transition = controller_data["m_Controller"]["m_StateMachineArray"][0]["data"][
            "m_AnyStateTransitionConstantArray"
        ][0]["data"]["m_TransitionDuration"]
        item["delivery"] = {
            "sourceTruckMatId": output["componentId"],
            "bodyAnimatorId": native_animator.path_id,
            "bodyAnimationRoot": native_path,
            "cargoAnimatorId": o.path_id,
            "cargoAnimation": cargo_idle_clip(tid, clips["Car_Idle"], delivery_slot_ids),
            "departureAnimationRate": animation_rates["MoveForward"],
            "returnAnimationRate": animation_rates["MoveBackward"],
            "transition": transition,
            "sourceSlotTransformIds": delivery_slot_ids,
            "isNewVisualsActive": True,
            "awayVector": [float(away[0]), float(away[1]), float(-away[2])],
            "departureTween": native["departureTween"],
            "returnTween": native["returnTween"],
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
        "animatorId": item["sourceAnimatorId"],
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
(OUT / "props.json").write_text(json.dumps(out, separators=(",", ":")))
(AUDIT / "props-extraction-check.json").write_text(json.dumps(evidence, indent=2))
print("OUTPUT MB", (OUT / "props.json").stat().st_size / 1e6)
