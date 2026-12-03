"""用独立手算坐标验证非均匀父缩放与旋转子节点不会丢失、重复或错轴。"""

import math
import unittest
from generate_unity1201_level import (
    trs,
    multiply,
    render_matrix,
    decompose,
    bake_shape,
    point,
    corners,
)


class UnityTransformRegression(unittest.TestCase):
    """同一祖先链同时约束外观顶点、导航角点和交互中心。"""

    def test_scaled_rotated_ancestor_chain(self):
        """父非均匀缩放遇到子旋转产生剪切时，烘焙后仍保持每类点的真实世界位置。"""
        parent = {
            "position": {"x": 0.42254296, "y": 0, "z": -0.91757393},
            "scale": {"x": 0.60469669, "y": 1, "z": 0.58924097},
        }
        child = {
            "position": {"x": 4, "y": 0.2, "z": -2},
            "rotation": {"y": 37},
            "scale": {"x": 1.3, "y": 0.8, "z": 0.7},
        }
        matrix = multiply(trs(parent), trs(child))
        converted = render_matrix(matrix)
        points = [
            (0.1, 0.2, 0.3),
            (-0.5, 0, -0.4),
            (0.8, 0.6, 0.2),
            (-0.5, 0, -0.4),
            (0.5, 0, -0.4),
            (0.5, 0, 0.4),
            (-0.5, 0, 0.4),
            (0.4, 0, 0.1),
        ]
        mesh = {
            "positions": [v for x, y, z in points for v in (x, y, -z)],
            "normals": [0, 1, 0] * len(points),
            "indices": [0, 2, 1],
            "uvs": [0, 0] * 3,
        }
        with self.assertRaises(ValueError):
            decompose(converted)
        baked = bake_shape(mesh, converted)
        angle = math.radians(37)
        for index, (x, y, z) in enumerate(points):
            cx = math.cos(angle) * x * 1.3 + math.sin(angle) * z * 0.7 + 4
            cz = -math.sin(angle) * x * 1.3 + math.cos(angle) * z * 0.7 - 2
            expected = [
                10 * (cx * 0.60469669 + 0.42254296),
                10 * (y * 0.8 + 0.2),
                -10 * (cz * 0.58924097 - 0.91757393),
            ]
            actual = [
                baked["positions"][index * 3 + axis] + converted[axis * 4 + 3] for axis in range(3)
            ]
            for actual_value, expected_value in zip(actual, expected):
                self.assertAlmostEqual(actual_value, expected_value, places=6)
            world_center = {"x": expected[0] / 10, "y": expected[1] / 10, "z": -expected[2] / 10}
            logical = point(world_center)
            self.assertAlmostEqual(logical["x"], actual[0], places=6)
            self.assertAlmostEqual(logical["z"], -actual[2], places=6)
            trigger = corners({"center": world_center, "size": {"x": 0.4, "z": 0.6}})
            self.assertAlmostEqual(sum(v["x"] for v in trigger) / 4, logical["x"], places=6)
            self.assertAlmostEqual(sum(v["z"] for v in trigger) / 4, logical["z"], places=6)


if __name__ == "__main__":
    unittest.main()
