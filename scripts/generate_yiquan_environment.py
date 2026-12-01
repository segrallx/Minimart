"""按一权关已确认色块图生成可持久编辑的地坪、低墙、双右门及规划装饰。"""

from __future__ import annotations

import json
from pathlib import Path

from generate_editor_mesh_assets import GeneratorOptions, boxes_geometry, generate_assets

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "temp/yiquan-plan"
OUTPUT = ROOT / "cocos-first/assets/editor-models-yiquan1"
ROOM_BOUNDS = {"minX": -42, "maxX": 42, "minZ": -48, "maxZ": 48}
NAVIGATION_BOUNDS = {"minX": -43, "maxX": 51, "minZ": -49, "maxZ": 49}


def make_environment():
    """保留当前色块的凹边界和双右门，规划线不引入尸体或额外生产机制。"""
    palette = [
        ("NeutralFloor", "#e9e5db"),
        ("WarmFloor", "#f7edda"),
        ("ExpansionFloor", "#dce6eb"),
        ("Sandstone", "#d8b274"),
        ("SandstoneShade", "#a47c4d"),
        ("WhiteWall", "#f7f0df"),
        ("AltarGold", "#ead28b"),
        ("CottonGround", "#a9c985"),
        ("CottonWhite", "#fff9ec"),
        ("CottonStem", "#719258"),
        ("PlanningLine", "#b89b59"),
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
    area2 = {"activationStageIds": ["area2"], "initiallyActive": False}
    cotton = {"activationStageIds": ["cotton"], "initiallyActive": False}

    def box(name, material, source_x, source_z, width, depth, *, y=0, height=0.1, extras=None):
        """由原图中心坐标生成 Creator 世界变换；平面单位不因模型资源而缩放。"""
        nodes.append(
            {
                "name": f"/YiquanEnvironment/{name}",
                "mesh": material,
                "translation": [source_x - 42, y, 48 - source_z],
                "scale": [width, height, depth],
                "extras": {"environment": True, **(extras or {})},
            }
        )

    def obstacle(name, x1, z1, x2, z2):
        """用原图坐标登记静态导航阻挡，与可见墙体共用同一套坐标变换。"""
        obstacles.append(
            {
                "id": f"environment:{name}",
                "x1": min(x1, x2) - 42,
                "x2": max(x1, x2) - 42,
                "z1": min(z1, z2) - 48,
                "z2": max(z1, z2) - 48,
            }
        )

    def wall(name, x1, z1, x2, z2):
        """沿确认的外轮廓放置半格低墙，并登记同宽碰撞，不封堵上下两个右门。"""
        width, depth = max(0.5, abs(x2 - x1)), max(0.5, abs(z2 - z1))
        x, z = (x1 + x2) / 2, (z1 + z2) / 2
        box(name, 5, x, z, width, depth, y=0.65, height=1.3)
        obstacle(name, x - width / 2, z - depth / 2, x + width / 2, z + depth / 2)

    for index, (x, z, width, depth) in enumerate(
        ((14, 0, 70, 23), (0, 23, 84, 25), (0, 48, 84, 30), (14, 78, 70, 18)), 1
    ):
        box(
            f"地形/原色块底板{index}",
            0,
            x + width / 2,
            z + depth / 2,
            width,
            depth,
            y=-0.45,
            height=0.8,
        )
        box(
            f"地形/{'初始暖色' if z < 48 else '扩建蓝灰'}地坪{index}",
            1 if z < 48 else 2,
            x + width / 2,
            z + depth / 2,
            width,
            depth,
            y=-0.025,
            height=0.06,
            extras=None if z < 48 else area2,
        )

    for name, x1, z1, x2, z2 in (
        ("边界/南墙", 14, 0, 84, 0),
        ("边界/下左凹边竖墙", 14, 0, 14, 23),
        ("边界/下左凹边横墙", 0, 23, 14, 23),
        ("边界/西墙", 0, 23, 0, 78),
        ("边界/上左凹边横墙", 0, 78, 14, 78),
        ("边界/上左凹边竖墙", 14, 78, 14, 96),
        ("边界/北墙", 14, 96, 84, 96),
        ("边界/双门之间东墙", 84, 17, 84, 79),
    ):
        wall(name, x1, z1, x2, z2)

    # 凹区和门外中段不属于可经营地坪，即使导航绕过薄墙也不能进入这些空白区域。
    obstacle("下左空白凹区", -1, -1, 13.75, 22.75)
    obstacle("上左空白凹区", -1, 78.25, 13.75, 97)
    obstacle("东墙外非入口区域", 84.25, 17.25, 94, 78.75)

    doors = []

    for name, z, stage in (("下区右门", 0, None), ("上区右门", 79, "area2")):
        extras = area2 if stage else None
        center_z = z + 8.5
        box(f"入口/{name}/门外平台", 0, 87.5, center_z, 8, 17, y=-0.05, height=0.1)

        for side, edge_z in (("南", z), ("北", z + 17)):
            box(
                f"入口/{name}/门柱{side}",
                5,
                84,
                edge_z,
                0.9,
                0.9,
                y=2.5,
                height=5,
                extras=extras,
            )
            obstacle(f"入口/{name}/门柱{side}", 83.55, edge_z - 0.45, 84.45, edge_z + 0.45)
            wall(f"入口/{name}/平台边界{side}", 84.45, edge_z, 93, edge_z)

        box(
            f"入口/{name}/门楣",
            3,
            84,
            center_z,
            1.0,
            17.9,
            y=5.2,
            height=0.7,
            extras=extras,
        )
        box(
            f"入口/{name}/门槛",
            1,
            84,
            center_z,
            2.4,
            16,
            y=0.04,
            height=0.08,
            extras=extras,
        )
        doors.append(
            {
                "id": "upper" if stage else "lower",
                "center": {"x": 42, "z": center_z - 48},
                "spawn": {"x": 48, "z": center_z - 48},
                "exit": {"x": 49, "z": center_z - 48},
                "stage": stage or "base",
                "width": 17,
                "sourceRoot": f"/YiquanEnvironment/入口/{name}",
            }
        )

    # 金字塔严格位于房间与两个门外平台以东，不增加经营占地或截断门口导航。
    for layer in range(6):
        width = 18 - layer * 2.6
        depth = 28 - layer * 4.2
        box(
            f"景观/金字塔第{layer + 1}级",
            3 if layer % 2 == 0 else 6,
            110,
            26,
            width,
            depth,
            y=0.9 + layer * 1.8,
            height=1.8,
        )

    box("区域/祭台收银范围地坪", 6, 44.5, 11.5, 17, 23, y=0.06, height=0.08)

    for side, x1, z1, x2, z2 in (
        ("南", 46, 0.3, 53, 0.3),
        ("北", 46, 8, 53, 8),
        ("西", 46, 0.3, 46, 8),
        ("东", 53, 0.3, 53, 8),
    ):
        box(
            f"区域/停尸规划区/边线{side}",
            10,
            (x1 + x2) / 2,
            (z1 + z2) / 2,
            max(0.12, abs(x2 - x1)),
            max(0.12, abs(z2 - z1)),
            y=0.14,
            height=0.04,
        )

    for index in range(4):
        box(
            f"区域/停尸规划区/仅规划槽{index + 1}",
            0,
            46 + 1.75 * (index + 0.5),
            4.15,
            1.55,
            7.3,
            y=0.115,
            height=0.04,
            extras={"planningOnly": True},
        )

    box("区域/棉田/绿色种植底板", 7, 7, 35, 14, 14, y=0.04, height=0.08, extras=cotton)
    harvesting_centers = ((3.5, 31.5), (10.5, 31.5), (3.5, 38.5), (10.5, 38.5))
    flower_index = 0

    for source_x in (0.8, 3.9, 7, 10.1, 13.2):
        for source_z in (28.8, 31.9, 35, 38.1, 41.2):
            if min((source_x - x) ** 2 + (source_z - z) ** 2 for x, z in harvesting_centers) < 8:
                continue

            flower_index += 1
            prefix = f"区域/棉田/边缘白棉{flower_index}"
            box(
                f"{prefix}/茎",
                9,
                source_x,
                source_z,
                0.13,
                0.13,
                y=0.38,
                height=0.55,
                extras=cotton,
            )

            for petal, dx, dz in (("中", 0, 0), ("左", -0.22, 0.08), ("右", 0.22, -0.08)):
                box(
                    f"{prefix}/白棉{petal}",
                    8,
                    source_x + dx,
                    source_z + dz,
                    0.45,
                    0.45,
                    y=0.7,
                    height=0.36,
                    extras=cotton,
                )

    return {
        "meshes": meshes,
        "materials": materials,
        "nodes": nodes,
        "navigationObstacles": obstacles,
        "layout": {
            "source": "飞书横屏设计图1 revision 3445 当前色块，用户确认优先于旧坐标清单",
            "sourceOffset": {"x": -42, "z": -48},
            "roomBounds": dict(ROOM_BOUNDS),
            "navigationBounds": dict(NAVIGATION_BOUNDS),
            "sourceFloorPolygon": [
                [14, 0],
                [84, 0],
                [84, 96],
                [14, 96],
                [14, 78],
                [0, 78],
                [0, 23],
                [14, 23],
            ],
            "divisionZ": 0,
            "innerWallThickness": 0.5,
            "doors": doors,
            "altarBounds": {"x1": -6, "x2": 11, "z1": -48, "z2": -25},
            "planningBounds": {"x1": 4, "x2": 11, "z1": -48, "z2": -40},
            "planningOnly": True,
        },
    }


def main():
    """生成环境源资产；新目录的 UUID 一律等待 Creator 导入后只读回填。"""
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
            scene_name="YiquanEnvironment",
            model_basename="yiquan-environment",
            creator_meta=True,
        )
    )
    mapping = json.loads((OUTPUT / "mesh-map.json").read_text())
    mapping["source"] = "一权关已确认色块环境：原生作者实例，唯一单位盒与持久材质"
    (OUTPUT / "mesh-map.json").write_text(json.dumps(mapping, ensure_ascii=False, indent=2) + "\n")
    (WORK / "environment-map-input.json").write_text(
        json.dumps(mapping, ensure_ascii=False, indent=2) + "\n"
    )
    print(
        json.dumps(
            {
                **result,
                "environmentNodes": len(geometry["nodes"]),
                "navigationObstacles": len(geometry["navigationObstacles"]),
                "pendingImports": len(mapping["pendingImports"]),
                "geometry": str(geometry_path),
            }
        )
    )


if __name__ == "__main__":
    main()
