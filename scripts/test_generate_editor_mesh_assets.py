"""验证独立关卡导出的几何、稀疏纹理与 Creator 两轮 UUID，不触碰真实项目资产。"""

import contextlib
import io
import json
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch

import generate_editor_mesh_assets as generator


class EditorMeshGenerationTests(unittest.TestCase):
    """通过临时数据集验证资产迁移，所有模拟导入元信息仅存在于临时目录。"""

    def setUp(self):
        """为每个用例建立完全隔离的资源和输出目录。"""
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.resource = self.root / "resources"
        self.output = self.root / "editor-models"
        self.resource.mkdir()
        self.source = {
            "nodes": [
                {
                    "name": "/BIG STORE1/Station/Tomato",
                    "mesh": 0,
                    "translation": [12, 0.25, -8],
                    "extras": {
                        "facilityId": "tomato1",
                        "sourceRoot": "/BIG STORE1/Station",
                        "source_node_id": 4567,
                    },
                }
            ],
            "meshes": [
                [
                    {
                        "positions": [0, 0, 0, 1, 0, 0, 0, 0, 1],
                        "normals": [0, 1, 0] * 3,
                        "uvs": [0, 0, 1, 0, 0, 1],
                        "indices": [0, 1, 2],
                        "material": 0,
                    }
                ]
            ],
            "materials": [
                {"name": "Palette", "image": 7, "color": [1, 0.5, 0.25, 1]},
                {"name": "TransparentGlass", "image": 2},
            ],
        }
        self.write_source()
        for image_id in (2, 7):
            # GLB 只封装图像字节；像素解码由 Creator 的图像导入器负责。
            (self.resource / f"texture{image_id}.png").write_bytes(
                b"fixture-png" + bytes([image_id])
            )
        self.options = generator.GeneratorOptions(
            self.resource, self.output, "BigStore1OriginalMeshes", "big-store1-original"
        )

    def tearDown(self):
        """清理临时导出，包括用来模拟 Creator 导入的元信息。"""
        self.temp.cleanup()

    def write_source(self, ground=None):
        """保存源数据，可选地形单独存在，避免测试依赖真实 APK 大文件。"""
        (self.resource / "scene.json").write_text(json.dumps(self.source))
        if ground is not None:
            (self.resource / "original-ground.json").write_text(json.dumps(ground))

    def gltf(self, filename="big-store1-original.glb"):
        """读取真实生成 GLB 的 JSON 段，核验交给导入器的实际输入。"""
        data = (self.output / filename).read_bytes()
        magic, version, length = struct.unpack_from("<III", data)
        self.assertEqual((magic, version, length), (0x46546C67, 2, len(data)))
        size, chunk = struct.unpack_from("<II", data, 12)
        self.assertEqual(chunk, 0x4E4F534A)
        return json.loads(data[20 : 20 + size])

    def mesh_arrays(self, mesh_index):
        """按访问器读取实际 GLB 顶点和索引，允许地形插入后访问器编号正常变化。"""
        data = (self.output / "big-store1-original.glb").read_bytes()
        size = struct.unpack_from("<I", data, 12)[0]
        gltf = json.loads(data[20 : 20 + size])
        binary = data[28 + size :]
        arrays = []
        for primitive in gltf["meshes"][mesh_index]["primitives"]:
            values = {}
            for key, index in [
                ("positions", primitive["attributes"]["POSITION"]),
                ("indices", primitive["indices"]),
            ]:
                accessor = gltf["accessors"][index]
                view = gltf["bufferViews"][accessor["bufferView"]]
                count = accessor["count"] * (3 if key == "positions" else 1)
                fmt = "f" if key == "positions" else "I"
                values[key] = struct.unpack_from(
                    "<" + fmt * count, binary, view.get("byteOffset", 0)
                )
            arrays.append(values)
        return arrays

    def mapping(self):
        """读取最终交给编辑场景生成器的资产映射。"""
        return json.loads((self.output / "mesh-map.json").read_text())

    def fake_creator_import(self, mesh_count):
        """仅在临时目录模拟 Creator 的随机 UUID，检查生成器只能读取且必须尊重它们。"""
        for image_id in (2, 7):
            generator.write_json(
                self.resource / f"texture{image_id}.png.meta",
                {
                    "uuid": f"creator-image-{image_id}",
                    "subMetas": {
                        "texture": {
                            "importer": "texture",
                            "uuid": f"creator-image-{image_id}@native-texture",
                        }
                    },
                },
            )
        for path in self.output.glob("*.mtl"):
            generator.write_json(Path(str(path) + ".meta"), {"uuid": f"creator-{path.stem}"})
        generator.write_json(
            self.output / "big-store1-original.glb.meta",
            {
                "uuid": "creator-independent-model",
                "subMetas": {
                    str(index): {
                        "importer": "gltf-mesh",
                        "uuid": f"creator-independent-model@mesh-{index}",
                        "userData": {"gltfIndex": index},
                    }
                    for index in range(mesh_count)
                },
            },
        )

    def test_sparse_textures_dynamic_markers_and_missing_ground(self):
        """稀疏纹理编号必须重映射，缺地形时标记不能引用不存在的第六种材质。"""
        generator.generate_assets(self.options)
        gltf, mapping = self.gltf(), self.mapping()
        self.assertEqual([t["source"] for t in gltf["textures"]], [0, 1])
        self.assertEqual(
            gltf["materials"][0]["pbrMetallicRoughness"]["baseColorTexture"], {"index": 1}
        )
        self.assertEqual(
            gltf["materials"][1]["pbrMetallicRoughness"]["baseColorTexture"], {"index": 0}
        )
        self.assertEqual(gltf["materials"][1]["alphaMode"], "BLEND")
        self.assertEqual([p["material"] for p in gltf["meshes"][1]["primitives"]], [3, 2])
        self.assertEqual(gltf["meshes"][2]["primitives"][0]["material"], 4)
        self.assertEqual(len(gltf["meshes"]), 3)
        self.assertEqual(
            [m["name"] for m in gltf["meshes"]],
            ["static_000", "EditorUnlockPadMesh", "EditorSpawnMarkerMesh"],
        )
        self.assertIsNone(mapping["ground"])
        self.assertIsNone(mapping["glbUuid"])
        self.assertTrue(all(value is None for value in mapping["materials"].values()))
        self.assertEqual(gltf["nodes"][0]["extras"], self.source["nodes"][0]["extras"])
        self.assertEqual(mapping["nodes"][0]["facilityId"], "tomato1")
        self.assertEqual(mapping["nodes"][0]["sourceRoot"], "/BIG STORE1/Station")
        self.assertEqual(gltf["scenes"][0]["name"], "BigStore1OriginalMeshes")
        self.assertEqual(mapping["sceneName"], "BigStore1OriginalMeshes")
        self.assertFalse(list(self.root.rglob("*.meta")))
        self.assertFalse(Path(str(self.output) + ".meta").exists())
        self.assertEqual(len([p for p in mapping["pendingImports"] if p["type"] == "texture"]), 2)
        material = json.loads((self.output / "BigStore1OriginalMeshes-original-0.mtl").read_text())
        self.assertFalse(material["_defines"][0]["USE_TEXTURE"])
        self.assertNotIn("mainTexture", material["_props"][0])

    def test_second_pass_reads_real_uuids_and_preserves_every_meta(self):
        """两轮导入必须补齐真实 UUID，且保留 Creator 的所有元信息字节。"""
        ground = {**self.source["meshes"][0][0], "material": 1}
        self.write_source(ground)
        generator.generate_assets(self.options)
        self.fake_creator_import(mesh_count=4)
        before = {path: path.read_bytes() for path in self.root.rglob("*.meta")}
        generator.generate_assets(self.options)
        mapping, gltf = self.mapping(), self.gltf()
        self.assertEqual(mapping["pendingImports"], [])
        self.assertEqual(mapping["glbUuid"], "creator-independent-model")
        self.assertEqual(mapping["nodes"][0]["meshUuid"], "creator-independent-model@mesh-0")
        self.assertEqual(mapping["ground"]["meshUuid"], "creator-independent-model@mesh-1")
        self.assertEqual(mapping["editorPad"]["meshUuid"], "creator-independent-model@mesh-2")
        self.assertEqual(mapping["editorSpawn"]["meshUuid"], "creator-independent-model@mesh-3")
        self.assertEqual(gltf["meshes"][1]["primitives"][0]["material"], 1)
        self.assertEqual(
            [m["name"] for m in gltf["meshes"]],
            ["static_000", "__originalGround", "EditorUnlockPadMesh", "EditorSpawnMarkerMesh"],
        )
        material = json.loads((self.output / "BigStore1OriginalMeshes-original-0.mtl").read_text())
        self.assertTrue(material["_defines"][0]["USE_TEXTURE"])
        self.assertEqual(
            material["_props"][0]["mainTexture"]["__uuid__"], "creator-image-7@native-texture"
        )
        glass = json.loads((self.output / "BigStore1OriginalMeshes-ground.mtl").read_text())
        self.assertEqual(glass["_techIdx"], 1)
        self.assertFalse(glass["_states"][0]["depthStencilState"]["depthWrite"])
        self.assertEqual({path: path.read_bytes() for path in self.root.rglob("*.meta")}, before)

    def test_adding_ground_keeps_source_and_marker_mesh_names(self):
        """后补地形只改变子网格编号，不改变源设施与定位标记的稳定名称。"""
        generator.generate_assets(self.options)
        before = self.gltf()
        marker_arrays = [self.mesh_arrays(1), self.mesh_arrays(2)]
        self.write_source(self.source["meshes"][0][0])
        generator.generate_assets(self.options)
        after = self.gltf()
        self.assertEqual(before["meshes"][0], after["meshes"][0])
        self.assertEqual(
            [m["name"] for m in before["meshes"][1:]],
            [m["name"] for m in after["meshes"][2:]],
        )
        self.assertEqual(marker_arrays, [self.mesh_arrays(2), self.mesh_arrays(3)])
        self.assertEqual(after["meshes"][1]["name"], "__originalGround")

    def test_missing_texture_rejected_without_dangling_model(self):
        """源材质缺图时应明确失败，不能生成贴图索引越界的 GLB。"""
        (self.resource / "texture7.png").unlink()
        with self.assertRaisesRegex(FileNotFoundError, "texture7.png"):
            generator.generate_assets(self.options)
        self.assertFalse((self.output / "big-store1-original.glb").exists())
        self.assertFalse(list(self.root.rglob("*.meta")))

    def test_legacy_shape_and_names_only_inside_temporary_fixture(self):
        """旧模式保留原文件名、图像顺序、固定 UUID 与映射形状，测试不访问旧输出。"""
        self.source["materials"] = [{"name": "Palette", "image": 0} for _ in range(6)]
        self.write_source(self.source["meshes"][0][0])
        for index in range(4):
            (self.resource / f"texture{index}.png").write_bytes(b"legacy-fixture")
            generator.write_json(
                self.resource / f"texture{index}.png.meta",
                {"subMetas": {"t": {"importer": "texture", "uuid": f"old-image-{index}"}}},
            )
        with (
            patch.object(generator, "DEFAULT_RESOURCE", self.resource),
            patch.object(generator, "DEFAULT_OUTPUT", self.output),
        ):
            options = generator.GeneratorOptions(self.resource, self.output)
            generator.generate_assets(options)
        gltf, mapping = self.gltf("level1-editable.glb"), self.mapping()
        self.assertNotIn("name", gltf["scenes"][0])
        self.assertNotIn("sceneName", mapping)
        self.assertNotIn("pendingImports", mapping)
        self.assertNotIn("extras", mapping["nodes"][0])
        self.assertEqual(len(gltf["images"]), 4)
        self.assertTrue((self.output / "original-0.mtl").exists())
        self.assertEqual(mapping["glbUuid"], generator.legacy_uuid("level1-editable.glb"))
        self.assertEqual(
            mapping["materials"]["original-0"], generator.legacy_uuid("original-0.mtl")
        )
        self.assertEqual([p["material"] for p in gltf["meshes"][2]["primitives"]], [7, 6])

    def test_default_paths_are_unchanged_and_filename_cannot_escape(self):
        """默认参数继续指向旧工程，独立模型名不能写出指定输出目录。"""
        options = generator.parse_options([])
        self.assertEqual(options.resource_root, generator.DEFAULT_RESOURCE)
        self.assertEqual(options.output_root, generator.DEFAULT_OUTPUT)
        self.assertEqual(options.model_basename, "level1-editable")
        self.assertTrue(options.legacy_mode)
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            generator.parse_options(["--model-basename", "../escape"])


if __name__ == "__main__":
    unittest.main()
