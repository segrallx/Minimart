"""验证模型转换中会改变实际播放与绑定结果的关键边界。"""

import math
from pathlib import Path
import struct
import tempfile
import unittest

import msgpack

from export_rok_pa_models import (
    Glb,
    crop_track,
    expand_uuid,
    read_ccon,
    typed_values,
    runtime_prefab,
)


class AnimationConversionTest(unittest.TestCase):
    """覆盖原包负时间裁切、短 UUID 和 CCON 分块读取。"""

    def test_negative_time_interpolates_clip_boundary(self):
        """负关键帧不能整体平移，零秒姿态应与原引擎插值结果一致。"""
        times, values = crop_track([-1, 1, 3], [0, 0, 0, 2, 4, 6, 4, 8, 12], 3, 2)
        self.assertEqual(times, [0, 1, 2])
        self.assertEqual(values, [1, 2, 3, 2, 4, 6, 3, 6, 9])

    def test_negative_constant_becomes_zero_time(self):
        """只有负时间单帧的常量曲线仍须保持原值，避免角色根节点跳变。"""
        times, values = crop_track([-15.9], [1, 2, 3], 3, 1)
        self.assertEqual(times, [0])
        self.assertEqual(values, [1, 2, 3])

    def test_float32_end_does_not_duplicate_last_key(self):
        """源片段的双精度时长与末帧单精度值接近时，输出仍严格递增。"""
        duration = 1.3
        source_end = struct.unpack("<f", struct.pack("<f", duration))[0]
        times, values = crop_track([0, source_end], [0, 0, 0, 1, 2, 3], 3, duration)
        rounded = [struct.unpack("<f", struct.pack("<f", value))[0] for value in times]
        self.assertEqual(len(times), 2)
        self.assertGreater(rounded[1], rounded[0])
        self.assertEqual(values[-3:], [1, 2, 3])

    def test_rotation_boundary_uses_shortest_spherical_path(self):
        """旋转裁切使用球面插值，避免四元数线性裁切导致转速或方向错误。"""
        times, values = crop_track([-1, 1], [0, 0, 0, 1, 0, 0, 1, 0], 4, 0.5, True)
        self.assertEqual(times, [0, 0.5])
        self.assertAlmostEqual(values[2], math.sqrt(0.5))
        self.assertAlmostEqual(values[3], math.sqrt(0.5))

    def test_skin_geometry_uses_identity_scene_root(self):
        """蒙皮几何不重复应用 renderer 的局部姿态，原骨骼节点与逆绑定矩阵保持原值。"""
        root = {"_name": "root"}
        identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
        skeleton = {"_joints": ["bone"], "_bindposes": [identity]}

        class FixtureSource:
            """只提供该用例涉及的骨架引用与已展开对象，不依赖源素材文件。"""

            def asset(self, value):
                """返回同一已验证骨架，以隔离蒙皮节点的输出规则。"""
                return skeleton, []

            def deref(self, value, objects):
                """夹具对象已经展开，保持其身份以检验节点引用连接。"""
                return value

        glb = Glb(FixtureSource(), "fixture")
        glb.document["nodes"] = [
            {"name": "root", "translation": [7, 0, 0], "children": [1, 2]},
            {"name": "bone", "translation": [2, 0, 0]},
            {"name": "mesh", "translation": [99, 0, 0], "mesh": 0},
        ]
        glb.document["scenes"][0]["nodes"] = [0]
        glb.node_indices[id(root)] = 0
        glb.path_nodes = {"root": 0, "root/bone": 1, "root/mesh": 2}
        glb.pending_skins = [(2, {"_skeleton": {}, "_skinningRoot": root}, [], "root/mesh")]
        glb.bind_skins()
        geometry = glb.document["nodes"][-1]
        self.assertNotIn("mesh", glb.document["nodes"][2])
        self.assertEqual(geometry, {"name": "mesh_SkinnedGeometry", "mesh": 0, "skin": 0})
        self.assertEqual(glb.document["scenes"][0]["nodes"], [0, 3])
        self.assertEqual(glb.document["skins"][0]["joints"], [1])
        self.assertEqual(glb.document["nodes"][0]["translation"], [7, 0, 0])
        self.assertEqual(glb.document["nodes"][1]["translation"], [2, 0, 0])

    def test_disabled_renderer_stays_hidden_when_root_is_activated(self):
        """单独复用隐藏角色时只激活根节点，禁用的携带方块保持隐藏且节点证据仍在。"""
        prefab = {
            "uuid": "fixture",
            "name": "player",
            "nodes": [
                {
                    "name": "player",
                    "parent": -1,
                    "position": [0, 0, 0],
                    "rotation": [0, 0, 0, 1],
                    "scale": [1, 1, 1],
                    "active": False,
                },
                {
                    "name": "body",
                    "parent": 0,
                    "position": [0, 0, 0],
                    "rotation": [0, 0, 0, 1],
                    "scale": [1, 1, 1],
                    "active": True,
                    "meshUuid": "body",
                    "rendererEnabled": True,
                },
                {
                    "name": "ItemBag",
                    "parent": 0,
                    "position": [0, 0, 0],
                    "rotation": [0, 0, 0, 1],
                    "scale": [1, 1, 1],
                    "active": True,
                    "meshUuid": "cube",
                    "rendererEnabled": False,
                },
            ],
        }
        result = runtime_prefab(prefab)["objects"]
        self.assertFalse(result[1]["_sourceActive"])
        self.assertTrue(result[2]["_exportVisible"])
        self.assertFalse(result[3]["_exportVisible"])
        self.assertEqual(result[3]["_name"], "ItemBag")

    def test_uuid_preserves_mesh_subasset_suffix(self):
        """模型子资源后缀必须保留，否则不同网格或片段会错误共享依赖。"""
        self.assertEqual(
            expand_uuid("2bcoQs1JNIUoY5FNDtiQrY@cf5ee"),
            "2b72842c-d493-4852-8639-14d0ed890ad8@cf5ee",
        )

    def test_ccon_chunk_reference_uses_byte_offset(self):
        """按八字节对齐读取容器分块，并按元素长度解析 TypedArrayRef。"""
        document = [{"__type__": "cc.AnimationClip", "_name": "fixture"}]
        packed = msgpack.packb(document)
        header = struct.pack("<4sIII", b"CCON", 2, 0, len(packed))
        data = header + packed
        data += b"\x00" * (-len(data) % 8)
        chunk = b"xxxx" + struct.pack("<3f", 1.25, 2.5, 3.75)
        data += struct.pack("<I", len(chunk)) + chunk
        data = data[:8] + struct.pack("<I", len(data)) + data[12:]

        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "fixture.bin"
            path.write_bytes(data)
            result, chunks = read_ccon(path)

        self.assertEqual(result, document)
        self.assertEqual(
            typed_values({"ctor": "Float32Array", "offset": 4, "length": 3}, chunks),
            [1.25, 2.5, 3.75],
        )


if __name__ == "__main__":
    unittest.main()
