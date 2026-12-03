"""将 dp5 1201 的静态资产和业务字面量转为独立 Cocos 关卡源数据。"""

from pathlib import Path
import json
import math
import shutil

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "temp/unity1201"
OUT = ROOT / "cocos-first/assets/resources/mm/unity-egypt1201"
DATASET = "mm/unity-egypt1201"
SCALE = 10
PRODUCTS = {
    303: "cotton",
    306: "cloth",
    310: "pillow",
    307: "timber",
    308: "coffin",
    309: "goldCoffin",
}
NAMES = {
    142: "棉田",
    140: "织布机一",
    141: "织布机二",
    117: "枕头工坊",
    118: "枕头货架",
    11: "布料货架",
    6: "林木一",
    136: "林木二",
    137: "林木三",
    8: "木棺工坊",
    9: "金棺工坊",
    31: "木材货架",
    32: "木棺货架",
    33: "金棺货架",
    2: "右区收银台",
    145: "祭台收银",
    121: "扩建右区",
}


def read(name):
    """读取已校验接收的 JSON，不从活动 Unity 工程加载或修改资源。"""
    return json.loads((WORK / name).read_text(encoding="utf-8-sig"))


def write(name, value):
    """保存纯数据；场景、网格元信息及节点引用必须另由 Creator 导入保存。"""
    (OUT / name).write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n")


def point(value):
    """逻辑坐标保留 Unity 的 X/Z，显示坐标才反射 Z，统一把米放大十倍。"""
    return {
        "x": value.get("x", 0) * SCALE,
        "y": value.get("y", 0) * SCALE,
        "z": value.get("z", 0) * SCALE,
    }


def trs(value):
    """按本关仅有的 Y 轴旋转和缩放构造 Unity 行主序矩阵。"""
    r = value.get("rotation", {})
    if abs(r.get("x", 0)) > 0.001 or abs(r.get("z", 0)) > 0.001:
        raise ValueError("业务根存在未支持的非平面旋转")
    a = math.radians(r.get("y", 0))
    c, s = math.cos(a), math.sin(a)
    scale = value.get("scale", {"x": 1, "y": 1, "z": 1})
    p = value.get("position", {})
    return [
        c * scale["x"],
        0,
        s * scale["z"],
        p.get("x", 0),
        0,
        scale["y"],
        0,
        p.get("y", 0),
        -s * scale["x"],
        0,
        c * scale["z"],
        p.get("z", 0),
        0,
        0,
        0,
        1,
    ]


def prefab_matrix(root):
    """保留地图 Prefab 根的完整四元数、位移与非均匀缩放，不将祖先变换丢弃。"""
    q, scale, p = root["rootRotation"], root["rootScale"], root["rootPosition"]
    x, y, z, w = q["x"], q["y"], q["z"], q["w"]
    rows = [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ]
    axes = ["x", "y", "z"]
    return [
        rows[r][c] * scale[axes[c]]
        if r < 3 and c < 3
        else p[axes[r]]
        if r < 3
        else 1
        if c == 3
        else 0
        for r in range(4)
        for c in range(4)
    ]


def multiply(a, b):
    """组合源设施实例与原 Prefab 内部矩阵，保留父子层级的完整变换。"""
    return [sum(a[r * 4 + k] * b[k * 4 + c] for k in range(4)) for r in range(4) for c in range(4)]


def world(owner, value):
    """将 Owner 空间中的货物槽和顾客站位转换成关卡逻辑世界坐标。"""
    m = trs(owner)
    p = [value.get("x", 0), value.get("y", 0), value.get("z", 0), 1]
    return point(
        dict(zip(("x", "y", "z"), [sum(m[r * 4 + i] * p[i] for i in range(4)) for r in range(3)]))
    )


def render_matrix(m):
    """把 Unity 矩阵转换为右手渲染空间；几何自身同时反射 Z。"""
    f = [1, 1, -1]
    return [
        m[r * 4 + c] * SCALE * f[r] * (f[c] if c < 3 else 1) if r < 3 else m[r * 4 + c]
        for r in range(4)
        for c in range(4)
    ]


def decompose(m):
    """拆分无剪切仿射矩阵，遇到异常剪切时明确失败，禁止悄悄改变模型外形。"""
    columns = [[m[r * 4 + c] for r in range(3)] for c in range(3)]
    scales = [math.sqrt(sum(v * v for v in col)) for col in columns]
    rot = [[columns[c][r] / scales[c] for c in range(3)] for r in range(3)]
    det = (
        rot[0][0] * (rot[1][1] * rot[2][2] - rot[1][2] * rot[2][1])
        - rot[0][1] * (rot[1][0] * rot[2][2] - rot[1][2] * rot[2][0])
        + rot[0][2] * (rot[1][0] * rot[2][1] - rot[1][1] * rot[2][0])
    )
    if det < 0:
        scales[0] *= -1
        for r in range(3):
            rot[r][0] *= -1
    for a in range(3):
        for b in range(a):
            if abs(sum(rot[r][a] * rot[r][b] for r in range(3))) > 0.001:
                raise ValueError("不允许有剪切的作者节点")
    trace = sum(rot[i][i] for i in range(3))
    if trace > 0:
        s = math.sqrt(trace + 1) * 2
        q = [
            (rot[2][1] - rot[1][2]) / s,
            (rot[0][2] - rot[2][0]) / s,
            (rot[1][0] - rot[0][1]) / s,
            s / 4,
        ]
    else:
        # 选择数值稳定的最大对角项，避免接近半周旋转时丢失精度。
        i = max(range(3), key=lambda k: rot[k][k])
        j, k = (i + 1) % 3, (i + 2) % 3
        s = math.sqrt(1 + rot[i][i] - rot[j][j] - rot[k][k]) * 2
        q = [0.0] * 4
        q[i] = s / 4
        q[j] = (rot[j][i] + rot[i][j]) / s
        q[k] = (rot[k][i] + rot[i][k]) / s
        q[3] = (rot[k][j] - rot[j][k]) / s
    return {"translation": [m[3], m[7], m[11]], "rotation": q, "scale": scales}


def bake_shape(mesh, matrix):
    """将剪切矩阵精确烘入专用网格，并用逆转置转换法线，保留节点平移。"""
    result = dict(mesh)
    a, b, c, d, e, f, g, h, i = [matrix[k] for k in [0, 1, 2, 4, 5, 6, 8, 9, 10]]
    cofactor = [
        e * i - f * h,
        f * g - d * i,
        d * h - e * g,
        c * h - b * i,
        a * i - c * g,
        b * g - a * h,
        b * f - c * e,
        c * d - a * f,
        a * e - b * d,
    ]
    det = a * cofactor[0] + b * cofactor[1] + c * cofactor[2]
    positions = []
    normals = []
    for index in range(0, len(mesh["positions"]), 3):
        vertex = mesh["positions"][index : index + 3]
        positions.extend(sum(matrix[r * 4 + k] * vertex[k] for k in range(3)) for r in range(3))
        normal = mesh["normals"][index : index + 3]
        values = [sum(cofactor[r * 3 + k] * normal[k] for k in range(3)) / det for r in range(3)]
        length = math.sqrt(sum(v * v for v in values)) or 1
        normals.extend(v / length for v in values)
    result["positions"] = positions
    result["normals"] = normals
    if det < 0:
        result["indices"] = [
            v
            for k in range(0, len(mesh["indices"]), 3)
            for v in [mesh["indices"][k], mesh["indices"][k + 2], mesh["indices"][k + 1]]
        ]
    return result


def corners(trigger):
    """保留源世界触发盒在逻辑平面的四角，玩家范围交由接触系统判断。"""
    p, size = trigger["center"], trigger["size"]
    return [
        point({"x": p["x"] + sx * size["x"] / 2, "z": p["z"] + sz * size["z"] / 2})
        for sx, sz in [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    ]


def calibrate_characters(scene, audit, actors):
    """以源角色实例身高校准复用骨骼角色；分别计算各角色，禁止套用临时全局比例。"""
    metrics = {}
    for role, actor_id in [("player", 1), ("customer", 2), ("worker1", 3), ("worker2", 4)]:
        actor = actors[actor_id]
        template = audit[actor["prefabName"]]
        body = [r for r in template["renderers"] if r["active"] and "Visual/" in r["path"]]
        low = min(r["center"]["y"] - r["size"]["y"] / 2 for r in body)
        high = max(r["center"]["y"] + r["size"]["y"] / 2 for r in body)
        source_height = (high - low) / template["rootScale"]["y"] * actor["scale"]["y"] * SCALE
        reference = json.loads(
            (ROOT / f"cocos-first/assets/resources/mm/characters/{role}-play.json").read_text()
        )
        clip = next(v for key, v in reference["clips"].items() if key.startswith("Idle"))
        values = [v for part in clip["frames"][0] for v in part[1::3]]
        reference_height = max(values) - min(values)
        metrics[role] = {
            "sourcePrefab": actor["prefabName"],
            "sourceHeight": source_height,
            "referenceIdleHeight": reference_height,
            "scale": source_height / reference_height,
        }
    scene["characterScales"] = {role: m["scale"] for role, m in metrics.items()}
    scene["characterMetrics"] = metrics
    scene["characterScale"] = metrics["player"]["scale"]


def main():
    """生成独立资源、经营定义与可追溯映射，不覆盖任何既有关卡。"""
    OUT.mkdir(parents=True, exist_ok=True)
    config = read("MinimartEgypt1201_config.json")
    source = read("export/unity-export.json")
    buildings = {b["id"]: b for b in config["instances"]["buildings"]}
    actors = {a["id"]: a for a in config["instances"]["actors"]}
    levels = {
        r["instId"]: r for r in read("minimart_MinimartEgypt1201_building.json") if r["level"] == 1
    }
    actor_levels = {
        r["instId"]: r for r in read("minimart_MinimartEgypt1201_actor.json") if r["level"] == 1
    }
    audit = {t["name"]: t for t in read("export/geometry-audit.json")["templates"]}
    templates = {t["name"]: t for t in source["templates"]}
    scene = {
        "source": source["source"],
        "omitGround": True,
        "showCashierZones": True,
        "characterScale": 1,
        "embedEditorTextures": False,
        "materials": [],
        "meshes": [],
        "nodes": [],
    }
    for index, material in enumerate(source["materials"]):
        image = int(Path(material["texture"]).stem.split("_")[-1]) if material["texture"] else None
        scene["materials"].append(
            {"name": material["name"], "image": image, "color": material["color"]}
        )
        if image is not None:
            shutil.copyfile(WORK / "export" / material["texture"], OUT / f"texture{image}.png")
    calibrate_characters(scene, audit, actors)
    mesh_map = {}
    for part in [part for t in templates.values() for part in t["parts"]]:
        key = (part["geometry"], part["material"])
        if key in mesh_map:
            continue
        g = source["geometries"][key[0]]
        mat = source["materials"][key[1]]
        positions = list(g["vertices"])
        normals = list(g["normals"])
        positions[2::3] = [-v for v in positions[2::3]]
        normals[2::3] = [-v for v in normals[2::3]]
        indices = [
            v
            for i in range(0, len(g["indices"]), 3)
            for v in [g["indices"][i], g["indices"][i + 2], g["indices"][i + 1]]
        ]
        uv = [v * mat["uvScale"][i % 2] + mat["uvOffset"][i % 2] for i, v in enumerate(g["uv"])]
        uv[1::2] = [1 - v for v in uv[1::2]]
        mesh_map[key] = len(scene["meshes"])
        scene["meshes"].append(
            [
                {
                    "positions": positions,
                    "normals": normals,
                    "uvs": uv,
                    "indices": indices,
                    "material": key[1],
                }
            ]
        )
    ids = [b["id"] for b in buildings.values() if b["bType"] in [3, 4, 5, 6]]
    placements = (
        [(config["scene"], None, None)]
        + [(buildings[i]["prefabName"], buildings[i], f"u{i}") for i in ids]
        + [(buildings[126]["prefabName"], buildings[126], None)]
    )
    visual_bounds = {}
    for name, owner, facility in placements:
        for index, part in enumerate(templates[name]["parts"]):
            visible = part["active"]
            if name == "mm_egypt_altar_02":
                if part["path"] == "Visual/items_mm_altar01_egyptPro":
                    visible = False
                elif part["path"].endswith("/items_mm_altar01_desk01_egyptPro"):
                    visible = True
            if not visible:
                continue
            m = (
                multiply(
                    prefab_matrix(audit[name]),
                    part["matrix"],
                )
                if owner is None
                else multiply(trs(owner), part["matrix"])
            )
            path = f"Unity1201/{facility or 'environment'}/{name}/{index}-{part['path']}"
            if facility:
                bounds = visual_bounds.setdefault(
                    facility, {"x1": math.inf, "x2": -math.inf, "z1": math.inf, "z2": -math.inf}
                )
                vertices = source["geometries"][part["geometry"]]["vertices"]
                for vi in range(0, len(vertices), 3):
                    v = [*vertices[vi : vi + 3], 1]
                    px = SCALE * sum(m[j] * v[j] for j in range(4))
                    pz = SCALE * sum(m[8 + j] * v[j] for j in range(4))
                    bounds["x1"], bounds["x2"] = min(bounds["x1"], px), max(bounds["x2"], px)
                    bounds["z1"], bounds["z2"] = min(bounds["z1"], pz), max(bounds["z2"], pz)
            converted = render_matrix(m)
            mesh_index = mesh_map[(part["geometry"], part["material"])]
            try:
                transform = decompose(converted)
            except ValueError:
                geometry = bake_shape(scene["meshes"][mesh_index][0], converted)
                mesh_index = len(scene["meshes"])
                scene["meshes"].append([geometry])
                transform = {
                    "translation": [converted[3], converted[7], converted[11]],
                    "rotation": [0, 0, 0, 1],
                    "scale": [1, 1, 1],
                }
            scene["nodes"].append(
                {
                    "name": path,
                    "mesh": mesh_index,
                    **transform,
                    "extras": {
                        "facilityId": facility,
                        "sourceRoot": f"Unity1201/{facility}"
                        if facility
                        else "Unity1201/environment",
                        "unityPrefab": name,
                        "unityPath": part["path"],
                    },
                }
            )
    pads = {
        b["unlock"]["targetId"]: b
        for b in buildings.values()
        if b["bType"] == 7 and b["unlock"]["targetType"] == "Building"
    }
    actor_pads = {
        b["unlock"]["targetId"]: b
        for b in buildings.values()
        if b["bType"] == 7 and b["unlock"]["targetType"] == "Actor"
    }
    initial = [f"build-{i}" for i in ids if not buildings[i]["isLock"]]
    stages = [
        {
            "id": "build-145",
            "name": "原始祭台收银（已建成）",
            "cost": 0,
            **point(buildings[145]["position"]),
            "stations": ["u145"],
            "requires": [],
        }
    ]
    jobs = []
    stations = []
    slots = {}
    areas = {}
    native_bindings = []
    for target, pad in pads.items():
        row = levels[target]
        pre = (
            []
            if row["preId"] == -1
            else [f"job:worker-{row['preId']}" if row["preType"] == 2 else f"build-{row['preId']}"]
        )
        stages.append(
            {
                "id": f"build-{target}",
                "name": NAMES[target],
                "cost": max(0, row["reqRssNum1"]),
                **point(pad["position"]),
                "stations": [f"u{target}"] if target in ids else [],
                "requires": pre,
                "nodeName": f"Unity-Pad-{pad['id']}",
            }
        )
    for i in [3, 4, 5]:
        a, pad, row = actors[i], actor_pads[i], actor_levels[i]
        pre = [] if row["preId"] == -1 else [f"build-{row['preId']}"]
        job = {
            "id": f"worker-{i}",
            "name": "综合补货员" if i == 3 else ("左区收银员" if i == 4 else "右区收银员"),
            "role": "shelf" if i == 3 else "cashier",
            **point(pad["position"]),
            "spawnPoint": point(a["position"]),
            "cost": row["reqRssNum1"],
            "requires": pre,
            "visualRole": "worker1" if i == 3 else "worker2",
        }
        if i == 3:
            job["includeFactoryInputs"] = True
            job["sourceStations"] = [f"u{v['buildingId']}" for v in a["work"]["sources"]]
            job["targetStations"] = [f"u{v['buildingId']}" for v in a["work"]["targets"]]
        else:
            job["cashierStationId"] = "u145" if i == 4 else "u2"
        jobs.append(job)
    for i in ids:
        b = buildings[i]
        kind = {3: "shelf", 4: "cashier", 5: "plant", 6: "machine"}[b["bType"]]
        triggers = {t["purpose"]: t for t in b.get("triggers", [])}
        container = b.get("container", {})
        input_container = b.get("containers", {}).get("input", {})
        output_container = b.get("containers", {}).get("output", container)
        output = b.get("output", {})
        recipe = next(iter(b.get("recipes", [])), {})
        rss = (
            recipe.get("outputs")
            or [{"rssType": output.get("rssType", next(iter(container.get("allowed", [])), 304))}]
        )[0]["rssType"]
        product = PRODUCTS.get(rss)
        use = point(
            triggers.get(
                "Service"
                if kind == "cashier"
                else "Resource"
                if kind in ["shelf", "plant"]
                else "Output",
                {"center": b["position"]},
            )["center"]
        )
        row = levels.get(i, {})
        cap = row.get("outputCapacity", -1)
        stock = sum(v["amount"] for v in output_container.get("initial", []))
        station = {
            "id": f"u{i}",
            "name": NAMES[i],
            "kind": kind,
            "product": product,
            **point(b["position"]),
            "active": not b["isLock"],
            "unlocked": not b["isLock"],
            "stock": stock,
            "capacity": cap if cap > 0 else output_container.get("capacity", 4),
            "width": 6,
            "depth": 6,
            "usePoint": use,
            "navigationObstacles": [],
            "demandSource": kind in ["plant", "machine"],
            "regrow": 0,
            "progress": 0,
            "queue": [],
            "processing": False,
            "processingProgress": 0,
        }
        cells = list(b.get("obstacleCells", []))
        if cells:
            cell = 0.1
            corners_local = [
                {"x": (v["x"] + dx) * cell, "z": (v["z"] + dz) * cell}
                for v in cells
                for dx, dz in [(-0.5, -0.5), (0.5, 0.5)]
            ]
            cell_points = [world(b, p) for p in corners_local]
            station["navigationObstacles"] = [
                {
                    "id": f"unity-facility-{i}",
                    "x1": min(p["x"] for p in cell_points),
                    "x2": max(p["x"] for p in cell_points),
                    "z1": min(p["z"] for p in cell_points),
                    "z2": max(p["z"] for p in cell_points),
                }
            ]
        if kind == "shelf":
            station["navigationObstacles"] = [{"id": f"visual-shelf-{i}", **visual_bounds[f"u{i}"]}]
            station["preserveNavigationObstacles"] = True
            bounds = visual_bounds[f"u{i}"]
            station["shelfServiceEdge"] = [
                {"x": bounds["x1"], "z": bounds["z1"]},
                {"x": bounds["x2"], "z": bounds["z1"]},
            ]
        if kind == "machine":
            station.update(
                {
                    "recipe": {PRODUCTS[v["rssType"]]: v["amount"] for v in recipe["inputs"]},
                    "inputs": {PRODUCTS[v["rssType"]]: 0 for v in recipe["inputs"]},
                    "inputCapacity": input_container.get("capacity", 4),
                    "duration": row.get("processingSeconds", recipe.get("seconds", 2)),
                    "inputPoint": point(triggers["Input"]["center"]),
                    "outputPoint": point(triggers["Output"]["center"]),
                }
            )
        if i in (140, 141):
            station["inputCapacity"] = 9999
            station["capacity"] = 9999
        if i == 142:
            station["autoFeedTargets"] = ["u140", "u141"]
            bounds = visual_bounds["u142"]
            station["cropPatches"] = [
                {
                    "id": f"cotton-{row}-{col}",
                    "x": bounds["x1"] + (col + 0.5) / 5 * (bounds["x2"] - bounds["x1"]),
                    "z": bounds["z1"] + (row + 0.5) / 5 * (bounds["z2"] - bounds["z1"]),
                    "readyAt": 0,
                }
                for row in range(5)
                for col in range(5)
            ]
            station["capacity"] = station["stock"] = 25
            station["mowRegrowSeconds"] = 6
            station["mowReach"] = 6
        if kind == "machine":
            station["navigationAccessPoints"] = [station["inputPoint"], station["outputPoint"]]
        if kind == "plant":
            station["regrowDuration"] = output.get("seconds", 1)
            station["outputPoint"] = use
        if kind == "shelf":
            station["inputPoint"] = use
            station["customerSlots"] = [
                world(b, p) for p in b.get("customerPoints", [b.get("customerPoint", {})])
            ]
            station["demandShelfOrder"] = i
        if kind == "cashier":
            station["cashPoint"] = point(triggers["Collect"]["center"])
            station["staffPoint"] = world(b, b["workerPoint"])
            station["cashOutputSlots"] = [
                {**world(b, p), "id": f"u{i}-cash-{n}"}
                for n, p in enumerate(container.get("posList", []))
            ]
            # 右柜台源数据的出钞槽位于 Collect 反侧；普通收银适配保留槽间距并对齐领取区。
            if i == 2:
                cash_slots = station["cashOutputSlots"]
                cx = sum(p["x"] for p in cash_slots) / len(cash_slots)
                cz = sum(p["z"] for p in cash_slots) / len(cash_slots)
                for slot in cash_slots:
                    slot["x"] += station["cashPoint"]["x"] - cx
                    slot["z"] += station["cashPoint"]["z"] - cz
            station["cashStackStep"] = {"x": 0, "y": 0.238, "z": 0}
            station["serviceDuration"] = b.get("serviceSeconds", 0.5)
            station["queueCapacity"] = b.get("queueCapacity", 6)
            first = world(b, b["customerPoint"])
            spawn = point(config["general"]["customers"]["spawnPoint"])
            dx, dz = spawn["x"] - first["x"], spawn["z"] - first["z"]
            length = math.hypot(dx, dz)
            station["queueSlots"] = [
                {
                    **first,
                    "x": first["x"] + dx / length * n * 7,
                    "z": first["z"] + dz / length * n * 7,
                }
                for n in range(6)
            ]
            # 普通收银队列从原顾客锚点向店内排，末尾折向右侧，避开中排货架。
            if i == 2:
                station["queueSlots"] = [
                    {**first, "x": first["x"] + max(0, n - 2) * 7, "z": first["z"] + min(n, 2) * 7}
                    for n in range(6)
                ]
        data = {
            "input": [],
            "output": [],
            "service": [],
            "cash": [],
            "root": point(b["position"]),
            "dataset": DATASET,
        }
        for purpose, trigger in triggers.items():
            side = {
                "Input": "input",
                "Output": "output",
                "Service": "service",
                "Collect": "cash",
            }.get(purpose, "input" if kind == "shelf" else "output")
            data[side].append(
                {
                    "contactId": f"unity1201:{i}:{purpose}",
                    "product": PRODUCTS[recipe["inputs"][0]["rssType"]]
                    if side == "input" and kind == "machine"
                    else product or "cash",
                    "corners": corners(trigger),
                }
            )
        if i == 142:
            bounds = visual_bounds["u142"]
            data["output"][0]["corners"] = [
                {"x": bounds[x], "z": bounds[z], "y": 0}
                for x, z in [("x1", "z1"), ("x2", "z1"), ("x2", "z2"), ("x1", "z2")]
            ]
        areas[f"u{i}"] = data
        entry = {
            "inputSlots": [world(b, p) for p in container.get("posList", [])]
            if kind == "shelf"
            else [],
            "outputSlots": [world(b, p) for p in output_container.get("posList", [])],
            "inputGroups": [],
        }
        if kind == "machine":
            entry["inputGroups"] = [
                {
                    "productId": PRODUCTS[v["rssType"]],
                    "slots": [world(b, p) for p in input_container.get("posList", [])],
                }
                for v in recipe["inputs"]
            ]
        if i in (140, 141):
            # 每侧显示16层、每层4槽；完整9999件库存独立计数，避免无限节点拖垮画面。
            for stack_group in [entry["outputSlots"], *[g["slots"] for g in entry["inputGroups"]]]:
                bases = [dict(p) for p in stack_group[:4]]
                step = 0.8 if stack_group is not entry["outputSlots"] else 0.48
                stack_group[:] = [
                    {**base, "y": base["y"] + layer * step} for layer in range(16) for base in bases
                ]
        groups = [
            entry["inputSlots"],
            entry["outputSlots"],
            *[g["slots"] for g in entry["inputGroups"]],
        ]
        for group in groups:
            for slot in group:
                slot["position"] = [slot["x"], slot["y"], -slot["z"]]
                slot["rotation"] = [0, 0, 0, 1]
                slot["scale"] = [1, 1, 1]
        slots[f"u{i}"] = entry
        stations.append(station)
        native_bindings.append(
            {
                "unityId": i,
                "stationId": station["id"],
                "prefab": b["prefabName"],
                "position": b["position"],
                "rotation": b["rotation"],
                "scale": b["scale"],
            }
        )
    catalog = {}
    products = {"products": {}, "materials": {}, "textures": {}}
    for resource in config["theme"]["resources"]:
        if resource["typeValue"] not in PRODUCTS:
            continue
        key = PRODUCTS[resource["typeValue"]]
        catalog[key] = {
            "name": resource["textKey"],
            "price": resource["price"],
            "color": "#d9b570",
            "objectType": resource["typeValue"],
            "demandQuota": 6,
        }
        t = templates[resource["prefab"]]
        positions = []
        normals = []
        uv = []
        submeshes = []
        for part in t["parts"]:
            if not part["active"]:
                continue
            mesh = scene["meshes"][mesh_map[(part["geometry"], part["material"])]][0]
            m = render_matrix(part["matrix"])
            offset = len(positions) // 3
            for vi in range(0, len(mesh["positions"]), 3):
                p = [*mesh["positions"][vi : vi + 3], 1]
                positions.extend(sum(m[r * 4 + j] * p[j] for j in range(4)) for r in range(3))
            normals.extend(mesh["normals"])
            uv.extend(mesh["uvs"])
            mat = f"m{part['material']}"
            submeshes.append({"indices": [n + offset for n in mesh["indices"]], "material": mat})
            source_mat = source["materials"][part["material"]]
            image = scene["materials"][part["material"]]["image"]
            texture = f"t{image}"
            products["materials"][mat] = {"texture": texture, "baseColor": source_mat["color"]}
            if image is not None:
                products["textures"][texture] = {"file": f"texture{image}.png"}
        products["products"][key] = {
            "positions": positions,
            "normals": normals,
            "uvs": uv,
            "submeshes": submeshes,
            "objectType": resource["typeValue"],
        }
    navigation = read("MinimartEgypt1201_map.json")["finder"]
    obstacles = []
    for z in range(navigation["height"]):
        x = 0
        while x < navigation["width"]:
            if navigation["bytes"][z * navigation["size"] + x] == 0:
                x += 1
                continue
            start = x
            while x < navigation["width"] and navigation["bytes"][z * navigation["size"] + x] != 0:
                x += 1
            obstacles.append(
                {
                    "id": f"unity-grid-{z}-{start}",
                    "x1": SCALE * (navigation["originX"] + start * navigation["cell"]),
                    "x2": SCALE * (navigation["originX"] + x * navigation["cell"]),
                    "z1": SCALE * (navigation["originZ"] + z * navigation["cell"]),
                    "z2": SCALE * (navigation["originZ"] + (z + 1) * navigation["cell"]),
                }
            )
    spawn = point(config["general"]["customers"]["spawnPoint"])
    activation = []
    for station in stations:
        if station["kind"] == "shelf":
            for n in range(2):
                activation.append(
                    {
                        "id": f"customer-{station['id']}-{n}",
                        "stage": "build-" + station["id"][1:],
                        "initialPosition": {**spawn, "x": spawn["x"] - n * 4},
                        "customerGroupId": "left" if station["id"] in ["u11", "u118"] else "right",
                    }
                )
    bounds = {
        "minX": SCALE * navigation["originX"],
        "maxX": SCALE * (navigation["originX"] + navigation["width"] * navigation["cell"]),
        "minZ": SCALE * navigation["originZ"],
        "maxZ": SCALE * (navigation["originZ"] + navigation["height"] * navigation["cell"]),
    }
    definition = {
        "id": "unity-minimart-egypt-1201",
        "datasetRoot": DATASET,
        "playerSpawn": point(actors[1]["position"]),
        "initialCash": [
            {**point(buildings[25]["position"]), "id": "unity-initial-cash", "value": 10}
        ],
        "stages": stages,
        "jobs": jobs,
        "stations": stations,
        "productCatalog": catalog,
        "customerDemand": {
            "mode": "procedural",
            "orders": [{"id": 1, "types": [306], "required": [1]}],
            "productTypes": PRODUCTS,
            "maxUnachievablePressure": 0,
        },
        "customerGroups": [
            {
                "id": "left",
                "products": ["cloth", "pillow"],
                "cashierStationId": "u145",
                "spawnPoint": spawn,
                "exitPoint": spawn,
            },
            {
                "id": "right",
                "products": ["timber", "coffin", "goldCoffin"],
                "cashierStationId": "u2",
                "requires": ["build-121"],
                "spawnPoint": spawn,
                "exitPoint": spawn,
            },
        ],
        "customerSpawns": [spawn, spawn],
        "customerExits": [spawn, spawn],
        "customerActivationSlots": activation,
        "initialUnlockedStages": initial,
        "facilityTransforms": {},
        "navigation": {"bounds": bounds, "obstacles": obstacles},
        "interactionAreas": areas,
        "camera": {"offset": {"x": 24.61929, "y": 80.79044, "z": 98.82709}, "orthoHeight": 24},
        "completionAllPads": True,
        "simulation": {
            "speed": 23.4,
            "capacity": 3,
            "radius": 1.6,
            "gridSize": 1,
            "interactRange": 3.8,
            "nativeInteractionRadius": actors[1]["harvestRadius"] * SCALE,
            "customerSpeed": 10.1739132,
            "customerInterval": 1,
            "cashPickupSmallInterval": 0.05,
            "cashInteractionRadius": 0,
            "maxCustomers": 10,
            "padRange": 3,
            "padDwell": 0.5,
            "padPaymentInterval": 0.1,
            "plantRegrow": 1,
            "workerPickupInterval": 0.02,
            "workerDropOffInterval": 0.02,
            "customerItemWaitTime": 3,
            "customerItemPatienceTime": 10,
        },
        "progressionPlan": {
            "version": 1,
            "id": "unity1201",
            "name": "Unity 1201 原始无教程配置",
            "tasks": [],
            "firstShelf": None,
            "cameraEvents": {},
            "upgradeCue": None,
        },
    }
    icons = json.loads(
        (ROOT / "cocos-first/assets/resources/mm/big-store1/ui-icons.json").read_text()
    )
    source_icons = read("export/source-icons.json")
    for resource in config["theme"]["resources"]:
        if resource["typeValue"] in PRODUCTS:
            icons[PRODUCTS[resource["typeValue"]]] = source_icons[resource["icon"].split("_")[-1]]
    icons["cash"] = source_icons["Cash"]
    for job in jobs:
        icons["job-" + job["id"]] = icons[
            "hire-cashier" if job["role"] == "cashier" else "hire-shelver"
        ]
    write("ui-icons.json", icons)
    write("world-ui-anchors.json", {"inputs": {}, "jobs": {}, "maxSlots": {}})
    write(
        "pad-visuals.json",
        {
            "visualRoot": "mm/big-store1",
            "padDescriptors": {
                **{
                    s["id"]: {
                        "icon": "storeExpansionIcon",
                        "title": s["name"],
                        "shelf": False,
                        "hasVisualBlockedGround": False,
                    }
                    for s in stages
                },
                **{
                    "job:" + j["id"]: {
                        "icon": "Cashier" if j["role"] == "cashier" else "Shelver",
                        "title": j["name"],
                        "shelf": False,
                        "hasVisualBlockedGround": False,
                    }
                    for j in jobs
                },
            },
        },
    )
    write("scene.json", scene)
    write("level-definition.json", definition)
    write("interaction-slots.json", slots)
    write("products.json", products)
    write("props.json", {"materials": {}, "items": []})
    anchors = {}
    for station in stations:
        if station["kind"] != "cashier":
            continue
        b = buildings[int(station["id"][1:])]
        pose = world(b, b["checkout"]["boxPoint"])
        anchors[station["id"]] = {
            "position": [pose["x"], pose["y"], -pose["z"]],
            "yaw": -b["rotation"]["y"],
        }
    write("checkout-anchors.json", {"cashiers": anchors})
    write(
        "source-bindings.json",
        {
            "map": "MinimartEgypt1201",
            "coordinateScale": SCALE,
            "renderZReflection": True,
            "buildings": native_bindings,
            "upgradesExcludedFromConstruction": [116],
            "sourceIssues": [
                "原 Actor5 的 register 仍指向左台145；本关按右台岗位实体位置绑定u2，避免重复左台岗位。"
            ],
            "adaptations": [
                "用户确认不复刻木乃伊/尸体搬运，祭台按普通收银结账。",
                "右台出钞槽保留间距并对齐 Collect，队列保留源队首和7单位间距，在店内转弯避开货架。",
                "祭台无贴图灰色代理不参与展示，启用原资产带纹理桌体。",
            ],
            "remaining": ["人物复用已有 Cocos 动画，已按 Unity 实例实际身高校准。"],
        },
    )
    print(
        json.dumps(
            {
                "nodes": len(scene["nodes"]),
                "meshes": len(scene["meshes"]),
                "stations": len(stations),
                "stages": len(stages),
                "jobs": len(jobs),
                "obstacles": len(obstacles),
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
