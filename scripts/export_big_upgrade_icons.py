"""按原员工组件的 workerStackSpriteIcon 导出升级主人图，保留机器原商品图回退。"""

import argparse
import json
from pathlib import Path

from export_big_store_pad_visuals import PadExporter, ROOT


def main():
    """追加原主人图到 Big 公共图标表，不以设施名称猜角色，也不改写已有商品图标。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--unity-data", type=Path, required=True)
    arguments = parser.parse_args()
    destination = ROOT / "cocos-first/assets/resources/mm/big-store1"
    components = ROOT / "fidelity-audit/mobile-first-level/scene21-business-components.json"
    exporter = PadExporter(arguments.unity_data, components, destination)
    definition = json.loads((destination / "level-definition.json").read_text())
    rows = {row["componentId"]: row for row in exporter.rows}
    icons_path = destination / "ui-icons.json"
    icons = json.loads(icons_path.read_text())
    owners = [
        ("player", next(row for row in exporter.rows if row["class"] == "PlayerHumanController"))
    ]
    for job in definition["jobs"]:
        if job["role"] != "cashier":
            owners.append((job["id"], rows[job["workerSourceComponentId"]]))
    manifest = {}
    for owner_id, row in owners:
        pointer = row["data"]["workerStackSpriteIcon"]
        sprite_key = exporter.sprite(pointer)
        sprite = exporter.result["sprites"][sprite_key]
        key = "upgrade-owner:" + owner_id
        icons[key] = sprite["dataUri"]
        manifest[key] = {
            "sourceComponentId": row["componentId"],
            "sourcePath": row["path"],
            "sourceField": "workerStackSpriteIcon",
            "sourcePointer": pointer,
            "sourceSprite": {name: value for name, value in sprite.items() if name != "dataUri"},
            "usage": "升级主人头像；当前原组件仅此 Sprite 字段，不把速度数值图标混为主人头像。",
        }
    icons_path.write_text(json.dumps(icons, ensure_ascii=False, separators=(",", ":")))
    report = ROOT / "fidelity-audit/mobile-first-level/ui/upgrade-owner-icons.json"
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    print(f"已追加 {len(manifest)} 个原主人图标：{icons_path}")


if __name__ == "__main__":
    main()
