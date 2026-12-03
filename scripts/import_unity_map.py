"""把离线 Unity 资产包导入当前独立 Creator 工程；默认保留已有作者修改。"""

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import sys
import time
from urllib.request import Request, urlopen
from zipfile import ZipFile
import generate_unity1201_level as adapter
from read_unity1201 import LuaTableReader

ROOT = Path(__file__).resolve().parents[1]


def guard(path):
    """拒绝 SVN 工作副本和符号链接写入目标，包含尚未创建目录的已有祖先。"""
    path = Path(os.path.abspath(path))
    for parent in [path, *path.parents]:
        if parent.is_symlink() or (parent / ".svn").exists():
            raise ValueError(f"拒绝向 SVN 或符号链接路径写入：{parent}")
    if path.exists() and path.is_dir():
        for current, dirs, files in os.walk(path, followlinks=False):
            for name in [*dirs, *files]:
                child = Path(current) / name
                if name == ".svn" or child.is_symlink():
                    raise ValueError(f"拒绝嵌套 SVN 或符号链接：{child}")
    return path


def rpc(endpoint, name, arguments):
    """只向明确指定的本机 Creator 发送请求，并校验业务成功和工程身份。"""
    body = json.dumps(
        {
            "jsonrpc": "2.0",
            "id": time.time_ns(),
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments},
        }
    ).encode()
    request = Request(endpoint, data=body, headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=120) as response:
        result = json.load(response)
    if result.get("error"):
        raise ValueError(result["error"])
    content = next(c["text"] for c in result["result"]["content"] if c["type"] == "text")
    result = json.loads(content)
    if not result.get("success") or result.get("project") != str(ROOT / "cocos-first"):
        raise ValueError(f"Creator 业务失败或工程不符：{result}")
    return result.get("data")


def unpack(package, destination):
    """先核对所有成员，再解包；拒绝越界路径、链接和过大的非资产载荷。"""
    guard(destination)
    with ZipFile(package) as archive:
        members = archive.infolist()
        if len(members) > 50000 or sum(v.file_size for v in members) > 2_000_000_000:
            raise ValueError("资产包超过当前导入器的容量范围")
        for item in members:
            path = PurePosixPath(item.filename.replace("\\", "/"))
            if path.is_absolute() or ".." in path.parts or ":" in str(path):
                raise ValueError(f"资产包成员路径越界：{item.filename}")
            if stat.S_ISLNK(item.external_attr >> 16):
                raise ValueError("资产包不能包含符号链接")
        for item in members:
            target = destination / item.filename.replace("\\", "/")
            if item.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(item) as source, target.open("wb") as output:
                    shutil.copyfileobj(source, output)


def static_layout(source, audit, template_name, output, dataset, source_path):
    """导入指定 Unity 地图 Prefab 的静态层级；玩法脚本留待独立适配器处理。"""
    template = next(t for t in source["templates"] if t["name"] == template_name)
    root = next(t for t in audit["templates"] if t["name"] == template_name)
    scene = {
        "source": source["source"],
        "omitGround": True,
        "embedEditorTextures": False,
        "materials": [],
        "meshes": [],
        "nodes": [],
    }
    material_ids = sorted({p["material"] for p in template["parts"] if p["active"]})
    material_map = {value: index for index, value in enumerate(material_ids)}
    for material_id in material_ids:
        material = source["materials"][material_id]
        image = int(Path(material["texture"]).stem.split("_")[-1]) if material["texture"] else None
        scene["materials"].append(
            {"name": material["name"], "image": image, "color": material["color"]}
        )
    shared = {}
    for index, part in enumerate(template["parts"]):
        if not part["active"]:
            continue
        key = (part["geometry"], part["material"])
        if key not in shared:
            geometry = source["geometries"][key[0]]
            material = source["materials"][key[1]]
            positions, normals = list(geometry["vertices"]), list(geometry["normals"])
            positions[2::3] = [-v for v in positions[2::3]]
            normals[2::3] = [-v for v in normals[2::3]]
            uvs = [
                v * material["uvScale"][i % 2] + material["uvOffset"][i % 2]
                for i, v in enumerate(geometry["uv"])
            ]
            uvs[1::2] = [1 - v for v in uvs[1::2]]
            indices = [
                v
                for i in range(0, len(geometry["indices"]), 3)
                for v in (
                    geometry["indices"][i],
                    geometry["indices"][i + 2],
                    geometry["indices"][i + 1],
                )
            ]
            shared[key] = len(scene["meshes"])
            scene["meshes"].append(
                [
                    {
                        "positions": positions,
                        "normals": normals,
                        "uvs": uvs,
                        "indices": indices,
                        "material": material_map[key[1]],
                    }
                ]
            )
            if material["texture"]:
                texture = PurePosixPath(material["texture"])
                if texture.is_absolute() or ".." in texture.parts:
                    raise ValueError("贴图引用越界")
                shutil.copyfile(
                    source_path / texture,
                    output / f"texture{scene['materials'][material_map[key[1]]]['image']}.png",
                )
        matrix = adapter.multiply(adapter.prefab_matrix(root), part["matrix"])
        converted = adapter.render_matrix(matrix)
        mesh = shared[key]
        try:
            transform = adapter.decompose(converted)
        except ValueError:
            mesh = len(scene["meshes"])
            scene["meshes"].append([adapter.bake_shape(scene["meshes"][shared[key]][0], converted)])
            transform = {
                "translation": [converted[3], converted[7], converted[11]],
                "rotation": [0, 0, 0, 1],
                "scale": [1, 1, 1],
            }
        scene["nodes"].append(
            {
                "name": f"UnityImport/{template_name}/{index}-{part['path']}",
                "mesh": mesh,
                **transform,
                "extras": {"facilityId": None},
            }
        )
    definition = {
        "id": dataset,
        "datasetRoot": dataset,
        "stations": [],
        "jobs": [],
        "stages": [
            {
                "id": "layout",
                "name": "静态地图",
                "cost": 0,
                "x": 0,
                "z": 0,
                "stations": [],
                "requires": [],
            }
        ],
        "initialUnlockedStages": ["layout"],
        "customerActivationSlots": [],
        "initialCash": [],
        "playerSpawn": {"x": 0, "z": 0},
        "customerSpawns": [{"x": 0, "z": 0}],
        "customerExits": [{"x": 0, "z": 0}],
        "navigation": {
            "bounds": {"minX": -200, "maxX": 200, "minZ": -200, "maxZ": 200},
            "obstacles": [],
        },
        "camera": {"offset": {"x": 30, "y": 80, "z": 80}, "orthoHeight": 30},
    }
    for name, data in [("scene.json", scene), ("level-definition.json", definition)]:
        (output / name).write_text(json.dumps(data, ensure_ascii=False))


def main():
    """以一个入口完成接收校验、转换、Creator 导入和原生场景保存，重复运行不覆盖作者修改。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--package", type=Path, required=True)
    parser.add_argument("--mode", choices=["egypt1201", "static"], default="egypt1201")
    parser.add_argument("--template")
    parser.add_argument("--name", default="unity-egypt1201")
    parser.add_argument("--scene", default="Store1201_Egypt")
    parser.add_argument("--mcp", default="http://127.0.0.1:3003/mcp")
    parser.add_argument("--check-only", action="store_true")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z0-9-]{1,64}", args.name) or not re.fullmatch(
        r"[A-Za-z0-9_]{1,64}", args.scene
    ):
        raise ValueError("名称仅允许安全的稳定标识")
    if args.mode == "static" and not args.template:
        raise ValueError("静态导入需要 --template 指定实际地图 Prefab 名称")
    if args.mode == "egypt1201" and (
        args.name != "unity-egypt1201" or args.scene != "Store1201_Egypt"
    ):
        raise ValueError("1201玩法适配器使用已登记的独立入口；其他地图请用 static 模式")
    if not re.fullmatch(r"http://(127\.0\.0\.1|localhost):\d+/mcp", args.mcp):
        raise ValueError("Creator 接口只接受本机地址")
    package = args.package.resolve(strict=True)
    hasher = hashlib.sha256()
    with package.open("rb") as stream:
        # 分块读取同一资产包，兼容系统 Python 并避免一次占用整个包的内存。
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            hasher.update(block)
    digest = hasher.hexdigest()
    dataset = "mm/" + args.name
    resource = guard(ROOT / "cocos-first/assets/resources" / dataset)
    models = guard(
        ROOT
        / "cocos-first/assets"
        / ("editor-models-" + args.name.replace("unity-egypt1201", "unity1201"))
    )
    cache = guard(Path.home() / "Documents/MiniMart-UnityImport/Cache" / digest[:16])
    project = rpc(args.mcp, "cocos_editor", {"action": "project_info"})
    if project["path"] != str(ROOT / "cocos-first"):
        raise ValueError("请先打开当前 worktree 的 Creator 工程")
    record = resource / "import-receipt.json"
    if record.exists():
        previous = json.loads(record.read_text())
        if previous["sha256"] != digest:
            raise ValueError("已有不同源包；请改用新名称，保留原作者布局")
    if args.check_only:
        print(
            json.dumps(
                {
                    "status": "ready",
                    "sha256": digest,
                    "dataset": dataset,
                    "existingAuthoringPreserved": True,
                },
                ensure_ascii=False,
            )
        )
        return
    pending = resource / "import-pending.json"
    owned_pending = pending.exists() and json.loads(pending.read_text()).get("sha256") == digest
    if not record.exists() and not owned_pending and (resource / "scene.json").exists():
        raise ValueError("目标已有作者资源且无本导入器收据；请用新名称或 --check-only，拒绝覆盖")
    if record.exists():
        print("同一源包已导入，保留已有节点与作者修改。")
        rpc(
            args.mcp,
            "cocos_scene",
            {"action": "open", "scenePath": f"db://assets/scenes/{args.scene}.scene"},
        )
        return
    unpack(package, cache / "export")
    source_path = cache / "export"
    source = json.loads((source_path / "unity-export.json").read_text(encoding="utf-8-sig"))
    audit = json.loads((source_path / "geometry-audit.json").read_text(encoding="utf-8-sig"))
    resource.mkdir(parents=True, exist_ok=True)
    pending.write_text(json.dumps({"sha256": digest}))
    if args.mode == "egypt1201":
        for path in (source_path / "source").glob("*.lua"):
            data = LuaTableReader(path.read_text(encoding="utf-8-sig")).value()
            (cache / (path.stem + ".json")).write_text(json.dumps(data, ensure_ascii=False))
        adapter.WORK, adapter.OUT = cache, resource
        adapter.main()
    else:
        static_layout(source, audit, args.template, resource, dataset, source_path)
    rpc(
        args.mcp, "cocos_asset", {"action": "refresh", "folder": "db://assets/resources/" + dataset}
    )
    for attempt in range(12):
        subprocess.run(
            [
                sys.executable,
                str(ROOT / "scripts/generate_editor_mesh_assets.py"),
                "--resource-root",
                str(resource),
                "--output-root",
                str(models),
                "--scene-name",
                args.scene,
                "--model-basename",
                "unity-map",
                "--creator-meta",
            ],
            check=True,
        )
        if attempt == 0:
            rpc(
                args.mcp,
                "cocos_asset",
                {"action": "refresh", "folder": "db://assets/" + models.name},
            )
        mapping = json.loads((models / "mesh-map.json").read_text())
        if not mapping.get("pendingImports"):
            break
        if attempt == 11:
            raise ValueError("Creator 导入尚未就绪；保留中间产物以便排查")
        print("等待 Creator 完成原生资源导入…", flush=True)
        time.sleep(2)
    env = {
        **os.environ,
        "MINIMART_IMPORT_SCENE": args.scene,
        "MINIMART_IMPORT_DATASET": dataset,
        "MINIMART_IMPORT_MODELS": str(models / "mesh-map.json"),
        "MINIMART_IMPORT_MCP": args.mcp,
        "MINIMART_IMPORT_OPEN": "1",
        "MINIMART_IMPORT_REPORT": str(cache / "import-result.json"),
        "MINIMART_IMPORT_STATIC": "1" if args.mode == "static" else "0",
    }
    subprocess.run(["node", str(ROOT / "scripts/build_unity1201_editor.mjs")], env=env, check=True)
    record.write_text(
        json.dumps(
            {
                "sha256": digest,
                "sourcePackage": str(package),
                "mode": args.mode,
                "scene": args.scene,
                "dataset": dataset,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    pending.unlink(missing_ok=True)
    print(
        json.dumps(
            {
                "status": "imported",
                "scene": args.scene,
                "sha256": digest,
                "runtimeGameplayAdapted": args.mode == "egypt1201",
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
