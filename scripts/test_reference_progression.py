"""用原组件编号、CSV 行列和明确价格验证两关进度契约，防止退回全开放试玩。"""

import json
import unittest
from pathlib import Path

AUDIT = Path(__file__).resolve().parents[1] / "fidelity-audit/reference-stores"


def contract(number):
    """只读取统一导出器同样使用的契约，避免验证另一份手工规则。"""
    return json.loads((AUDIT / f"store{number:02d}-progression-contract.json").read_text())


class ReferenceProgressionTests(unittest.TestCase):
    """独立固定原生证据中的关键分支、额外门槛、人口与岗位职责。"""

    def test_opening_keeps_real_cash_and_lock_state(self):
        """原两店没有独立赠送启动金，只有首个收银地贴可投币，设施不能预开。"""
        for number, stages, jobs, first, price in [
            (3, 30, 5, "Mat_Activate_CashierDesk", 140),
            (13, 27, 6, "build-CashierDesk", 3200),
        ]:
            data = contract(number)
            self.assertEqual(len(data["stages"]), stages)
            self.assertEqual(len(data["jobs"]), jobs)
            self.assertEqual(data["initialCash"], [])
            self.assertEqual(data["initialUnlockedStages"], [])
            self.assertFalse(
                any(value["active"] for value in data["stationInitialStates"].values())
            )
            available = [
                pad for pad in data["stages"] if not pad["requires"] and not pad["requiresAny"]
            ]
            self.assertEqual([(pad["id"], pad["cost"]) for pad in available], [(first, price)])

    def test_legacy_scene_keeps_or_edges_and_extra_and_gate(self):
        """Store3 的披萨货架同时受扩建开放和麦磨完成限制，厨师 A 有两个或入口。"""
        data = contract(3)
        stages = {pad["id"]: pad for pad in data["stages"]}
        jobs = {job["id"]: job for job in data["jobs"]}
        self.assertEqual(stages["Mat_Activate_Pizza_Shelf"]["sourceComponentId"], 22964)
        self.assertEqual(stages["Mat_Activate_Pizza_Shelf"]["requires"], ["Mat_Activate_WheatMill"])
        self.assertEqual(
            stages["Mat_Activate_Pizza_Shelf"]["requiresAnyDelays"],
            {"Mat_Activate_Store3_Tile2": 3},
        )
        self.assertEqual(
            stages["Mat_Activate_Pizza_Shelf"]["requiresAny"], ["Mat_Activate_Store3_Tile2"]
        )
        self.assertCountEqual(
            jobs["_Worker_ChefA"]["requiresAny"],
            ["Mat_Activate_Store3_Tile2", "Mat_Activate_WheatMill"],
        )
        self.assertEqual(len(data["customerActivationSlots"]), 7)
        self.assertNotIn(
            "_CustomerAgent_8", [slot["originalName"] for slot in data["customerActivationSlots"]]
        )

    def test_csv_side_branches_attach_to_previous_completed_item(self):
        """原 FollowBranch 在当前 CSV 行挂到上一完成对象，不能误接到当前待建对象。"""
        data = contract(13)
        pads = {pad["id"]: pad for pad in data["stages"]}
        jobs = {job["id"]: job for job in data["jobs"]}
        self.assertEqual(pads["build-Plant_Zucchini2"]["requiresAny"], ["build-Fridge02_Cheese"])
        self.assertEqual(pads["build-Tree_Olive2"]["requiresAny"], ["build-Tree_Olive"])
        self.assertEqual(jobs["_Worker_CashierA"]["requiresAny"], ["build-Shelf02_Zucchini"])
        self.assertEqual(jobs["_Worker_FarmerA"]["cost"], 15100)
        self.assertEqual(pads["build-Mat_NextMart"]["cost"], 150000)
        self.assertEqual(pads["build-Mat_NextMart"]["requiresAny"], ["job:_Worker_ChefB"])
        self.assertEqual(len(data["customerActivationSlots"]), 5)
        self.assertEqual(
            data["cameraHighlights"]["build-CashierDesk"],
            [{"kind": "pad", "id": "build-Shelf02_Zucchini"}],
        )
        self.assertNotIn("build-Shelf02_Zucchini", data["cameraHighlights"])

    def test_csv_positions_and_worker_identity_keep_native_rules(self):
        """保留机器默认偏移、植物零偏移和明确 MatPos，岗位外观与供料仍来自原组件。"""
        data = contract(13)
        pads = {pad["id"]: pad for pad in data["stages"]}
        jobs = {job["id"]: job for job in data["jobs"]}
        self.assertEqual(pads["build-Plant_Zucchini"]["x"], 8)
        self.assertEqual(pads["build-Plant_Zucchini"]["z"], 35.5)
        self.assertAlmostEqual(pads["build-Machine_Blender"]["z"], -31.351226806640625)
        self.assertEqual(pads["build-Machine_Blender"]["nodeName"], "Machine_Blender_MatActivate")
        self.assertEqual(jobs["_Worker_FarmerA"]["visualRole"], "worker4")
        self.assertEqual(jobs["_Worker_ChefA"]["visualRole"], "worker3")
        self.assertCountEqual(
            jobs["_Worker_FarmerA"]["targetStations"],
            ["restored-Animal_Goat_Cheese", "restored-Animal_Goat_Cheese2"],
        )
        self.assertTrue(
            all(
                "Plant_Zucchini" in station for station in jobs["_Worker_FarmerA"]["sourceStations"]
            )
        )


if __name__ == "__main__":
    unittest.main()
