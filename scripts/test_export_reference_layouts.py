"""防止参考关卡导出把组件文件顺序误当原生队列或把弃用商品重复枚举当运行索引。"""

import unittest

from export_reference_layouts import ordered_components


class NativeSlotOrderTest(unittest.TestCase):
    """以逆序组件夹具验证原 Transform 子树遍历及 includeInactive 语义。"""

    def test_hierarchy_order_ignores_component_file_order(self):
        """兄弟顺序优先于组件文件编号；原序列化 slotIndex 全零也不能决定队首。"""
        nodes = {
            10: dict(children=[30, 20, 40], active_in_hierarchy=True),
            20: dict(children=[], active_in_hierarchy=True),
            30: dict(children=[31], active_in_hierarchy=True),
            31: dict(children=[], active_in_hierarchy=True),
            40: dict(children=[], active_in_hierarchy=False),
        }
        rows = [
            dict(id=1, node=20, **{"class": "SlotCashierQueueController"}),
            dict(id=2, node=40, **{"class": "SlotCashierQueueController"}),
            dict(id=3, node=31, **{"class": "SlotCashierQueueController"}),
            dict(id=4, node=30, **{"class": "Decoration"}),
        ]
        classes = {"SlotCashierQueueController"}
        active = ordered_components(nodes, rows, 10, classes)
        all_slots = ordered_components(nodes, rows, 10, classes, include_inactive=True)
        self.assertEqual([row["node"] for row in active], [31, 20])
        self.assertEqual([row["node"] for row in all_slots], [31, 20, 40])

    def test_rect_transform_omission_does_not_reorder_business_nodes(self):
        """语义快照省略的升级 UI 不承载业务槽位，忽略它仍保持其后真实兄弟顺序。"""
        nodes = {
            1: dict(children=[99, 3, 2], active_in_hierarchy=True),
            2: dict(children=[], active_in_hierarchy=True),
            3: dict(children=[], active_in_hierarchy=True),
        }
        rows = [
            dict(node=2, **{"class": "SlotShelfQueueController"}),
            dict(node=3, **{"class": "SlotShelfQueueController"}),
        ]
        result = ordered_components(nodes, rows, 1, {"SlotShelfQueueController"})
        self.assertEqual([row["node"] for row in result], [3, 2])


if __name__ == "__main__":
    unittest.main()
