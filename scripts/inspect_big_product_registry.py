"""从 scene21 的 MyObject 原组件读取产品枚举、引用与预制默认值，保留全局注册证据。"""

from pathlib import Path
import json
import struct
import UnityPy

ROOT = Path(__file__).resolve().parents[1]
D = Path(
    "/Users/yikangzhuo/Documents/ChatGPT/rok/outputs/拆包项目归档/MyMiniMart/工作资料/全部关卡Unity数据"
)
OUT = ROOT / "fidelity-audit/mobile-first-level/render"
OUT.mkdir(parents=True, exist_ok=True)
env = UnityPy.Environment()
env.path = str(D)
scene = env.load_file(str(D / "level21"))
files = {scene.name: scene}


def load(name):
    """按 Unity 依赖文件名加载一次资源，兼容原 APK 拆分文件名。"""
    if name not in files:
        path = D / name
        if not path.exists():
            path = D / (name + ".split0")
        files[name] = env.load_file(str(path))
    return files[name]


def resolve(pair, asset):
    """解析组件头或字段中的原 PPtr，空引用不伪造替代对象。"""
    file_id, path_id = pair
    if not path_id:
        return None
    source = load(asset.externals[file_id - 1].path.split("/")[-1]) if file_id else asset
    return source.objects[path_id]


def reference_info(obj):
    """为直接网格或图标引用保存原文件、PathID 与名称。"""
    if obj is None:
        return None
    return {"name": obj.read().m_Name, "file": obj.assets_file.name, "id": obj.path_id}


rows = []
script_names = {}
for obj in list(scene.objects.values()):
    if obj.type.name != "MonoBehaviour":
        continue
    raw = obj.get_raw_data()
    script_ref = struct.unpack_from("<iq", raw, 16)
    if script_ref not in script_names:
        script = resolve(script_ref, scene)
        script_names[script_ref] = script.read().m_ClassName if script else ""
    if script_names[script_ref] != "MyObject":
        continue
    game_object = resolve(struct.unpack_from("<iq", raw), scene)
    if game_object is None:
        continue
    # 字段偏移来自 APK 1.89.5 类型定义；尾部保留 Addressables GUID 与子资源名原字节。
    rows.append(
        {
            "name": game_object.read().m_Name,
            "id": obj.path_id,
            "objectType": struct.unpack_from("<i", raw, 32)[0],
            "mesh": reference_info(resolve(struct.unpack_from("<iq", raw, 36), scene)),
            "icon": reference_info(resolve(struct.unpack_from("<iq", raw, 48), scene)),
            "unused": bool(raw[60]),
            "price": struct.unpack_from("<f", raw, 64)[0],
            "demandQuota": struct.unpack_from("<i", raw, 68)[0],
            "tail": raw[72:].hex(),
        }
    )
(OUT / "product-components.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2))
print("全局 MyObject 注册证据", len(rows), "；关卡实际商品须另与本场景设施字段交集核对")
