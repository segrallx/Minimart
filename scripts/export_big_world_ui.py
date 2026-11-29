"""从 scene21 的真实输入和人物引用导出 Big 专用世界标签锚点，不复用普通版世界坐标。"""

import argparse
import json
from pathlib import Path

import numpy as np


ROOT = Path(__file__).resolve().parents[1]


class WorldUiExporter:
    """将已验证的原场景 Transform 和业务 PPtr 关联为运行时锚点，标识按实体映射输出。"""

    def __init__(self):
        """载入同一 scene21 的变换、组件、实体和商品表，并建立可复查索引。"""
        audit = ROOT / "fidelity-audit/mobile-first-level"
        self.transforms = {
            row["transformId"]: row
            for row in json.loads((audit / "scene21-transforms.json").read_text())
        }
        self.rows = json.loads((audit / "scene21-business-components.json").read_text())
        self.components = {row["componentId"]: row for row in self.rows}
        self.entities = json.loads((audit / "entity-map.json").read_text())
        root = ROOT / "cocos-first/assets/resources/mm/big-store1"
        products = json.loads((root / "products.json").read_text())["products"]
        self.product_ids = {record["objectType"]: key for key, record in products.items()}
        self.worlds = {}
        self.result = {
            "sourceVersion": "My Mini Mart 1.89.5",
            "sourceScene": "scene21 · Big_Store_1",
            "coordinateSystem": "输入和招聘坐标采用 Unity 世界 x/y/z；MAX 采用角色渲染根局部坐标。",
            "inputs": {},
            "maxSlots": {},
            "jobs": {},
        }

    def world(self, transform_id):
        """从原局部四元数、缩放和平移递归重建世界矩阵，避免把嵌套 Section 坐标当世界坐标。"""
        if not transform_id:
            return np.eye(4)
        if transform_id in self.worlds:
            return self.worlds[transform_id]
        node = self.transforms[transform_id]
        x, y, z, w = node["localRotationUnity"]
        rotation = np.array(
            [
                [1 - 2 * y * y - 2 * z * z, 2 * x * y - 2 * z * w, 2 * x * z + 2 * y * w],
                [2 * x * y + 2 * z * w, 1 - 2 * x * x - 2 * z * z, 2 * y * z - 2 * x * w],
                [2 * x * z - 2 * y * w, 2 * y * z + 2 * x * w, 1 - 2 * x * x - 2 * y * y],
            ]
        )
        local = np.eye(4)
        local[:3, :3] = rotation @ np.diag(node["localScale"])
        local[:3, 3] = node["localPositionUnity"]
        self.worlds[transform_id] = self.world(node["parentId"]) @ local
        return self.worlds[transform_id]

    def point(self, reference):
        """只接受本场景真实 Transform 引用，缺失或外部预制体引用必须明确报错。"""
        if reference["m_FileID"] or not reference["m_PathID"]:
            raise ValueError(f"世界锚点不是 scene21 的有效 Transform：{reference}")
        transform_id = reference["m_PathID"]
        position = self.world(transform_id)[:3, 3]
        node = self.transforms[transform_id]
        return {
            "x": float(position[0]),
            "y": float(position[1]),
            "z": float(position[2]),
            "sourceTransformId": transform_id,
            "sourcePath": node["path"],
        }

    def inputs(self):
        """经工厂自己的 MatInput 实例找到各原料文字槽，双原料机器逐项保留正确商品。"""
        for facility in self.entities["facilities"]:
            row = self.components[facility["sourceComponentId"]]
            data = row["data"]
            for suffix in ["", "_2"]:
                pointer = data.get("matInputInstance" + suffix)
                if not pointer or not pointer["m_PathID"]:
                    continue
                if pointer["m_FileID"]:
                    raise ValueError(f"工厂输入控制器不在 scene21：{facility['id']}")
                mat = self.components[pointer["m_PathID"]]
                product = self.product_ids[data["inputObjectType" + suffix]]
                point = self.point(mat["data"]["requirementTextSlot"])
                point.update(
                    sourceMatInputComponentId=mat["componentId"],
                    sourceFactoryComponentId=row["componentId"],
                    sourceObjectType=data["inputObjectType" + suffix],
                )
                self.result["inputs"].setdefault(facility["id"], {})[product] = point

    def maximum(self, key, owner_transform, slot):
        """把 MAX 槽还原为角色根局部坐标；局部 X 镜像与当前角色渲染根归一化一致。"""
        if not slot or not slot["m_PathID"]:
            return
        native = np.linalg.inv(self.world(owner_transform)) @ self.world(slot["m_PathID"])
        local = native[:3, 3]
        node = self.transforms[slot["m_PathID"]]
        self.result["maxSlots"][key] = {
            "sourceTransformId": slot["m_PathID"],
            "sourcePath": node["path"],
            "sourceParent": self.transforms[owner_transform]["path"],
            "localPosition": [-float(local[0]), float(local[1]), float(local[2])],
            "nativeOwnerLocalPosition": local.tolist(),
        }

    def actors(self):
        """玩家使用 scene21 自己的 MAX 节点，员工按实际激活 Mat 身份映射，收银员不伪造背包。"""
        player = next(
            node for node in self.transforms.values() if node["path"] == "/PLAYER/Player_Chef"
        )
        maximum = next(
            node
            for node in self.transforms.values()
            if node["parentId"] == player["transformId"] and node["name"] == "maxSlotTransform"
        )
        self.maximum(
            "player", player["transformId"], {"m_FileID": 0, "m_PathID": maximum["transformId"]}
        )
        workers = {row["gameObjectId"]: row for row in self.entities["workers"]}
        for pad in self.entities["storePads"]:
            for reference in pad["data"]["objectToActivateList"]:
                worker = workers.get(reference["m_PathID"])
                if reference["m_FileID"] or not worker:
                    continue
                self.maximum(
                    pad["name"], worker["transformId"], worker["data"].get("maxSlotTransform")
                )
                arrow = pad["data"].get("arrowSlot")
                anchor = self.point(
                    arrow if arrow and arrow["m_PathID"] else pad["data"]["requirementTextSlot"]
                )
                anchor.update(
                    sourceWorkerComponentId=worker["componentId"],
                    sourceWorkerName=worker["name"],
                    sourcePadComponentId=pad["componentId"],
                )
                self.result["jobs"][pad["name"]] = anchor


def main():
    """输出独立 Big 资源与可审查证据，运行中不触碰场景文件或普通版锚点。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--destination",
        type=Path,
        default=ROOT / "cocos-first/assets/resources/mm/big-store1/world-ui-anchors.json",
    )
    arguments = parser.parse_args()
    exporter = WorldUiExporter()
    exporter.inputs()
    exporter.actors()
    arguments.destination.write_text(
        json.dumps(exporter.result, ensure_ascii=False, separators=(",", ":"))
    )
    evidence = ROOT / "fidelity-audit/mobile-first-level/ui/world-ui-anchors.json"
    evidence.parent.mkdir(parents=True, exist_ok=True)
    evidence.write_text(json.dumps(exporter.result, ensure_ascii=False, indent=2) + "\n")
    print(arguments.destination)


if __name__ == "__main__":
    main()
