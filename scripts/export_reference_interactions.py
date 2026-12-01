"""从两张原场景的 Mat 组件与 Collider 导出独立交互区，禁止用工作站位代替物理盒。"""

from __future__ import annotations

import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path

import numpy as np
import UnityPy

ROOT = Path(__file__).resolve().parents[1]
UNITY = ROOT / "work/base-res/assets/bin/Data"
SEMANTIC = Path.home() / "Documents/ChatGPT/rok/outputs/minimart-all/工作资料/关卡语义核对"


def point(value):
    """保留 Unity 世界逻辑坐标；只有 Creator 渲染层才翻转 Z 轴。"""
    return dict(zip(("x", "y", "z"), (float(item) for item in value[:3])))


def local_vector(value):
    """把原序列化向量转换为可做齐次矩阵运算的数组。"""
    return np.array([value.get(axis, 0) for axis in ("x", "y", "z")], dtype=float)


def collider_shape(collider, node):
    """将原盒或球胶囊投影至玩家接触平面，保留实际偏心、缩放与旋转。"""
    data = collider["data"]
    matrix = np.asarray(node["world_matrix"], dtype=float)
    center = local_vector(data["m_Center"])
    result = dict(corners=[])
    if collider["class"] == "BoxCollider":
        half = local_vector(data["m_Size"]) / 2
        result["corners"] = [
            point(matrix @ np.append(center + half * [x, 0, z], 1))
            for x, z in ((-1, -1), (1, -1), (1, 1), (-1, 1))
        ]
    elif collider["class"] in ("SphereCollider", "CapsuleCollider"):
        direction = int(data.get("m_Direction", 1))
        scale = np.linalg.norm(matrix[:3, :3], axis=0)
        radial_scale = max(scale[index] for index in range(3) if index != direction)
        radius = float(data["m_Radius"]) * radial_scale
        axis = np.zeros(3)
        axis[direction] = max(0, float(data.get("m_Height", 0)) / 2 - data["m_Radius"])
        if collider["class"] == "SphereCollider":
            radius = float(data["m_Radius"]) * max(scale)
            axis[:] = 0
        result["capsule"] = dict(
            start=point(matrix @ np.append(center - axis, 1)),
            end=point(matrix @ np.append(center + axis, 1)),
            radius=radius,
        )
    else:
        raise ValueError(f"不支持的原交互 Collider：{collider['class']}")
    return result


def build_interaction_contract(number, source, rows, facilities):
    """按显式 Mat 输入引用及原工厂子树建立契约，供唯一关卡导出入口合并。"""
    level = {3: 3, 13: 18}[number]
    dataset = f"mm/store{number:02d}"
    nodes = {int(key): value for key, value in source["nodes"].items()}
    by_go = {node["go_id"]: node for node in nodes.values()}
    components = {row["id"]: row for row in rows}
    asset_path = UNITY / f"level{level}"
    asset = UnityPy.Environment().load_file(str(asset_path))
    colliders = defaultdict(list)
    for obj in asset.objects.values():
        if obj.type.name not in ("BoxCollider", "SphereCollider", "CapsuleCollider"):
            continue
        data = obj.read_typetree()
        colliders[data["m_GameObject"]["m_PathID"]].append(
            dict(id=obj.path_id, **{"class": obj.type.name}, data=data)
        )
    product_types = {}
    for station in facilities:
        row = components[station["sourceComponentId"]]
        data = row["data"]
        object_type = data.get("shelfObjectType", data.get("outputObjectTypeToProduce"))
        if object_type is not None:
            product_types[object_type] = station["product"]
    evidence = dict(
        source=f"APK 1.89.5 level{level}",
        assetSHA256=hashlib.sha256(asset.reader.bytes).hexdigest(),
        coordinateSystem="Unity 世界逻辑坐标；运行时设施编辑矩阵只应用一次",
        facilities=[],
        doors=[],
        player=[],
    )

    def mats(component, station, side, product="", allow_disabled=False):
        """只读取业务组件同物体的实际 Collider，记录非 Trigger 山羊盒而不错误丢弃。"""
        node = nodes[component["node"]]
        shapes = []
        for collider in colliders[node["go_id"]]:
            if not collider["data"]["m_Enabled"] and not allow_disabled:
                continue
            shape = collider_shape(collider, node)
            shape.update(
                contactId=f"{dataset}:{station['id']}:{side}:{component['id']}:{collider['id']}",
                product=product,
            )
            shapes.append(shape)
            evidence["facilities"].append(
                dict(
                    stationId=station["id"],
                    side=side,
                    componentId=component["id"],
                    componentClass=component["class"],
                    transformId=node["id"],
                    path=node["path"],
                    collider=collider,
                    worldMatrix=node["world_matrix"],
                    shape=shape,
                )
            )
        if not shapes:
            raise ValueError(f"原交互组件没有有效 Collider：{node['path']}")
        return shapes

    result, cash_areas = {}, {}
    for station in facilities:
        component = components[station["sourceComponentId"]]
        root = nodes[component["node"]]
        prefix = root["path"] + "/"
        children = [row for row in rows if nodes[row["node"]]["path"].startswith(prefix)]
        area = dict(dataset=dataset, root=point(root["world_pos"]), input=[], output=[])
        data = component["data"]
        if station["kind"] == "cashier":
            # 柜台原根盒启动时关闭，原排队事件开启它；PlayerDetector 球仅用于提醒。
            area["service"] = mats(component, station, "service", allow_disabled=True)
            output = components[data["matCashOutputInstance"]["m_PathID"]]
            area["cash"] = mats(output, station, "cash")
            cash_areas[station["id"]] = area["cash"][0]["corners"]
        elif station["kind"] == "shelf":
            for child in children:
                if child["class"] == "MatShelfController":
                    area["input"].extend(mats(child, station, "input", station["product"]))
        else:
            for suffix in ("", "_2", "_3"):
                pointer = data.get("matInputInstance" + suffix)
                if not pointer or not pointer["m_PathID"]:
                    continue
                if pointer["m_FileID"]:
                    raise ValueError("工厂输入 Mat 不在当前场景，拒绝猜测外部实例")
                product = product_types[data["inputObjectType" + suffix]]
                area["input"].extend(
                    mats(components[pointer["m_PathID"]], station, "input", product)
                )
            for child in children:
                if child["class"] == "MatOutputController":
                    area["output"].extend(mats(child, station, "output", station["product"]))
            if not area["output"]:
                raise ValueError(f"原工厂缺少输出 Mat：{root['path']}")
        result[station["id"]] = area
    for go_id, records in colliders.items():
        node = by_go.get(go_id)
        if not node:
            continue
        for collider in records:
            record = dict(
                transformId=node["id"],
                path=node["path"],
                collider=collider,
                worldMatrix=node["world_matrix"],
            )
            if node["name"].startswith("Door_Sliding"):
                evidence["doors"].append(record)
            if node["path"].startswith("PLAYER/") and collider["class"] == "CapsuleCollider":
                evidence["player"].append(record)
    return dict(interactionAreas=result, cashPickupAreas=cash_areas, evidence=evidence)


def main():
    """独立生成可审计契约；最终资源由关卡唯一导出器统一写入，避免并行覆盖。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--contracts", type=Path, required=True)
    args = parser.parse_args()
    for number, level in ((3, 3), (13, 18)):
        source = json.loads((SEMANTIC / f"level{level:02d}.json").read_text())
        rows = json.loads((args.contracts / f"level{level}-business.json").read_text())
        definition = json.loads(
            (
                ROOT / f"cocos-first/assets/resources/mm/store{number:02d}/level-definition.json"
            ).read_text()
        )
        contract = build_interaction_contract(number, source, rows, definition["stations"])
        path = ROOT / f"fidelity-audit/reference-stores/store{number:02d}-interaction-contract.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(contract, ensure_ascii=False, indent=2) + "\n")
        print(
            json.dumps(
                dict(
                    store=number,
                    facilities=len(contract["interactionAreas"]),
                    mats=len(contract["evidence"]["facilities"]),
                )
            )
        )


if __name__ == "__main__":
    main()
