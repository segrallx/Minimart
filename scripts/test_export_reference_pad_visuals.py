"""验证新店地贴通过本关原组件回溯图文，不受首店同名键或 RC 新 ID 干扰。"""

import json
from pathlib import Path
import tempfile
import unittest

from export_reference_pad_visuals import ReferencePadExporter


class ReferencePadExportTests(unittest.TestCase):
    """用不同关卡同名地贴和不同设施原图验证映射边界。"""

    def test_native_targets_and_runtime_ids(self):
        """原生节点名、RC 新建 ID、招聘与下一店均保留各自明确的原对象引用。"""
        with tempfile.TemporaryDirectory() as directory:
            exporter = ReferencePadExporter.__new__(ReferencePadExporter)
            exporter.destination = Path(directory)
            exporter.result = {
                "roleIcons": {
                    "tileExpand": "native-expansion",
                    "workerSprite": "native-shelver",
                    "cashierSprite": "native-cashier",
                    "chefSprite": "native-chef",
                },
                "padDescriptors": {},
                "padNodeDescriptors": {},
            }
            exporter.errors = []
            exporter.labels = {107: "Zucchini"}
            exporter.next_mart_title = {"title": "Next Mart"}
            exporter.sprite = self.sprite_key
            exporter.rows = [
                self.row(
                    20,
                    200,
                    "FactoryAutoProduceController",
                    "Plant_Zucchini",
                    {"factoryIcon": {"m_PathID": 44}, "factoryVisualName": "Zucchini Plant"},
                ),
                self.row(
                    21,
                    201,
                    "ShelfController",
                    "Shelf_Zucchini",
                    {"shelfObjectType": 107, "itemIcon": {"m_PathID": 45}},
                ),
                self.row(22, 202, "PlayerWorkerAgentController", "_Worker_ShelfA", {}),
                self.row(23, 203, "StoreTileController", "Store13_Tile1", {}),
                self.row(24, 204, "MatNextStore", "Mat_NextMart", {}),
            ]
            exporter.by_component = {row["componentId"]: row for row in exporter.rows}
            exporter.by_go = {row["gameObjectId"]: [row] for row in exporter.rows}
            definition = {
                "stations": [
                    {"id": "plant", "sourceComponentId": 20},
                    {"id": "shelf", "sourceComponentId": 21},
                ],
                "stages": [
                    self.pad("build-Plant_Zucchini", "Plant_Zucchini", ["plant"]),
                    self.pad("build-Shelf_Zucchini", "Shelf_Zucchini", ["shelf"]),
                    self.pad("build-Store13_Tile1", "Store13_Tile1", []),
                    self.pad("build-Mat_NextMart", "Mat_NextMart", [], "前往下一家超市"),
                ],
                "jobs": [self.pad("_Worker_ShelfA", "Worker_ShelfA", [])],
            }
            (exporter.destination / "level-definition.json").write_text(json.dumps(definition))
            result = json.loads(exporter.export().read_text())
            pads = result["padDescriptors"]
            self.assertEqual(pads["build-Plant_Zucchini"]["icon"], "native-44")
            self.assertEqual(pads["build-Plant_Zucchini"]["title"], "Zucchini Plant")
            self.assertEqual(pads["build-Shelf_Zucchini"]["icon"], "native-45")
            self.assertEqual(pads["build-Shelf_Zucchini"]["title"], "Zucchini\nShelf")
            self.assertTrue(pads["build-Shelf_Zucchini"]["shelf"])
            self.assertEqual(pads["job:_Worker_ShelfA"]["icon"], "native-shelver")
            self.assertEqual(pads["build-Store13_Tile1"]["icon"], "native-expansion")
            self.assertEqual(pads["build-Mat_NextMart"]["title"], "前往下一家超市")
            self.assertNotIn("tomatoShelf", pads)

    def test_unknown_target_is_rejected(self):
        """缺少本关原组件时明确失败，不能回退小店同名设施或画空图标。"""
        with tempfile.TemporaryDirectory() as directory:
            exporter = ReferencePadExporter.__new__(ReferencePadExporter)
            exporter.destination = Path(directory)
            exporter.rows = []
            exporter.by_go = {}
            exporter.by_component = {}
            exporter.result = {"padDescriptors": {}, "padNodeDescriptors": {}}
            exporter.errors = []
            definition = {
                "stations": [],
                "stages": [self.pad("unknown", "UnknownFactory", [])],
                "jobs": [],
            }
            (exporter.destination / "level-definition.json").write_text(json.dumps(definition))
            with self.assertRaisesRegex(ValueError, "缺少原版图文映射"):
                exporter.export()

    @staticmethod
    def sprite_key(pointer):
        """以原指针区分图标，让同名设施不能误用其他场景的裁片。"""
        return f"native-{pointer['m_PathID']}" if pointer else None

    @staticmethod
    def row(component, game_object, class_name, name, data):
        """保留导出器真正依赖的本关组件身份与路径。"""
        return {
            "componentId": component,
            "gameObjectId": game_object,
            "class": class_name,
            "name": name,
            "path": "/PROGRESS MANAGER/" + name,
            "data": data,
        }

    @staticmethod
    def pad(identity, target, stations, name="原目标"):
        """同时提供可编辑地贴 ID 与原节点名，以覆盖 RC 动态地贴的新标识。"""
        return {
            "id": identity,
            "nodeName": "Mat_Activate_" + target,
            "stations": stations,
            "name": name,
        }


if __name__ == "__main__":
    unittest.main()
