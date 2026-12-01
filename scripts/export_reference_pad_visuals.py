"""按两张原 Unity 场景的设施、员工和地贴引用导出独立表现，不借用首店设施映射。"""

import argparse
import base64
import copy
import io
import json
from pathlib import Path
import re

from export_big_store_pad_visuals import PadExporter, enum_labels

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = Path.home() / "Documents/ChatGPT/rok/outputs/minimart-all/工作资料/关卡语义核对"


class ReferencePadExporter(PadExporter):
    """复用原精灵解码与无损透明画布恢复，设施和地贴身份始终来自本关。"""

    def __init__(self, number, level, components, source, semantics, destination):
        """读取实际场景引用表，并仅共享已核验的同版 UI 底图、时序和岗位原图。"""
        import UnityPy

        self.number = number
        self.level = level
        self.source = source
        self.destination = destination
        self.images = destination / "pad-sprites"
        self.images.mkdir(parents=True, exist_ok=True)
        self.sprite_prefix = f"store{number:02d}"
        self.environment = UnityPy.Environment()
        self.environment.path = str(source)
        self.scene = self.environment.load_file(str(source / f"level{level}"))
        nodes = json.loads(semantics.read_text())["nodes"]
        self.rows = []
        for raw in json.loads(components.read_text()):
            node = nodes[str(raw["node"])]
            self.rows.append(
                {
                    **raw,
                    "componentId": raw["id"],
                    "gameObjectId": raw["data"]["m_GameObject"]["m_PathID"],
                    "path": "/" + node["path"],
                }
            )
        self.by_go = {}
        self.by_component = {}
        for row in self.rows:
            self.by_go.setdefault(row["gameObjectId"], []).append(row)
            self.by_component[row["componentId"]] = row
        self.result = copy.deepcopy(
            json.loads((ROOT / "cocos-first/assets/resources/mm/pad-visuals.json").read_text())
        )
        for sprite in self.result["sprites"].values():
            sprite["file"] = "../" + sprite["file"]
            sprite["sharedResourceRoot"] = "mm"
        self.result["padDescriptors"] = {}
        self.result["padNodeDescriptors"] = {}
        self.result["sourceScene"] = f"Store_{number} / level{level}"
        self.result["visualMode"] = "legacy-amount"
        self.result["nativeVisualActivation"] = {
            "method": "RemoteConfigContainer.IsNewMatGroundVisualsActive@0x1f7dbe0",
            "virtualSceneIndex": level,
            "maxNewVisualSceneIndex": 6,
            "remoteKey": "toggle_new_ground_material",
            "apkDefaultEnabled": False,
            "newVisualEnabled": False,
            "reason": "VirtualSceneIndex > 6 时原生直接返回 false"
            if level > 6
            else "包内 RC_ToggleNewGroundMaterial.defaultValue.isEnabled=false；未假定线上覆盖",
            "evidence": "fidelity-audit/editor/reference-ground-visual-native-20261201.json",
        }
        self.export_legacy_geometry()
        lock = next(
            image for image in self.result["newGroundUI"]["images"] if image["name"] == "lock"
        )
        rect = lock["rect"]
        self.result["runtimeLayout"]["lockIcon"] = {
            "x": rect["m_AnchoredPosition"]["x"],
            "y": rect["m_AnchoredPosition"]["y"],
            "width": rect["m_SizeDelta"]["x"] * rect["m_LocalScale"]["x"],
            "height": rect["m_SizeDelta"]["y"] * rect["m_LocalScale"]["y"],
        }
        self.result["evidence"] = (
            "当前关卡 Factory/Shelf/Worker 原组件和 Sprite 引用；公共原版 UI 仅共享同字节素材，"
            "不共享第一店的设施或解锁目标映射。"
        )
        self.result["sectionNames"] = {
            str(row["data"]["sectionId"]): row["data"]["sectionName"]
            for row in self.rows
            if row["class"] == "StoreTileController" and row["data"].get("sectionName")
        }
        self.labels = enum_labels()
        self.next_mart_title = {
            "title": "Next Mart",
            "source": "运行时使用本关 nextMart 的作者名称",
        }
        self.errors = []

    def describe_target(self, row):
        """保留原设施或岗位图文分支；扩建仅引用已核验的通用原版扩建原图。"""
        if row["class"] == "StoreTileController":
            return {
                "title": "Mart\nExpansion",
                "icon": self.result["roleIcons"]["tileExpand"],
                "shelf": False,
                "sourceComponentId": row["componentId"],
                "sourceGameObjectId": row["gameObjectId"],
                "sourceClass": row["class"],
                "sourcePath": row["path"],
            }
        descriptor = self.facility(row)
        if descriptor:
            return descriptor
        if row["class"].startswith(("Factory", "Shelf")):
            return {
                "title": "",
                "icon": "",
                "shelf": False,
                "sourceComponentId": row["componentId"],
                "sourceGameObjectId": row["gameObjectId"],
                "sourceClass": row["class"],
                "sourcePath": row["path"],
                "nativeVisualFieldsEmpty": True,
                "evidence": "原组件图文引用为空；旧版金额地贴不使用新设施图文，禁止自选商品图补齐",
            }
        return None

    def export_legacy_geometry(self):
        """解码原 mat_Gray 网格、UV 与调色板，避免把编辑器定位角标当成原版角框。"""
        from UnityPy.helpers.MeshHelper import MeshHandler

        path = self.source / "sharedassets1.assets.split0"
        shared = self.environment.get_cab("sharedassets1.assets") or self.environment.load_file(
            str(path)
        )
        mesh_object = shared.objects[764]
        mesh = MeshHandler(mesh_object.read())
        mesh.process()
        palette_file = self.environment.get_cab(
            "sharedassets0.assets"
        ) or self.environment.load_file(str(self.source / "sharedassets0.assets.split0"))
        texture_object = palette_file.objects[8]
        image = texture_object.read().image
        output = io.BytesIO()
        image.save(output, format="PNG")
        image_file = self.images / "legacy-pad-palette.png"
        image_file.write_bytes(output.getvalue())
        self.result["sprites"]["legacy-pad-palette"] = {
            "sourceName": texture_object.read().m_Name,
            "sourceFile": "sharedassets0.assets",
            "sourcePathId": 8,
            "width": image.width,
            "height": image.height,
            "file": "pad-sprites/legacy-pad-palette.png",
            "dataUri": "data:image/png;base64," + base64.b64encode(output.getvalue()).decode(),
            "border": {"x": 0, "y": 0, "z": 0, "w": 0},
        }
        self.result["legacyGeometry"] = {
            "sourceMesh": "sharedassets1.assets:764",
            "sourceMaterial": "sharedassets0.assets:4",
            "sourceRenderer": "level3:18491; Mat_Activate_Plant_Tomato/mat_Gray/mat_Gray",
            "spriteKey": "legacy-pad-palette",
            "positions": [component for x, y, z in mesh.m_Vertices for component in (x, y, -z)],
            "normals": [component for x, y, z in mesh.m_Normals for component in (x, y, -z)],
            "uvs": [component for u, v in mesh.m_UV0 for component in (u, 1 - v)],
            "colors": [component for _vertex in mesh.m_Vertices for component in (1, 1, 1, 1)],
            "indices": [
                index
                for submesh in mesh.get_triangles()
                for a, b, c in submesh
                for index in (a, c, b)
            ],
        }
        self.result["runtimeLayout"]["width"] = 6
        self.result["runtimeLayout"]["height"] = 6
        self.result["runtimeLayout"]["amount"].update(x=0, y=0, width=5, height=2)

    def original_pad_target(self, row):
        """沿原 objectToActivateList 找首个有效视觉对象，不按节点中包含商品词猜图标。"""
        for reference in row["data"].get("objectToActivateList", []):
            if reference["m_FileID"]:
                continue
            for target in self.by_go.get(reference["m_PathID"], []):
                descriptor = self.describe_target(target)
                if descriptor:
                    return descriptor
        return None

    def definition_target(self, pad, stations, kind):
        """RC 运行时地贴按最终经营定义绑定原组件，招聘则精确回溯原员工名。"""
        name = pad.get("nodeName", "").split("/")[-1]
        target_name = re.sub(r"^Mat_(?:Unlock|Activate)_", "", name).removesuffix("_MatActivate")
        if kind == "hire":
            for row in self.rows:
                if (
                    row["name"] in {pad["id"], "_" + target_name, target_name}
                    and "Worker" in row["class"]
                ):
                    return self.describe_target(row)
            return None
        for station_id in pad.get("stations", []):
            component = stations[station_id].get("sourceComponentId")
            row = self.by_component.get(component)
            if row:
                descriptor = self.describe_target(row)
                if descriptor:
                    return descriptor
        for row in self.rows:
            if (
                kind == "build"
                and row["name"] == target_name
                and row["class"] == "StoreTileController"
            ):
                return self.describe_target(row)
        if kind == "build" and ("nextmart" in name.lower() or "nextmart" in pad["id"].lower()):
            row = next(row for row in self.rows if row["class"] == "MatNextStore")
            return self.describe_target(row)
        return None

    def export(self):
        """为每个本关建造和招聘入口输出完整描述，无法证实的映射直接报错。"""
        definition = json.loads((self.destination / "level-definition.json").read_text())
        stations = {station["id"]: station for station in definition["stations"]}
        originals = {}
        for row in self.rows:
            if row["class"] in {
                "MatActivateController",
                "MatSpecialConditionActivateController",
                "MatUnlockUpgradeController",
            }:
                descriptor = self.original_pad_target(row)
                if descriptor:
                    descriptor.update(
                        sourcePadComponent=row["componentId"],
                        sourcePadPath=row["path"],
                        hasVisualBlockedGround=row["data"].get("hasVisualBlockedGround"),
                    )
                    originals[row["name"]] = descriptor
        for kind, pads in (("build", definition["stages"]), ("hire", definition["jobs"])):
            for pad in pads:
                name = pad.get("nodeName", "").split("/")[-1]
                descriptor = self.definition_target(pad, stations, kind) or originals.get(name)
                if descriptor is None and pad["id"] == "nextMart":
                    row = next(row for row in self.rows if row["class"] == "MatNextStore")
                    descriptor = self.describe_target(row)
                if descriptor is None:
                    self.errors.append({"id": pad["id"], "nodeName": name, "kind": kind})
                    continue
                descriptor = copy.deepcopy(descriptor)
                if descriptor.get("dynamicTitle"):
                    descriptor["title"] = pad["name"]
                original = originals.get(name)
                if original:
                    for key in ("sourcePadComponent", "sourcePadPath", "hasVisualBlockedGround"):
                        descriptor[key] = original[key]
                if "hasVisualBlockedGround" in pad:
                    descriptor["hasVisualBlockedGround"] = pad["hasVisualBlockedGround"]
                key = f"job:{pad['id']}" if kind == "hire" else pad["id"]
                self.result["padDescriptors"][key] = descriptor
                if name:
                    self.result["padNodeDescriptors"][name] = descriptor
        if self.errors:
            raise ValueError(
                "本关地贴缺少原版图文映射：" + json.dumps(self.errors, ensure_ascii=False)
            )
        self.result["sourceComponents"] = len(self.result["padDescriptors"])
        target = self.destination / "pad-visuals.json"
        target.write_text(json.dumps(self.result, ensure_ascii=False, separators=(",", ":")))
        return target


def main():
    """为指定普通店生成独立资源，原始路径可覆盖以便复核和离线重建。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--number", type=int, choices=(3, 13), required=True)
    parser.add_argument("--components-dir", type=Path, default=Path("/tmp/mm-levels-1130"))
    parser.add_argument("--unity-data", type=Path, default=ROOT / "work/base-res/assets/bin/Data")
    parser.add_argument("--semantics-dir", type=Path, default=ARCHIVE)
    args = parser.parse_args()
    level = {3: 3, 13: 18}[args.number]
    destination = ROOT / f"cocos-first/assets/resources/mm/store{args.number:02d}"
    exporter = ReferencePadExporter(
        args.number,
        level,
        args.components_dir / f"level{level}-business.json",
        args.unity_data.resolve(),
        args.semantics_dir / f"level{level:02d}.json",
        destination,
    )
    print(exporter.export())


if __name__ == "__main__":
    main()
