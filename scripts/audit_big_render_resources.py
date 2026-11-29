"""核对 Big_Store_1 实际商品、原始网格与生产姿态的完整性，输出可追溯资源审计。"""

from pathlib import Path
import hashlib
import json
import math

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "cocos-first/assets/resources/mm/big-store1"
AUDIT = ROOT / "fidelity-audit/mobile-first-level/render"


def read_json(path):
    """读取本地导出的证据或运行时资源，保持源文件不被审计过程修改。"""
    return json.loads(path.read_text())


def sha256(path):
    """记录资源内容哈希，便于后续确认普通旧店资源或新导出数据是否变化。"""
    return hashlib.sha256(path.read_bytes()).hexdigest()


def finite(values):
    """拒绝非法坐标分量，避免动画数据中的非有限数破坏整张动态网格。"""
    return all(math.isfinite(value) for value in values)


products = read_json(DATA / "products.json")
icons = read_json(DATA / "ui-icons/manifest.json")["icons"]
registry = read_json(AUDIT / "product-components.json")
business = read_json(AUDIT.parent / "scene21-business-components.json")
actual_types = set()
for station in business:
    if not station["path"].startswith("/BigMart01/"):
        continue
    data = station["data"]
    for field in [
        "outputObjectTypeToProduce",
        "inputObjectType",
        "inputObjectType_2",
        "shelfObjectType",
    ]:
        if field in data:
            actual_types.add(data[field])

by_type = {product["objectType"]: key for key, product in products["products"].items()}
assert set(by_type) == actual_types, {
    "missing": sorted(actual_types - set(by_type)),
    "unused": sorted(set(by_type) - actual_types),
}
assert set(icons) == set(products["products"])

product_rows = []
for key, product in products["products"].items():
    count = len(product["positions"]) // 3
    assert count > 0 and finite(product["positions"]) and finite(product["normals"])
    assert len(product["normals"]) == len(product["positions"])
    assert len(product["uvs"]) == count * 2
    for part in product["submeshes"]:
        assert all(0 <= index < count for index in part["indices"])
        assert part["material"] in products["materials"]
    candidates = [
        row for row in registry if row["objectType"] == product["objectType"] and not row["unused"]
    ]
    source = candidates[0]
    product_rows.append(
        {
            "id": key,
            "objectType": product["objectType"],
            "sourceMesh": product["source_name"],
            "sourceMeshId": product["source_mesh_id"],
            "vertices": count,
            "triangles": product["triangles"],
            "sourceObject": source["name"],
            "componentId": source["id"],
            "serializedPrefabPrice": source["price"],
            "icon": icons[key],
        }
    )

for texture in products["textures"].values():
    assert (DATA / texture["file"]).is_file()

scene = read_json(DATA / "scene.json")
scene_paths = {node["name"] for node in scene["nodes"]}
scene_nodes = {node["name"]: node for node in scene["nodes"]}
props = read_json(DATA / "props.json")
prop_rows = []
for item in props["items"]:
    assert item["stationId"]
    assert item["idleClip"] in item["clips"]
    assert item["workClip"] in item["clips"]
    for topology in item["topology"]:
        assert "/" + topology["sourcePath"] in scene_paths
        if scene_nodes["/" + topology["sourcePath"]]["extras"].get("runtimeVisible") is False:
            assert topology["defaultVisible"] is False
    for clip in item["clips"].values():
        assert clip["duration"] >= 0 and len(clip["frames"]) == len(clip["times"])
        assert len(clip["frames"]) >= 1
        for frame in clip["frames"]:
            assert len(frame) == len(item["topology"])
            for geometry, topology in zip(frame, item["topology"]):
                assert len(geometry) == len(topology["normals"]) and finite(geometry)
    if "delivery" in item:
        cargo = item["delivery"]["cargoAnimation"]
        assert len(cargo["frames"]) == len(cargo["times"])
        for frame in cargo["frames"]:
            assert len(frame) == len(item["delivery"]["sourceSlotTransformIds"])
            for slot in frame:
                assert (
                    finite(slot["position"]) and finite(slot["scale"]) and finite(slot["rotation"])
                )
                assert abs(sum(value * value for value in slot["rotation"]) - 1) < 1e-5
    prop_rows.append(
        {
            "stationId": item["stationId"],
            "sourcePath": item["sourcePath"],
            "sourceAnimatorId": item["sourceAnimatorId"],
            "idleClip": item["idleClip"],
            "workClip": item["workClip"],
            "renderers": len(item["topology"]),
        }
    )

report = {
    "sourceVersion": "My Mini Mart 1.89.5",
    "scene": "Assets/__Funflare/Scenes/BigMarts/Big_Store_1.unity",
    "productCount": len(product_rows),
    "products": product_rows,
    "productionAnimatorCount": sum("delivery" not in item for item in props["items"]),
    "animatedObjectCount": len(prop_rows),
    "delivery": [
        {
            "stationId": item["stationId"],
            "bodyAnimatorId": item["delivery"]["bodyAnimatorId"],
            "cargoAnimatorId": item["delivery"]["cargoAnimatorId"],
            "sourceTruckMatId": item["delivery"]["sourceTruckMatId"],
            "cargoSlotCount": len(item["delivery"]["sourceSlotTransformIds"]),
            "departureTween": item["delivery"]["departureTween"],
            "returnTween": item["delivery"]["returnTween"],
            "returnAnimationRate": item["delivery"]["returnAnimationRate"],
            "transition": item["delivery"]["transition"],
        }
        for item in props["items"]
        if "delivery" in item
    ],
    "productionAnimators": prop_rows,
    "resourceSha256": {
        name: sha256(DATA / name) for name in ["products.json", "props.json", "ui-icons.json"]
    },
    "classicResourceSha256": {
        name: sha256(DATA.parent / name)
        for name in ["products.json", "props.json", "ui-icons.json"]
    },
    "notes": [
        "商品类型集合来自本场景生产设施与含继承类的真实货架字段，不把全局注册表当关卡商品。",
        "商品直接导出原 Addressables 网格、子网格、材质与 Sprite，不使用盒子替代。",
        "生产设施逐一读取自身 AnimatorController 的原片段，不套用旧店动作名称。",
        "Plant_Water 控制器沿用 Plant_Idle，但其九条植物轨道与水泵骨骼无绑定，空闲保持原姿态。",
        "serializedPrefabPrice 仅为原预制数据证据，最终经营价格由本店 RemoteConfig 表另行决定。",
        "Mozzarella 的 machine_idle 原时长为零，仅包含一帧静止姿态，保留原值。",
    ],
}
(AUDIT / "resource-audit.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))
print(
    json.dumps(
        {
            "products": len(product_rows),
            "productionAnimators": report["productionAnimatorCount"],
            "animatedObjects": report["animatedObjectCount"],
            "geometry": "原网格与索引通过",
            "worldPaths": "所有动画叶路径均存在静态编排源",
        },
        ensure_ascii=False,
    )
)
