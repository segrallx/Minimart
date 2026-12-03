"""整理 ROK 可玩广告的原始动画、贴图与材质参数，保留字节校验和用途索引。"""

import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re
import shutil


ROOT = Path(__file__).resolve().parents[1]
BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
IMAGE_EXTENSIONS = {".webp", ".png", ".jpg", ".jpeg"}


def read_json(filename):
    """读取原始构建或运行时转储，不执行其中的游戏脚本。"""
    return json.loads(Path(filename).read_text(encoding="utf-8"))


def write_json(filename, value):
    """生成可复核的 UTF-8 索引，保留原始中文资源名。"""
    filename = Path(filename)
    filename.parent.mkdir(parents=True, exist_ok=True)
    filename.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def decode_uuid(value):
    """展开 Creator 的 22 位压缩 UUID，并保留导入器子资源后缀。"""
    head, separator, tail = value.partition("@")
    if len(head) != 22:
        return value
    hexadecimal = head[:2]
    for offset in range(2, 22, 2):
        number = BASE64.index(head[offset]) * 64 + BASE64.index(head[offset + 1])
        hexadecimal += f"{number:03x}"
    uuid = "-".join(
        [
            hexadecimal[:8],
            hexadecimal[8:12],
            hexadecimal[12:16],
            hexadecimal[16:20],
            hexadecimal[20:],
        ]
    )
    return uuid + (separator + tail if separator else "")


def safe_name(value):
    """将来源名称转为跨平台文件名，不丢掉便于策划检索的中文。"""
    value = re.sub(r"[^\w\u3400-\u9fff-]+", "-", value, flags=re.UNICODE)
    return value.strip("-")[:60] or "unnamed"


def short_uuid(value):
    """为同名动作与材质附加稳定标识，防止覆盖不同角色的同名资源。"""
    return value[:8] + ("-" + value.split("@", 1)[1] if "@" in value else "")


def asset_references(value):
    """递归读取材质属性中的资源引用，保留每个贴图槽的来源。"""
    found = set()
    if isinstance(value, dict):
        if "__uuid__" in value:
            found.add(value["__uuid__"])
        for item in value.values():
            found.update(asset_references(item))
    elif isinstance(value, list):
        for item in value:
            found.update(asset_references(item))
    return found


def usage_index(prefabs):
    """把场景和预制体节点反向索引到资源，去掉运行时实例带来的重复用途。"""
    usages = defaultdict(set)
    for prefab in prefabs:
        for node in prefab["nodes"]:
            context = (prefab["name"], node["name"])
            for key in ["meshUuid", "skeletonUuid"]:
                if node.get(key):
                    usages[node[key]].add(context)
            for key in ["materialUuids", "animationUuids"]:
                for uuid in node.get(key, []):
                    if uuid:
                        usages[uuid].add(context)
    return usages


def source_files(unpacked):
    """按来源 UUID 索引二进制文件，不把引擎 JavaScript 混入素材包。"""
    sources = defaultdict(list)
    for filename in sorted((unpacked / "assets").glob("*/*/*/*")):
        if filename.is_file():
            sources[filename.stem].append(filename)
    return sources


def source_locations(unpacked):
    """还原构建包中每个资源所在的共享 JSON 包及其索引。"""
    locations = {}
    for config_file in sorted((unpacked / "assets").glob("*/config.json")):
        config = read_json(config_file)
        uuids = config.get("uuids", [])
        packed = set()
        for pack_uuid, members in config.get("packs", {}).items():
            package = config_file.parent / "import" / pack_uuid[:2] / (pack_uuid + ".json")
            for index, member in enumerate(members):
                uuid = decode_uuid(uuids[member])
                locations[uuid] = {"file": package, "packIndex": index}
                packed.add(member)
        for index, compact_uuid in enumerate(uuids):
            if index in packed:
                continue
            uuid = decode_uuid(compact_uuid)
            filename = config_file.parent / "import" / uuid[:2] / (uuid + ".json")
            if filename.is_file():
                locations[uuid] = {"file": filename}
    return locations


def copy_original(source, destination, unpacked, output):
    """复制原始字节并立即核对哈希，防止导出过程中静默转码。"""
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, destination)
    original = source.read_bytes()
    copied = destination.read_bytes()
    if original != copied:
        raise ValueError(f"原始资源复制后内容不同：{source}")
    return {
        "source": source.relative_to(unpacked).as_posix(),
        "file": destination.relative_to(output).as_posix(),
        "bytes": len(copied),
        "sha256": hashlib.sha256(copied).hexdigest(),
    }


def usages_for(uuid, usages):
    """把集合形式的反向用途转换为稳定排序的 JSON 记录。"""
    return [{"prefab": prefab, "node": node} for prefab, node in sorted(usages.get(uuid, set()))]


def export_animations(assets, sources, usages, unpacked, output):
    """逐条保留 CCON 动画原件，分别标记三套角色骨架与 UI 动画。"""
    groups = {
        "1d5e28a4-ab38-4165-b110-9b352ff29e42": "主角",
        "2b72842c-d493-4852-8639-14d0ed890ad8": "难民-npc",
        "2eb7d119-bd4e-4ec3-a992-84bfb96ca835": "小弟",
    }
    result = []
    for asset in assets:
        if asset["type"] != "cc.AnimationClip":
            continue
        uuid = asset["uuid"]
        originals = [p for p in sources[uuid] if p.suffix in {".bin", ".cconb"}]
        if len(originals) != 1:
            raise ValueError(f"动画原件数量不唯一：{uuid} {originals}")
        source = originals[0]
        if source.read_bytes()[:4] != b"CCON":
            raise ValueError(f"动画不是 CCON 二进制：{source}")
        rig = groups.get(uuid.split("@", 1)[0], "UI与引导")
        filename = safe_name(asset["name"]) + "-" + short_uuid(uuid) + ".cconb"
        record = copy_original(source, output / "animations" / rig / filename, unpacked, output)
        record.update(
            {
                "uuid": uuid,
                "name": asset["name"],
                "group": rig,
                "kind": "skeletal" if rig != "UI与引导" else "ui-or-node",
                "durationSeconds": asset["duration"],
                "sampleRate": asset["sample"],
                "speed": asset["speed"],
                "wrapMode": asset["wrapMode"],
                "uses": usages_for(uuid, usages),
                "compatibility": (
                    "原始 CCON 构建资源，不能将扩展名改成 .anim 直接作为 Creator 作者资源；"
                    "骨骼动画优先使用同组 GLB 中转换后的动画。"
                ),
            }
        )
        result.append(record)
    return result


def export_textures(assets, usages, unpacked, output):
    """保留所有内嵌图片原件，使用关联材质名补齐缺失的纹理名称。"""
    textures = {a["uuid"]: a for a in assets if a["type"] == "cc.Texture2D"}
    images = {a["uuid"]: a for a in assets if a["type"] == "cc.ImageAsset"}
    materials = [a for a in assets if a["type"] == "cc.Material"]
    image_materials = defaultdict(list)
    for material in materials:
        for reference in asset_references(material.get("props", [])):
            texture = textures.get(reference)
            if texture and texture.get("imageUuid"):
                image_materials[texture["imageUuid"]].append(material)
    result = []
    for source in sorted((unpacked / "assets").glob("*/*/*/*")):
        if source.suffix.lower() not in IMAGE_EXTENSIONS:
            continue
        uuid = source.stem
        image = images.get(uuid, {})
        associated = image_materials.get(uuid, [])
        aliases = sorted({m["name"] for m in associated if m["name"]})
        name = image.get("name") or (aliases[0] if aliases else "图集或UI贴图")
        filename = safe_name(name) + "-" + short_uuid(uuid) + source.suffix.lower()
        record = copy_original(source, output / "textures" / filename, unpacked, output)
        uses = set()
        for material in associated:
            uses.update(usages.get(material["uuid"], set()))
        record.update(
            {
                "uuid": uuid,
                "name": name,
                "aliases": aliases,
                "width": image.get("width"),
                "height": image.get("height"),
                "materialUuids": sorted(m["uuid"] for m in associated),
                "uses": [{"prefab": prefab, "node": node} for prefab, node in sorted(uses)],
                "compatibility": (
                    "保留构建包图片的原始格式与像素；共享图集不可按单个节点名整张替换。"
                ),
            }
        )
        result.append(record)
    return result


def export_materials(assets, usages, locations, unpacked, output):
    """保存材质参数及关联的编译效果资源，明确它们需要 Cocos 专用重建。"""
    materials = []
    effects = {}
    for asset in assets:
        if asset["type"] != "cc.Material":
            continue
        uuid = asset["uuid"]
        filename = safe_name(asset["name"]) + "-" + short_uuid(uuid) + ".json"
        record = {
            **asset,
            "uses": usages_for(uuid, usages),
            "compatibility": (
                "这是来源材质参数记录，不是可直接导入的 .mtl；自定义 HSV、描边、"
                "粒子与 UI 效果需要在目标 Creator 工程重建。GLB 的标准材质只保留可映射项。"
            ),
        }
        write_json(output / "materials" / filename, record)
        materials.append(
            {
                "uuid": uuid,
                "name": asset["name"],
                "file": "materials/" + filename,
                "effectUuid": asset.get("effectUuid"),
                "effectName": asset.get("effectName"),
                "uses": record["uses"],
            }
        )
        effect_uuid = asset.get("effectUuid")
        if not effect_uuid or effect_uuid in effects:
            continue
        location = locations.get(effect_uuid)
        effect = {
            "uuid": effect_uuid,
            "name": asset.get("effectName"),
            "compatibility": "保留编译后 Cocos 效果数据作为复原证据，不是原始 .effect 源码。",
        }
        if location:
            packed = read_json(location["file"])
            if "packIndex" in location:
                index = location["packIndex"]
                compiled = packed[:5] + packed[5][index]
                effect["packIndex"] = index
            else:
                compiled = packed
            effect_filename = safe_name(asset.get("effectName", "effect"))
            effect_filename += "-" + short_uuid(effect_uuid) + ".compiled.json"
            write_json(output / "materials" / "effects" / effect_filename, compiled)
            effect["file"] = "materials/effects/" + effect_filename
            effect["source"] = location["file"].relative_to(unpacked).as_posix()
        effects[effect_uuid] = effect
    return materials, list(effects.values())


def main():
    """按可复现输入生成素材原件与索引，对缺失或不唯一的动画立即报错。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime", type=Path, default=ROOT / "temp/runtime-dump.json")
    parser.add_argument("--unpacked", type=Path, default=ROOT / "temp/rok-pa-unpacked")
    parser.add_argument(
        "--output",
        type=Path,
        default=ROOT / "asset-library/rok-refugee-20261110",
    )
    args = parser.parse_args()
    runtime = read_json(args.runtime)
    assets = runtime["assets"]
    usages = usage_index(runtime["prefabs"])
    sources = source_files(args.unpacked)
    locations = source_locations(args.unpacked)
    animations = export_animations(assets, sources, usages, args.unpacked, args.output)
    textures = export_textures(assets, usages, args.unpacked, args.output)
    materials, effects = export_materials(assets, usages, locations, args.unpacked, args.output)
    index = {
        "sourceTitle": "ROK_PA_Applovin_救助难民迭代_20261110.html",
        "sourceEngineVersion": runtime.get("engineVersion"),
        "summary": {
            "animations": len(animations),
            "skeletalAnimations": sum(a["kind"] == "skeletal" for a in animations),
            "textures": len(textures),
            "materialParameterRecords": len(materials),
            "compiledEffectRecords": len(effects),
            "animationGroups": dict(Counter(a["group"] for a in animations)),
        },
        "animations": animations,
        "textures": textures,
        "materials": materials,
        "effects": effects,
        "prefabs": [
            {
                "uuid": prefab["uuid"],
                "name": prefab["name"],
                "nodeCount": len(prefab["nodes"]),
                "componentTypes": sorted(
                    {
                        component
                        for node in prefab["nodes"]
                        for component in node.get("components", [])
                    }
                ),
            }
            for prefab in runtime["prefabs"]
        ],
    }
    write_json(args.output / "source-index.json", index)
    print(json.dumps(index["summary"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
