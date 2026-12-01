"""为文兄关1生成轻量场景环境和 Creator 原生网格，复用同一批单位盒素材。"""

from __future__ import annotations

import json
from pathlib import Path

from generate_editor_mesh_assets import GeneratorOptions, boxes_geometry, generate_assets

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "temp/wenxiong-plan"
OUTPUT = ROOT / "cocos-first/assets/editor-models-wenxiong1"
ROOM_BOUNDS = {"minX": -67.17, "maxX": 81.42, "minZ": -35.8, "maxZ": 30.54}
ROOM_DEPTH = ROOM_BOUNDS["maxZ"] - ROOM_BOUNDS["minZ"]
ROOM_DEPTH_SCALE = ROOM_DEPTH / 62.34
ROOM_CENTER_RENDER_Z = -(ROOM_BOUNDS["minZ"] + ROOM_BOUNDS["maxZ"]) / 2


def make_environment():
    """保留白板分区与通道，只用低矮环境强调布局，避免遮挡货架和人物。"""
    palette = [
        ("CreamFloor", "#f5edda"),
        ("BlueFloor", "#e3ecf8"),
        ("GreenFloor", "#e3f1df"),
        ("Sandstone", "#deb66d"),
        ("SandstoneShade", "#ab7955"),
        ("WhiteWall", "#fffaf0"),
        ("OfferingGold", "#e7cb80"),
        ("Slate", "#647684"),
    ]
    materials = []
    meshes = []

    for index, (name, color) in enumerate(palette):
        channels = [int(color[offset : offset + 2], 16) / 255 for offset in (1, 3, 5)]
        materials.append({"name": name, "image": None, "color": [*channels, 1]})
        part = boxes_geometry([([0, 0, 0], [1, 1, 1])], index)
        part["uvs"] = [0, 0, 1, 0, 1, 1, 0, 1] * 6
        meshes.append([part])

    nodes = []
    obstacles = []
    north_z = -ROOM_BOUNDS["maxZ"]
    south_z = -ROOM_BOUNDS["minZ"]
    task_center_z = {}

    def box(name, material, position, size, *, obstacle=False, extras=None):
        """实例化单位盒；碰撞仅登记真实挡路的基座和墙体，不覆盖通道。"""
        node = {
            "name": f"/WenxiongEnvironment/{name}",
            "mesh": material,
            "translation": list(position),
            "scale": list(size),
            "extras": {"environment": True, **(extras or {})},
        }
        nodes.append(node)

        if obstacle:
            x, _, render_z = position
            width, _, depth = size
            obstacles.append(
                {
                    "id": f"environment:{name}",
                    "x1": x - width / 2,
                    "x2": x + width / 2,
                    "z1": -render_z - depth / 2,
                    "z2": -render_z + depth / 2,
                }
            )

    def wall(name, x1, z1, x2, z2):
        """把边界线转成半米厚低墙，允许上方入口和中央通道保持开放。"""
        box(
            name,
            5,
            ((x1 + x2) / 2, 0.7, (z1 + z2) / 2),
            (max(0.5, abs(x2 - x1)), 1.4, max(0.5, abs(z2 - z1))),
            obstacle=True,
        )

    box("地形/奶油底板", 0, (7.125, -0.52, ROOM_CENTER_RENDER_Z), (148.59, 0.8, ROOM_DEPTH))
    box(
        "地形/左区蓝色地坪",
        1,
        (-38.655, -0.06, ROOM_CENTER_RENDER_Z),
        (57.03, 0.2, ROOM_DEPTH - 0.54),
    )
    box(
        "地形/右区绿色地坪", 2, (35.64, -0.06, ROOM_CENTER_RENDER_Z), (90.0, 0.2, ROOM_DEPTH - 0.54)
    )
    box("地形/中央连通带", 0, (-10.14, 0.08, 1), (10, 0.08, 18))

    wall("边界/西侧", -67.17, north_z, -67.17, south_z)
    wall("边界/南侧", -67.17, south_z, 81.42, south_z)
    wall("边界/东侧", 81.42, north_z, 81.42, south_z)
    wall("边界/北侧左入口之后", -54.85, north_z, -10.14, north_z)
    wall("边界/北侧右入口之前", -10.14, north_z, -4.065, north_z)
    wall("边界/北侧右入口之后", 7.935, north_z, 81.42, north_z)
    wall("分区/中央上段", -10.14, north_z, -10.14, -8)
    wall("分区/中央下段", -10.14, 10, -10.14, south_z)

    for name, center_x in (("左入口", -60.855), ("右入口", 1.935)):
        for side in (-1, 1):
            box(
                f"入口/{name}/门柱{side}",
                5,
                (center_x + side * 5.6, 3, north_z),
                (0.7, 6, 0.8),
                obstacle=True,
            )

        box(f"入口/{name}/门楣", 3, (center_x, 6.1, north_z), (12, 0.9, 1.1))
        box(f"入口/{name}/门槛", 0, (center_x, 0.035, north_z), (10.4, 0.07, 3.0))

    box("景观/金字塔底座", 3, (-82.5, -0.2, 1), (29, 0.4, 62))

    for layer in range(6):
        width = 27 - layer * 3.8
        depth = 57 - layer * 7.8
        center_y = 1.2 + layer * 2.2
        top_y = center_y + 1.2
        box(
            f"景观/金字塔第{layer + 1}级",
            3 if layer % 2 == 0 else 6,
            (-82.5, center_y, 1),
            (width, 2.4, depth),
            obstacle=layer == 0,
        )

        for side in (-1, 1):
            box(
                f"景观/金字塔第{layer + 1}级横边{side}",
                4,
                (-82.5, top_y + 0.04, 1 + side * (depth / 2 - 0.12)),
                (width, 0.08, 0.24),
            )
            box(
                f"景观/金字塔第{layer + 1}级纵边{side}",
                4,
                (-82.5 + side * (width / 2 - 0.12), top_y + 0.04, 1),
                (0.24, 0.08, depth - 0.48),
            )

    box("区域/尸体区域地面", 0, (-59.925, 0.18, -5.94), (14.0, 0.04, 5.0))
    box("区域/展示区域地面", 0, (-59.925, 0.18, 1.56), (14.0, 0.04, 9.2))

    for name, center_z, stage in (
        ("棉田一", 21.0, "firstHarvest"),
        ("棉田二", 28.2, "secondHarvest"),
    ):
        box(
            f"区域/{name}地面",
            0,
            (-52.86, 0.18, center_z),
            (28.62, 0.04, 6.6),
            extras={"activationStageIds": [stage], "initiallyActive": False},
        )

    for name, old_center_z, task_id in (
        ("树脂祭祀区", -21.27, "milkOffering"),
        ("香膏祭祀区", 0.63, "butterOffering"),
        ("蜡烛祭祀区", 22.53, "mozzarellaOffering"),
    ):
        center_z = ROOM_CENTER_RENDER_Z + (old_center_z - 0.63) * ROOM_DEPTH_SCALE
        task_center_z[task_id] = -center_z
        box(
            f"任务/{name}/提交平台",
            6,
            (75.195, 0.11, center_z),
            (11.4, 0.22, 17.0 * ROOM_DEPTH_SCALE),
        )
        box(
            f"任务/{name}/后方矮台",
            3,
            (79.1, 1.0, center_z),
            (2.4, 2.0, 12.0 * ROOM_DEPTH_SCALE),
        )

        for side in (-1, 1):
            box(
                f"任务/{name}/侧边标记{side}",
                5,
                (75.195, 0.24, center_z + side * 8.0 * ROOM_DEPTH_SCALE),
                (10.8, 0.25, 0.3),
            )

    return {
        "meshes": meshes,
        "materials": materials,
        "nodes": nodes,
        "navigationObstacles": obstacles,
        "layout": {
            "roomBounds": dict(ROOM_BOUNDS),
            "innerWallThickness": 0.5,
            "wallExtension": 0,
            "southExtension": 4,
            "cottonCenterX": -52.86,
            "taskCenterZ": task_center_z,
            "cottonCenterZ": {"firstHarvest": -21.0, "secondHarvest": -28.2},
            "doorZ": -north_z,
        },
    }


def main():
    """输出运行时几何并调用原生资源生成器；已有导入元信息只读，不手写 UUID。"""
    WORK.mkdir(parents=True, exist_ok=True)
    geometry = make_environment()
    geometry_path = WORK / "environment-geometry.json"
    geometry_path.write_text(json.dumps(geometry, ensure_ascii=False, indent=2) + "\n")
    source_root = WORK / "environment-source"
    source_root.mkdir(parents=True, exist_ok=True)
    (source_root / "scene.json").write_text(
        json.dumps(geometry, ensure_ascii=False, indent=2) + "\n"
    )
    result = generate_assets(
        GeneratorOptions(
            resource_root=source_root,
            output_root=OUTPUT,
            scene_name="WenxiongEnvironment",
            model_basename="wenxiong-environment",
            creator_meta=True,
        )
    )
    mapping = json.loads((OUTPUT / "mesh-map.json").read_text())
    mapping["source"] = "文兄关1自定义环境：同一单位盒网格的原生作者实例"
    (OUTPUT / "mesh-map.json").write_text(json.dumps(mapping, ensure_ascii=False, indent=2) + "\n")
    (WORK / "environment-map-input.json").write_text(
        json.dumps(mapping, ensure_ascii=False, indent=2) + "\n"
    )
    print(
        json.dumps(
            {**result, "environmentNodes": len(geometry["nodes"]), "geometry": str(geometry_path)}
        )
    )


if __name__ == "__main__":
    main()
