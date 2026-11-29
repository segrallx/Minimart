"""从 Big_Store_1 的真实组件与 Sprite 引用生成独立地贴资源，不改写普通版资源。"""

import argparse
import base64
import copy
import hashlib
import io
import json
from pathlib import Path
import re
import struct

from PIL import Image
import UnityPy


ROOT = Path(__file__).resolve().parents[1]


def enum_labels():
    """读取 APK 元数据中的 MyObjectType 原枚举名，保持货架标题与原生字符串规则一致。"""
    data = (ROOT / "work/native/assets/bin/Data/Managed/Metadata/global-metadata.dat").read_bytes()
    header = struct.unpack_from("<64I", data)
    defaults = {}
    for index in range(header[17] // 12):
        field, _, offset = struct.unpack_from("<3i", data, header[16] + index * 12)
        defaults[field] = offset

    def string(index):
        """按元数据字符串表索引读取 UTF-8 文本，不从设施英文名猜枚举。"""
        offset = header[6] + index
        return data[offset : data.index(0, offset)].decode()

    def integer(offset):
        """解码 IL2CPP 压缩有符号常量，保留大于单字节范围的后期商品枚举。"""
        first = data[offset]
        if first < 0x80:
            value = first
        elif first < 0xC0:
            value = ((first & 0x3F) << 8) | data[offset + 1]
        elif first < 0xE0:
            value = (
                ((first & 0x1F) << 24)
                | (data[offset + 1] << 16)
                | (data[offset + 2] << 8)
                | data[offset + 3]
            )
        elif first == 0xF0:
            value = struct.unpack_from("<I", data, offset + 1)[0]
        else:
            raise ValueError(f"未支持的枚举压缩首字节：{first}")
        return -(value // 2 + 1) if value & 1 else value // 2

    for index in range(header[41] // 88):
        record = struct.unpack_from("<16i8H2I", data, header[40] + index * 88)
        if string(record[0]) != "MyObjectType":
            continue
        result = {}
        for relative in range(record[18]):
            field = record[8] + relative
            name, _, _ = struct.unpack_from("<3i", data, header[24] + field * 12)
            if field in defaults:
                result[integer(header[18] + defaults[field])] = string(name)
        return result
    raise ValueError("APK 元数据缺少 MyObjectType")


class PadExporter:
    """只处理表现所需的原图和文本引用，费用、门槛及付款规则由经营定义负责。"""

    def __init__(self, source, components, destination):
        """载入 scene21 与已解码组件，复制公共地贴布局并建立独立输出目录。"""
        self.source = source
        self.destination = destination
        self.images = destination / "pad-sprites"
        self.images.mkdir(parents=True, exist_ok=True)
        self.environment = UnityPy.Environment()
        self.environment.path = str(source)
        self.scene = self.environment.load_file(str(source / "level21"))
        self.rows = json.loads(components.read_text())
        self.by_go = {}
        for row in self.rows:
            self.by_go.setdefault(row["gameObjectId"], []).append(row)
        self.result = copy.deepcopy(
            json.loads((ROOT / "cocos-first/assets/resources/mm/pad-visuals.json").read_text())
        )
        for sprite in self.result["sprites"].values():
            sprite["file"] = "../" + sprite["file"]
            sprite["sharedResourceRoot"] = "mm"
        self.result["padDescriptors"] = {}
        self.result["padNodeDescriptors"] = {}
        self.result["sourceScene"] = "scene21 · Big_Store_1"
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
        self.result["sectionNames"] = {
            str(row["data"]["sectionId"]): row["data"]["sectionName"]
            for row in self.rows
            if row["class"].endswith("StoreTileController")
        }
        self.labels = enum_labels()
        self.errors = []

    def resolve(self, pointer):
        """按场景自己的外部引用表定位 Sprite，不跨场景套用同一个 FileID。"""
        if not pointer or not pointer.get("m_PathID"):
            return None
        file_id = pointer["m_FileID"]
        target = self.scene
        if file_id:
            name = self.scene.externals[file_id - 1].path.split("/")[-1]
            target = self.environment.get_cab(name)
            if target is None:
                filename = self.source / name
                if not filename.exists():
                    filename = self.source / (name + ".split0")
                target = self.environment.load_file(str(filename))
        return target.objects[pointer["m_PathID"]]

    def sprite(self, pointer):
        """恢复原 Sprite.rect 画布，保存未缩放裁片及真实透明偏移，避免图标看起来过大。"""
        obj = self.resolve(pointer)
        if obj is None:
            return None
        sprite = obj.read()
        tree = obj.read_typetree()
        filename = obj.assets_file.name.split("/")[-1]
        for key, existing in self.result["sprites"].items():
            if existing["sourceFile"] == filename and int(existing["sourcePathId"]) == obj.path_id:
                return key
        render_data = tree["m_RD"]
        offset = render_data["textureRectOffset"]
        if sprite.m_SpriteAtlas.path_id:
            atlas = sprite.m_SpriteAtlas.deref_parse_as_object()
            for atlas_key, atlas_data in atlas.m_RenderDataMap:
                if atlas_key == sprite.m_RenderDataKey:
                    atlas_offset = atlas_data.textureRectOffset
                    offset = {"x": atlas_offset.x, "y": atlas_offset.y}
                    break
        rect = tree["m_Rect"]
        cropped = sprite.image.convert("RGBA")
        size = (round(rect["width"]), round(rect["height"]))
        left = round(offset["x"])
        top = size[1] - round(offset["y"]) - cropped.height
        canvas = Image.new("RGBA", size)
        canvas.paste(cropped, (left, top))
        if (
            canvas.crop((left, top, left + cropped.width, top + cropped.height)).tobytes()
            != cropped.tobytes()
        ):
            raise ValueError(f"Sprite 裁片还原丢失像素：{sprite.m_Name}")
        output = io.BytesIO()
        canvas.save(output, format="PNG")
        data = output.getvalue()
        identity = f"{filename}:{obj.path_id}"
        key = "big-" + hashlib.sha256(identity.encode()).hexdigest()[:12]
        target = self.images / (key + ".png")
        target.write_bytes(data)
        self.result["sprites"][key] = {
            "sourceName": sprite.m_Name,
            "sourceFile": filename,
            "sourcePathId": obj.path_id,
            "width": size[0],
            "height": size[1],
            "border": tree["m_Border"],
            "pivot": tree["m_Pivot"],
            "rect": rect,
            "pixelsPerUnit": tree["m_PixelsToUnits"],
            "packedCropSize": list(cropped.size),
            "pasteOffsetTopLeft": [left, top],
            "restoredOriginalRect": True,
            "file": "pad-sprites/" + target.name,
            "dataUri": "data:image/png;base64," + base64.b64encode(data).decode(),
        }
        return key

    def facility(self, row):
        """由原设施类型及图标引用生成描述，工作人员沿用同一原生角色分支。"""
        data = row["data"]
        class_name = row["class"].split(".")[-1]
        description = {
            "sourceComponentId": row["componentId"],
            "sourceGameObjectId": row["gameObjectId"],
            "sourceClass": class_name,
            "sourcePath": row["path"],
        }
        if class_name.startswith("Factory"):
            icon = self.sprite(data.get("factoryIcon"))
            title = data.get("factoryVisualName") or data.get("factoryName")
            if icon and title:
                return {**description, "icon": icon, "title": title, "shelf": False}
        if class_name.startswith("Shelf"):
            item = self.sprite(data.get("itemIcon"))
            icon = item or self.sprite(data.get("shelfIcon"))
            enum = self.labels.get(data.get("shelfObjectType"))
            if icon and enum:
                name = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", enum)
                suffix = "Fridge" if class_name == "ShelfFridgeController" else "Shelf"
                return {
                    **description,
                    "icon": icon,
                    "title": name + "\n" + suffix,
                    "shelf": bool(item),
                }
        roles = self.result["roleIcons"]
        worker_roles = {
            "WorkerCashierController": ("Cashier", roles["cashierSprite"]),
            "PlayerWorkerAgentController": ("Shelver", roles["workerSprite"]),
            "PlayerWorkerChefController": ("Chef", roles["chefSprite"]),
            "PlayerWorkerFarmController": ("Farmer", roles["workerSprite"]),
        }
        if class_name in worker_roles:
            title, icon = worker_roles[class_name]
            return {**description, "icon": icon, "title": title, "shelf": False}
        if class_name == "CashierController":
            icon = self.sprite(data.get("icon")) or "Cashier Desk"
            return {**description, "icon": icon, "title": "Cashier", "shelf": False}
        if class_name == "MatNextStore":
            return {**description, "icon": "Map_Blue", "title": "", "dynamicTitle": True}
        return None

    def export(self):
        """只导出店内 MatSpecialCondition 地贴，CityMap 建筑另存清单，不伪装成现金地贴。"""
        pads = [
            row
            for row in self.rows
            if row["class"].endswith("MatSpecialConditionActivateController")
        ]
        for row in pads:
            data = row["data"]
            description = None
            for reference in data["objectToActivateList"]:
                if reference["m_FileID"]:
                    continue
                for target in self.by_go.get(reference["m_PathID"], []):
                    description = self.facility(target)
                    if description:
                        break
                if description:
                    break
            if description is None and re.fullmatch(
                r"Mat_Activate_S\d+_Expansion_\d+", row["name"]
            ):
                description = {
                    "icon": self.result["roleIcons"]["tileExpand"],
                    "title": "Mart\nExpansion",
                    "source": "Section expansion holder; original tileExpand/native expansion title",
                    "shelf": False,
                }
            if description is None:
                self.errors.append({"name": row["name"], "component": row["componentId"]})
                continue
            description.update(
                sourcePadComponent=row["componentId"],
                sourcePadPath=row["path"],
                hasVisualBlockedGround=data.get("hasVisualBlockedGround"),
                unlockSectionId=data.get("unlockSectionId"),
                unlockExpansionLevel=data.get("unlockExpansionLevel"),
            )
            self.result["padDescriptors"][row["name"]] = description
            self.result["padNodeDescriptors"][row["name"]] = description
        if self.errors:
            raise ValueError(
                "存在未准确识别的店内地贴：" + json.dumps(self.errors, ensure_ascii=False)
            )
        self.result["sourceComponents"] = len(pads)
        self.result["excludedWorldMapComponents"] = [
            {"id": row["componentId"], "name": row["name"], "class": row["class"]}
            for row in self.rows
            if row["class"].endswith("CityMapActivateController")
        ]
        target = self.destination / "pad-visuals.json"
        target.write_text(json.dumps(self.result, ensure_ascii=False, separators=(",", ":")))
        return target


def main():
    """接受显式原始资源目录，默认写入 Big 专用资源根，避免依赖个人旧导出路径。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--unity-data", type=Path, required=True)
    parser.add_argument(
        "--components",
        type=Path,
        default=ROOT / "fidelity-audit/mobile-first-level/scene21-business-components.json",
    )
    parser.add_argument(
        "--destination", type=Path, default=ROOT / "cocos-first/assets/resources/mm/big-store1"
    )
    arguments = parser.parse_args()
    exporter = PadExporter(arguments.unity_data, arguments.components, arguments.destination)
    print(exporter.export())


if __name__ == "__main__":
    main()
