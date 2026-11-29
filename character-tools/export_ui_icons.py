from pathlib import Path
import json
import UnityPy

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "character-export/ui-icons"
OUT.mkdir(parents=True, exist_ok=True)
SOURCE = ROOT / "work/base-res/assets/aa/Android"
env = UnityPy.load(str(SOURCE))
D = Path(
    "/Users/yikangzhuo/Documents/ChatGPT/rok/outputs/拆包项目归档/MyMiniMart/工作资料/全部关卡Unity数据"
)
core = UnityPy.Environment()
core.path = str(D)
for name in ["sharedassets0.assets", "sharedassets1.assets.split0"]:
    core.load_file(str(D / name))
want = {
    "tomatoIcon": "tomato",
    "wheatIcon": "wheat",
    "eggIcon": "egg",
    "milkIcon": "milk",
    "tomatoSauceIcon": "sauce",
    "flourBagIcon": "flour",
    "breadIcon": "bread",
    "happyIcon": "happy",
    "cryIcon": "cry",
    "icon-angryFace": "angry",
    "expresionlessIcon": "neutral",
    "evilLaughIcon": "evil-laugh",
    "roundedThoughtBubble": "thought-bubble",
    "bg-circle-patienceBar": "patience-circle",
    "barUI": "patience-bar",
}
found = {}
for source, objects in [
    ("original APK Addressables", env.objects),
    ("original APK serialized sharedassets", core.objects),
]:
    for obj in objects:
        if obj.type.name != "Sprite":
            continue
        sprite = obj.read()
        name = sprite.m_Name
        if name not in want:
            continue
        key = want[name]
        if key in found:
            continue
        im = sprite.image
        fn = key + ".png"
        im.save(OUT / fn)
        found[key] = {
            "file": fn,
            "sourceName": name,
            "sourceFile": obj.assets_file.name.split("/")[-1],
            "sourcePathId": str(obj.path_id),
            "source": source,
            "width": im.width,
            "height": im.height,
            "format": im.mode,
        }
# 这两张主界面原图按明确文件和 PathID 读取，避免同名 Circle 的其他主题版本混入。
for key, path_id in {"settings": 67, "customer-circle": 76}.items():
    obj = next(
        obj
        for obj in core.objects
        if obj.type.name == "Sprite"
        and obj.path_id == path_id
        and obj.assets_file.name.split("/")[-1].startswith("sharedassets0.assets")
    )
    sprite = obj.read()
    im = sprite.image
    filename = key + ".png"
    im.save(OUT / filename)
    found[key] = {
        "file": filename,
        "sourceName": sprite.m_Name,
        "sourceFile": "sharedassets0.assets",
        "sourcePathId": str(path_id),
        "source": "original APK serialized sharedassets",
        "width": im.width,
        "height": im.height,
        "format": im.mode,
    }
assert all(k in found for k in ["tomato", "wheat", "egg", "milk", "sauce", "flour", "bread"])
manifest = {
    "sourceVersion": "My Mini Mart 1.89.5",
    "note": (
        "Decoded original Unity Sprite image with atlas crop and transpar"
        "ency; no video screenshots or generated imagery. Standard first-"
        "store product names chosen exactly; themed Mart variants exclude"
        "d."
    ),
    "icons": found,
    "missingRequestedNames": [n for n, k in want.items() if k not in found],
}
(OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
print(json.dumps(manifest, ensure_ascii=False))
