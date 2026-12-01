"""把 Store_3 / Store_13 的原模型、设施结构与经营组件接到 Cocos 统一模拟器。"""

import argparse
import json
import math
import struct
import hashlib
from pathlib import Path
from collections import defaultdict

import numpy as np
import UnityPy

ROOT = Path(__file__).resolve().parents[1]
RESOURCE = ROOT / "cocos-first/assets/resources/mm"
ARCHIVE = Path.home() / "Documents/ChatGPT/rok/outputs/minimart-all"
UNITY = (ROOT / "work/base-res/assets/bin/Data").resolve()
PRODUCTS = {
    0: ("wheat", "小麦", "#E4B744"),
    1: ("tomato", "番茄", "#E64441"),
    2: ("flour", "面粉", "#E8D2A8"),
    3: ("sauce", "番茄酱", "#B73131"),
    7: ("pizza", "披萨", "#E3A14D"),
    24: ("orange", "橙子", "#F59A2E"),
    30: ("orangeJuice", "橙汁", "#F6AE33"),
    52: ("cheese", "山羊奶酪", "#F2C96C"),
    107: ("zucchini", "西葫芦", "#7EAB45"),
    108: ("olive", "橄榄", "#8CA538"),
    109: ("oliveOil", "橄榄油", "#DBBD41"),
    110: ("ratatouille", "蔬菜炖锅", "#DC8B4A"),
}
CATEGORY = {"tree", "plant", "animal", "machine", "cashier", "shelf"}
REFLECT = np.diag([1, 1, -1, 1])
# 两关原 Customer NavMeshAgent 半径均为 3；外围边界另留数值余量，不能把出生点卡在界外。
CUSTOMER_NAVIGATION_RADIUS = 3.0
NAVIGATION_CLEARANCE = CUSTOMER_NAVIGATION_RADIUS + 0.05


def ordered_components(nodes, rows, root, classes, include_inactive=False):
    """按 Transform 子树顺序恢复原 GetComponentsInChildren，禁止按组件文件编号排队。"""
    grouped = defaultdict(list)
    for row in rows:
        if row["class"] in classes:
            grouped[row["node"]].append(row)
    result = []

    def visit(index):
        """深度优先保留序列化兄弟顺序，并按原调用决定是否包含未激活节点。"""
        node = nodes.get(index)
        # 语义快照只包含 Transform；升级 UI 的 RectTransform 不承载本次经营槽位。
        if node is None:
            return
        if not include_inactive and not node["active_in_hierarchy"]:
            return
        result.extend(grouped[index])
        for child in node["children"]:
            visit(child)

    visit(root)
    return result


def native_product_values(asset, nodes, environment):
    """按本场景 MyObjectManager 子树恢复枚举索引与原售价配额，不混用重复 objectType。"""
    root = next(node for node in nodes.values() if node["path"] == "MyObjectManager")
    files = {asset.name.rsplit("/", 1)[-1]: asset}
    classes = {}
    products = []
    for child in root["children"]:
        node = nodes[child]
        game_object = asset.objects[node["go_id"]].read_typetree()
        for reference in game_object["m_Component"]:
            component = asset.objects[ref(reference, "component")]
            if component.type.name != "MonoBehaviour":
                continue
            raw = component.get_raw_data()
            script_ref = struct.unpack_from("<iq", raw, 16)
            if script_ref not in classes:
                file_id, script_id = script_ref
                name = (
                    asset.externals[file_id - 1].path.rsplit("/", 1)[-1]
                    if file_id
                    else asset.name.rsplit("/", 1)[-1]
                )
                if name not in files:
                    files[name] = environment.load_file(str(UNITY / name))
                classes[script_ref] = files[name].objects[script_id].read_typetree()["m_ClassName"]
            if classes[script_ref] != "MyObject":
                continue
            # 偏移取自 APK 的 MyObject 字段及 GetDemandQuota/GetObjectPrize 原生取值链。
            products.append(
                dict(
                    runtimeIndex=len(products),
                    sourceComponentId=component.path_id,
                    sourceTransformId=child,
                    sourcePath=node["path"],
                    objectType=struct.unpack_from("<i", raw, 32)[0],
                    price=struct.unpack_from("<f", raw, 64)[0],
                    demandQuota=struct.unpack_from("<i", raw, 68)[0],
                    rawSHA256=hashlib.sha256(raw).hexdigest(),
                )
            )
    return products


def world_ui_anchors(nodes, rows, definition, progression):
    """从本场景真实输入文字槽和人物 MAX 引用导出锚点，不借用首店坐标或员工站位。"""
    components = {row["id"]: row for row in rows}
    result = dict(inputs={}, maxSlots={}, jobs={})

    def point(index):
        """保留 Unity 世界坐标，标签层在投影时统一反转 Z。"""
        node = nodes[index]
        x, y, z = node["world_pos"]
        return dict(x=x, y=y, z=z, sourceTransformId=index, sourcePath=node["path"])

    def maximum(key, row):
        """把真实 MAX 槽换算至角色渲染根局部空间，避免套用其他关卡的高度。"""
        index = ref(row["data"], "maxSlotTransform")
        if not index:
            return
        owner = nodes[row["node"]]
        local = (
            np.linalg.inv(np.asarray(owner["world_matrix"]))
            @ np.asarray(nodes[index]["world_matrix"])
        )[:3, 3]
        result["maxSlots"][key] = dict(
            sourceTransformId=index,
            sourcePath=nodes[index]["path"],
            sourceParent=owner["path"],
            localPosition=[-float(local[0]), float(local[1]), float(local[2])],
            nativeOwnerLocalPosition=local.tolist(),
        )

    player = next(row for row in rows if row["class"] == "PlayerHumanController")
    maximum("player", player)
    for station in definition["stations"]:
        row = components[station["sourceComponentId"]]
        for suffix in ("", "_2", "_3"):
            mat_id = ref(row["data"], "matInputInstance" + suffix)
            if not mat_id:
                continue
            mat = components[mat_id]
            index = ref(mat["data"], "requirementTextSlot")
            product_type = row["data"]["inputObjectType" + suffix]
            anchor = point(index)
            anchor.update(
                sourceMatInputComponentId=mat_id,
                sourceFactoryComponentId=row["id"],
                sourceObjectType=product_type,
            )
            result["inputs"].setdefault(station["id"], {})[PRODUCTS[product_type][0]] = anchor
    for job in definition["jobs"]:
        worker_id = job.get("sourceWorkerComponentId")
        pad_id = job.get("sourceComponentId")
        if not worker_id or worker_id not in components:
            continue
        worker = components[worker_id]
        maximum(job["id"], worker)
        if pad_id and pad_id in components:
            pad = components[pad_id]
            index = ref(pad["data"], "arrowSlot") or ref(pad["data"], "requirementTextSlot")
            if index:
                result["jobs"][job["id"]] = dict(
                    point(index),
                    sourceWorkerComponentId=worker_id,
                    sourceWorkerName=worker["name"],
                    sourcePadComponentId=pad_id,
                )
        elif progression.get("jobUiPrefab"):
            prefab = progression["jobUiPrefab"]
            if not prefab["identityWorldTransform"]:
                raise ValueError("动态招聘提示必须先核对完整世界变换，不能只叠加局部偏移")
            local = prefab["localPosition"]
            result["jobs"][job["id"]] = dict(
                x=job["x"] + local["x"],
                y=job.get("y", 0) + local["y"],
                z=job["z"] + local["z"],
                sourceAsset=prefab["sourceAsset"],
                sourceTransformId=prefab["sourceTransformId"],
                sourcePrefabGameObjectId=prefab["sourceGameObjectId"],
                sourcePrefabComponentId=prefab["sourceComponentId"],
                sourceWorkerComponentId=worker_id,
                sourceWorkerName=worker["name"],
                slotKind="requirementTextSlot",
            )
    return result


def save(file, value):
    """使用紧凑结构输出静态数据；发布器仍会做无损压缩。"""
    file.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")))


def ref(data, name):
    """仅使用当前场景内的真实对象引用，不猜外部引用的编号。"""
    value = data.get(name) or {}
    return value.get("m_PathID", 0) if value.get("m_FileID", 0) == 0 else 0


def quat(matrix):
    """将原旋转矩阵转换为 Cocos 四元数，包括接近 180 度的情况。"""
    r = matrix
    trace = np.trace(r)
    if trace > 0:
        size = math.sqrt(trace + 1) * 2
        q = [
            (r[2, 1] - r[1, 2]) / size,
            (r[0, 2] - r[2, 0]) / size,
            (r[1, 0] - r[0, 1]) / size,
            size / 4,
        ]
    else:
        i = int(np.argmax(np.diag(r)))
        j, k = (i + 1) % 3, (i + 2) % 3
        size = max(0.000001, math.sqrt(max(0, 1 + r[i, i] - r[j, j] - r[k, k])) * 2)
        q = [0.0, 0.0, 0.0, (r[k, j] - r[j, k]) / size]
        q[i] = size / 4
        q[j], q[k] = (r[j, i] + r[i, j]) / size, (r[k, i] + r[i, k]) / size
    return [float(value) for value in q]


def uv_data(nodes, index):
    """保留原场景槽的世界位置、旋转及缩放，供库存、排队和柜台共用。"""
    row = nodes[int(index)]
    matrix = REFLECT @ np.asarray(row["world_matrix"]) @ REFLECT
    scale = np.linalg.norm(matrix[:3, :3], axis=0)
    rotation = quat(matrix[:3, :3] / np.maximum(scale, 0.000001))
    x, y, z = row["world_pos"]
    return dict(
        id=index,
        name=row["name"],
        x=x,
        y=y,
        z=z,
        position=[x, y, -z],
        rotation=rotation,
        scale=scale.tolist(),
    )


def export(number, level, directory):
    """从相同 Unity 场景读取两个版本的设施；不以截图像素替代原世界坐标。"""
    from reference_progression import build_progression_contract
    from export_reference_interactions import build_interaction_contract

    folder = RESOURCE / f"store{number:02d}"
    prefix = ARCHIVE / "工作资料"
    source = json.loads((prefix / "关卡语义核对" / f"level{level:02d}.json").read_text())
    blend = json.loads((prefix / "提取" / f"level{level}.json").read_text())
    real = json.loads(
        (ARCHIVE / f"常规{number:02d}_Store_{number}" / "布局设施清单.json").read_text()
    )
    rows = json.loads((directory / f"level{level}-business.json").read_text())
    nodes = {int(i): row for i, row in source["nodes"].items()}
    by_go = {x["go_id"]: x for x in nodes.values()}
    by_id = {row["id"]: row for row in rows}
    by_node = defaultdict(list)
    for row in rows:
        by_node[row["node"]].append(row)
    environment = UnityPy.Environment()
    environment.path = str(UNITY)
    asset = environment.load_file(str(UNITY / f"level{level}"))
    products = native_product_values(asset, nodes, environment)

    def point(index):
        """提取只用于平面交互的 X/Z，原高度由具体商品槽保持。"""
        n = nodes.get(index)
        return dict(x=n["world_pos"][0], z=n["world_pos"][2]) if n else None

    def mark(n, field, fallback):
        """优先继承原组件引用点；缺引用时才使用明确的试玩备用站位。"""
        return point(ref(n, field)) or fallback

    def slots(path, classes):
        """沿真实设施子树读取原生槽顺序；收银原 Awake 明确包含未激活的排队槽。"""
        root = next(node["id"] for node in nodes.values() if node["path"] == path)
        return [
            dict(uv_data(nodes, row["node"]), slotIndex=index)
            for index, row in enumerate(
                ordered_components(
                    nodes,
                    rows,
                    root,
                    classes,
                    include_inactive="SlotCashierQueueController" in classes,
                )
            )
        ]

    def look_at_points(slot_list, klass):
        """逐槽读取原组件显式注视点，不把所有顾客统一转向设施中心。"""
        result = []
        for slot in slot_list:
            component = next(row for row in by_node[slot["id"]] if row["class"] == klass)
            index = ref(component["data"], "lookAtTransform")
            if index not in nodes:
                raise ValueError(f"{number}: 槽位缺少原注视点 {slot['id']}")
            result.append(uv_data(nodes, index))
        return result

    def nav_box(obj_id):
        """投影原 Unity NavMeshObstacle 世界边界，适配当前共享二维寻路器。"""
        obj = asset.objects.get(obj_id)
        if not obj or obj.type.name != "NavMeshObstacle":
            return None
        raw = obj.read_typetree()
        n = by_go.get(raw["m_GameObject"]["m_PathID"])
        if not n:
            return None
        center = np.array([raw["m_Center"][a] for a in "xyz"])
        size = np.array([raw["m_Extents"][a] for a in "xyz"])
        mat = np.array(n["world_matrix"])
        points = np.array(
            [
                (mat @ np.r_[center + size * np.array([a, b, c]), 1])[:3]
                for a in (-1, 1)
                for b in (-1, 1)
                for c in (-1, 1)
            ]
        )
        lo, hi = points.min(axis=0), points.max(axis=0)
        return dict(
            id=f"obstacle-{obj_id}",
            x1=float(lo[0]),
            x2=float(hi[0]),
            z1=float(lo[2]),
            z2=float(hi[2]),
        )

    facilities = []
    visual_slots = {}
    cashiers = {}
    used = set()
    matched = []
    for item in real["rendered_facilities"]:
        category = item["category"]
        if category not in CATEGORY:
            continue
        identity = "restored-" + item["name"]
        root = item["path"].lstrip("/")
        rows_for_node = by_node[item["id"]]
        controller = next(
            (
                row
                for row in rows_for_node
                if row["class"].startswith(("Factory", "Shelf", "Cashier"))
            ),
            None,
        )
        if not controller:
            raise ValueError(f"{number}: 无经营组件 {root}")
        data = controller["data"]
        x, y, z = item["world_pos"]
        kind = "plant" if category == "tree" else category
        product_type = data.get("shelfObjectType", data.get("outputObjectTypeToProduce"))
        product = PRODUCTS[product_type][0] if product_type in PRODUCTS else None
        if product_type is not None:
            used.add(product_type)
        inputs = {}
        groups = []
        for suffix in ("", "_2", "_3"):
            if "inputObjectType" + suffix not in data:
                continue
            t = data["inputObjectType" + suffix]
            used.add(t)
            pname = PRODUCTS[t][0]
            inputs[pname] = 1
            mat = by_id.get(ref(data, "matInputInstance" + suffix))
            if mat:
                ipath = nodes[mat["node"]]["path"]
                groups.append(
                    dict(productId=pname, objectType=t, slots=slots(ipath, {"SlotInputController"}))
                )
        customer_slots = slots(root, {"SlotShelfQueueController"})
        input_slots = slots(root, {"SlotInputShelfController"})
        output_slots = slots(root, {"SlotOutputController"})
        qslots = slots(root, {"SlotCashierQueueController"})
        obstacle_refs = data.get("navMeshObstacles") or []
        if isinstance(obstacle_refs, dict):
            obstacle_refs = [obstacle_refs]
        boxes = [shape for shape in (nav_box(r["m_PathID"]) for r in obstacle_refs) if shape]
        width, depth = 3.8, 3.8
        if boxes:
            width = max(b["x2"] for b in boxes) - min(b["x1"] for b in boxes)
            depth = max(b["z2"] for b in boxes) - min(b["z1"] for b in boxes)
        entry = dict(
            id=identity,
            name=PRODUCTS.get(product_type, ("", "收银台"))[1],
            kind=kind,
            product=product,
            x=x,
            y=y,
            z=z,
            width=width,
            depth=depth,
            active=True,
            unlocked=True,
            sourcePath="/" + root,
            sourceComponentId=controller["id"],
            sourceObjectType=product_type,
            navigationObstacles=boxes,
            usePoint=dict(x=x, z=z + max(3, depth / 2 + 2)),
            stock=0,
            capacity=1,
        )
        if customer_slots:
            entry["customerSlots"] = customer_slots
            entry["customerPoint"] = customer_slots[0]
            entry["lookAtPoints"] = look_at_points(customer_slots, "SlotShelfQueueController")
        if kind == "shelf":
            entry["capacity"] = len(input_slots) or 8
            entry["inputSlots"] = input_slots
            mats = ordered_components(nodes, rows, item["id"], {"MatShelfController"})
            if not mats:
                raise ValueError(f"{number}: 货架缺少原补货触发垫 {root}")
            entry["usePoint"] = point(mats[0]["node"])
            entry["stock"] = int(data["shelfAmount"])
        elif kind == "cashier":
            entry["usePoint"] = mark(data, "cashierSlot", entry["usePoint"])
            entry.update(queueSlots=qslots, queue=[], cash=0, progress=0, checkout=None)
            entry["customerPoint"] = qslots[0] if qslots else dict(x=x, z=z + 5)
            entry["lookAtPoints"] = look_at_points(qslots, "SlotCashierQueueController")
            entry["cashOutputSlots"] = output_slots
            index = ref(data, "boxTransformSlot")
            if index in nodes:
                s = uv_data(nodes, index)
                cashiers[identity] = dict(
                    sourceTransformId=index, position=s["position"], rotation=s["rotation"]
                )
        else:
            output = mark(data, "factoryOutputSlot", entry["usePoint"])
            entry["capacity"] = max(1, int(data.get("currentInputAndOutputLimit") or 4))
            entry["outputPoint"] = output
            entry["usePoint"] = output
            entry["duration"] = max(0.5, float(data.get("desiredProductionLength") or 3))
            if inputs:
                entry["recipe"] = inputs
                entry["inputs"] = dict.fromkeys(inputs, 0)
                entry["inputCapacity"] = entry["capacity"]
                entry["inputPoint"] = mark(
                    data, "factoryInputSlot", dict(x=x, z=z - max(3, depth / 2 + 1))
                )
                if groups and groups[0]["slots"]:
                    g = groups[0]["slots"][0]
                    entry["inputPoint"] = dict(x=g["x"], z=g["z"])
            else:
                entry["stock"] = int(data.get("currentOutputAmount") or 0)
                entry["regrowDuration"] = entry["duration"]
                entry["regrow"] = 0
        facilities.append(entry)
        visual_slots[identity] = dict(
            inputSlots=input_slots, outputSlots=output_slots, inputGroups=groups
        )
        matched.append((root, identity))

    progression = build_progression_contract(number, source, rows, facilities)
    interactions = build_interaction_contract(number, source, rows, facilities)
    for station in facilities:
        station.update(progression["stationInitialStates"][station["id"]])
        if station["id"] in interactions["cashPickupAreas"]:
            station["cashPickupArea"] = interactions["cashPickupAreas"][station["id"]]

    # 静态几何保留自己的原路径，再按已核对的进度对象关联真实解锁条件。
    original_scene = json.loads((folder / "scene.json").read_text())
    for node in original_scene["nodes"]:
        path = node["name"].lstrip("/")
        extras = node.setdefault("extras", {})
        extras["facilityId"] = None
        extras.pop("activationStageIds", None)
        extras.pop("initiallyActive", None)
        for root, identity in matched:
            if path == root or path.startswith(root + "/"):
                extras.update(facilityId=identity, sourceRoot="/" + root)
                break
        for visual_root in sorted(progression["visualActivation"], reverse=True):
            if node["name"] == visual_root or node["name"].startswith(visual_root + "/"):
                extras.update(progression["visualActivation"][visual_root])
                break
    original_scene["nodes"] = [
        n for n in original_scene["nodes"] if "/mat_Placeholder(Clone)" not in n["name"]
    ]
    save(folder / "scene.json", original_scene)

    manager_row = next(x for x in rows if x["class"] == "CustomerManager")
    manager = manager_row["data"]
    demands = ordered_components(nodes, rows, manager_row["node"], {"CustomerDemand"})
    spawns = [point(r["m_PathID"]) for r in manager["customerSpawnPointList"]]
    exits = [point(r["m_PathID"]) for r in manager["exitPointList"]]
    spawns = [p for p in spawns if p]
    exits = [p for p in exits if p]
    spawn = next(x for x in source["roots"] if x["name"] == "PLAYER")["world_pos"]
    player = dict(x=spawn[0], z=spawn[2])
    map_bounds = {
        3: dict(minX=-70, maxX=33, minZ=-73, maxZ=88),
        13: dict(minX=-12, maxX=126, minZ=-66, maxZ=116),
    }[number]
    # 保留原出生与退出坐标，通过扩展寻路边界容纳店外道路，不能把原出口夹到店门前。
    for p in [
        *spawns,
        *exits,
        *(slot["initialPosition"] for slot in progression["customerActivationSlots"]),
    ]:
        map_bounds["minX"] = min(map_bounds["minX"], p["x"] - NAVIGATION_CLEARANCE)
        map_bounds["maxX"] = max(map_bounds["maxX"], p["x"] + NAVIGATION_CLEARANCE)
        map_bounds["minZ"] = min(map_bounds["minZ"], p["z"] - NAVIGATION_CLEARANCE)
        map_bounds["maxZ"] = max(map_bounds["maxZ"], p["z"] + NAVIGATION_CLEARANCE)
    camera = blend["camera"]
    c = camera["local_position"]
    result = dict(
        id=f"minimart-apk-1.89.5-store{number:02d}",
        datasetRoot=f"mm/store{number:02d}",
        productCatalog={
            PRODUCTS[t][0]: dict(
                name=PRODUCTS[t][1],
                color=PRODUCTS[t][2],
                price=products[t]["price"],
                objectType=t,
                demandQuota=products[t]["demandQuota"],
            )
            for t in sorted(used)
        },
        customerDemand=dict(
            # APK 内置 RC_PatienceTimerData 在第 1 店起启用程序单；原脚本单仅作空候选回退。
            mode="procedural",
            orders=[
                dict(
                    id=f"native-{row['id']}",
                    types=row["data"]["objectTypeList"],
                    required=row["data"]["objectTypeReqList"],
                )
                for row in demands
            ],
            productTypes={t: PRODUCTS[t][0] for t in used},
            basicDemandUpToIndex=manager["basicDemandUpToIndex"],
            startProceduralFromIndex=manager["startProceduralFromIndex"],
            startCodeProceduralFromIndex=manager["startCodeProceduralFromIndex"],
        ),
        playerSpawn=player,
        initialCash=progression["initialCash"],
        stations=facilities,
        stages=progression["stages"],
        jobs=progression["jobs"],
        initialUnlockedStages=progression["initialUnlockedStages"],
        customerSpawns=spawns,
        customerExits=exits,
        customerActivationSlots=progression["customerActivationSlots"],
        facilityTransforms={},
        cameraHighlights=progression["cameraHighlights"],
        cameraLandmarks={},
        completionStageId=progression["completionStageId"],
        upgradeRules=progression["upgradeRules"],
        interactionAreas=interactions["interactionAreas"],
        camera=dict(
            offset=dict(x=c["x"] - spawn[0], y=c["y"], z=-c["z"] + spawn[2]),
            orthoHeight=camera["orthographic_size"],
        ),
        navigation=dict(bounds=map_bounds, obstacles=[]),
        simulation=dict(maxCustomers=None, customerNavigationRadius=CUSTOMER_NAVIGATION_RADIUS),
    )
    # 开局、地贴、招聘与人口均来自本店实际进度；独立试玩不注入跨店钱包或测试库存。
    save(folder / "level-definition.json", result)
    save(folder / "interaction-slots.json", visual_slots)
    save(folder / "checkout-anchors.json", dict(cashiers=cashiers))
    save(folder / "world-ui-anchors.json", world_ui_anchors(nodes, rows, result, progression))
    audit = ROOT / "fidelity-audit/reference-stores"
    audit.mkdir(parents=True, exist_ok=True)
    evidence = dict(
        sourceScene=f"Store_{number} / level{level}",
        queueRule=dict(
            nativeAwake="CashierController.Awake 0x206e2e8..0x206e348",
            nativeSelection="CashierController.GetQueueSlot 0x206f238..0x206f2bc",
            rule="GetComponentsInChildren(true) 子树顺序决定 slotIndex，不能使用组件文件顺序。",
        ),
        cashiers=[
            dict(
                sourceComponentId=station["sourceComponentId"],
                sourcePath=station["sourcePath"],
                queueSlots=station["queueSlots"],
                lookAtPoints=station["lookAtPoints"],
            )
            for station in facilities
            if station["kind"] == "cashier"
        ],
        customerManager=dict(sourceComponentId=manager_row["id"], data=manager),
        nativeDemands=demands,
        progression=progression["sourceEvidence"],
        boundaries=progression["boundaries"],
        products=[products[t] for t in sorted(used)],
        pricingScope=dict(
            source="本场景 MyObjectManager.GetComponentsInChildren<MyObject> 枚举索引与原序列化字段",
            rawOffsets=dict(objectType=32, price=64, demandQuota=68),
            remoteConfig="APK 默认价格表 isOverride=false/useDefault=0/useCached=0；未提供远端覆盖。",
            nativeAdjuster="ItemPricesAdjuster.Awake 0x1f8345c；仅 HasRemoteValue 或 isOverride 才应用",
            remoteLookup="RC_ItemPrices.TryFind 按 MyObject.objectType 首次匹配；不按 runtimeIndex 取 RC 行。",
        ),
    )
    (audit / f"layout-source-contracts-{number:02d}.json").write_text(
        json.dumps(evidence, ensure_ascii=False, indent=2) + "\n"
    )
    print(
        number,
        len(facilities),
        len(original_scene["nodes"]),
        len(spawns),
        [(x["id"], x.get("recipe")) for x in facilities if x.get("recipe")],
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--contracts", type=Path, required=True, help="已从同一 Unity 场景读出的经营组件 JSON"
    )
    args = parser.parse_args()
    for number, level in ((3, 3), (13, 18)):
        export(number, level, args.contracts)
