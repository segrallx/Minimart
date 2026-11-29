"""读取原版 Addressables，导出 Big_Store_1 实际商品的原始几何、材质与调色板贴图。"""

from pathlib import Path
import json
import base64
import math
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "work/base-res/assets/aa/Android"
OUT = ROOT / "cocos-first/assets/resources/mm/big-store1"
OUT.mkdir(parents=True, exist_ok=True)
ENV = UnityPy.load(str(SOURCE))
NAMES = {
    "tomato": ("veg_Tomato", 1),
    "wheat": ("veg_Wheat", 0),
    "egg": ("egg", 10),
    "milk": ("milk", 12),
    "sauce": ("tomatoSauce", 3),
    "flour": ("flourBag", 2),
    "bread": ("bread", 6),
    "pizza": ("pizzaSlice", 7),
    "coffee": ("coffeeBean", 9),
    "carrot": ("veg_Carrot", 13),
    "coffeeBag": ("coffeeBag", 20),
    "coffeeCup": ("coffeeCup", 21),
    "butter": ("butterBlock", 75),
    "waterBottle": ("waterBottle", 77),
    "ketchup": ("ketchup", 78),
    "mozzarella": ("Mozzerella_Input", 135),
    "cola": ("cola", 59),
}


def resolve(ref, asset):
    """解析 Unity 本地或外部对象引用；空引用返回空值，缺失依赖则中止资源导出。"""
    if not ref["m_PathID"]:
        return None
    if ref["m_FileID"] == 0:
        return asset.objects[ref["m_PathID"]]
    cab = ENV.get_cab(asset.externals[ref["m_FileID"] - 1].path.rsplit("/", 1)[-1])
    if cab is None:
        raise RuntimeError("Missing asset dependency")
    return cab.objects[ref["m_PathID"]]


meshes = {}
mesh_renderers = {}
for obj in ENV.objects:
    if obj.type.name == "Mesh":
        data = obj.read()
        if data.m_Name in {n[0] for n in NAMES.values()}:
            meshes[data.m_Name] = obj
    elif obj.type.name == "GameObject":
        data = obj.read_typetree()
        components = [resolve(c["component"], obj.assets_file) for c in data["m_Component"]]
        mf = next((c for c in components if c and c.type.name == "MeshFilter"), None)
        mr = next((c for c in components if c and c.type.name == "MeshRenderer"), None)
        if mf and mr:
            mo = resolve(mf.read_typetree()["m_Mesh"], mf.assets_file)
            if mo:
                mesh_renderers[(mo.assets_file.name, mo.path_id)] = mr

textures, materials, products = {}, {}, {}
for product_id, (name, enum) in NAMES.items():
    obj = meshes[name]
    mesh = obj.read()
    handler = MeshHandler(mesh)
    handler.process()
    verts = [[v[0], v[1], -v[2]] for v in handler.m_Vertices]
    normals = [[v[0], v[1], -v[2]] for v in (handler.m_Normals or [])]
    uvs = [[uv[0], 1 - uv[1]] for uv in (handler.m_UV0 or [])]
    submeshes = [
        [i for tri in sub for i in (tri[0], tri[2], tri[1])] for sub in handler.get_triangles()
    ]
    renderer = mesh_renderers[(obj.assets_file.name, obj.path_id)]
    mat_ids = []
    for ref in renderer.read_typetree()["m_Materials"]:
        mat_obj = resolve(ref, renderer.assets_file)
        key = str(mat_obj.path_id)
        mat_ids.append(key)
        if key in materials:
            continue
        mat = mat_obj.read_typetree()
        props = mat["m_SavedProperties"]
        colors = dict(props["m_Colors"])
        tex_envs = dict(props["m_TexEnvs"])
        base = tex_envs.get("_BaseMap") or tex_envs.get("_MainTex")
        tex_obj = resolve(base["m_Texture"], mat_obj.assets_file) if base else None
        texture_key = None
        if tex_obj:
            tex = tex_obj.read()
            texture_key = str(tex_obj.path_id)
            if texture_key not in textures:
                filename = "product-palette-" + texture_key + ".png"
                tex.image.save(OUT / filename)
                textures[texture_key] = {
                    "name": tex.m_Name,
                    "file": filename,
                    "width": tex.m_Width,
                    "height": tex.m_Height,
                }
        color = colors.get("_BaseColor", colors.get("_Color", dict(r=1, g=1, b=1, a=1)))
        materials[key] = {
            "name": mat["m_Name"],
            "baseColor": [color[k] for k in "rgba"],
            "texture": texture_key,
            "uvScale": list(base["m_Scale"].values()) if base else [1, 1],
            "uvOffset": list(base["m_Offset"].values()) if base else [0, 0],
        }
    assert all(math.isfinite(x) for v in verts + normals + uvs for x in v)
    assert all(0 <= i < len(verts) for sub in submeshes for i in sub)
    products[product_id] = {
        "source_name": name,
        "source_mesh_id": str(obj.path_id),
        "objectType": enum,
        "positions": [x for v in verts for x in v],
        "normals": [x for v in normals for x in v],
        "uvs": [x for uv in uvs for x in uv],
        "indices": [i for sub in submeshes for i in sub],
        "submeshes": [
            {"indices": sub, "material": mat_ids[min(j, len(mat_ids) - 1)]}
            for j, sub in enumerate(submeshes)
        ],
        "material": mat_ids[0],
        "bounds": [
            [min(v[k] for v in verts) for k in range(3)],
            [max(v[k] for v in verts) for k in range(3)],
        ],
        "vertices": len(verts),
        "triangles": sum(len(s) // 3 for s in submeshes),
    }

payload = {
    "source": str(SOURCE),
    "scene": "Big_Store_1",
    "schema": "original-product-materials-v1",
    "version": "My Mini Mart 1.89.5",
    "coordinate_basis": (
        "glTF Y-up: (x,y,z)=(Unity x,Unity y,-Unity z); triangle winding "
        "reflected; uv=(Unity u,1-Unity v)"
    ),
    "note": (
        "Original product local geometry, no scaling or recentering. Pale"
        "tte PNG is decoded from original Addressables. Shader approximat"
        "ion requires texture/base color; Unity toon outline is not expor"
        "ted."
    ),
    "textures": textures,
    "materials": materials,
    "products": products,
}
(OUT / "products.json").write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
print(
    json.dumps(
        {
            "products": {
                k: {"vertices": v["vertices"], "triangles": v["triangles"], "bounds": v["bounds"]}
                for k, v in products.items()
            },
            "textures": textures,
        },
        ensure_ascii=False,
    )
)

# 只处理本关真实使用的商品，保留精确 Sprite 名称与裁剪后的原图。
ICON_NAMES = {
    "tomatoIcon": "tomato",
    "wheatIcon": "wheat",
    "eggIcon": "egg",
    "milkIcon": "milk",
    "tomatoSauceIcon": "sauce",
    "flourBagIcon": "flour",
    "breadIcon": "bread",
    "pizzaSliceIcon": "pizza",
    "coffeeBeanIcon": "coffee",
    "carrotIcon": "carrot",
    "coffeeBagIcon": "coffeeBag",
    "coffeeCupIcon": "coffeeCup",
    "butterIcon": "butter",
    "waterIcon": "waterBottle",
    "ketchupIcon": "ketchup",
    "mozzerella_input": "mozzarella",
    "colaIcon": "cola",
}
icons = {}
icon_dir = OUT / "ui-icons"
icon_dir.mkdir(exist_ok=True)
D = Path(
    "/Users/yikangzhuo/Documents/ChatGPT/rok/outputs/拆包项目归档/MyMiniMart/工作资料/全部关卡Unity数据"
)
shared_env = UnityPy.Environment()
shared_env.path = str(D)
shared_env.load_file(str(D / "sharedassets1.assets.split0"))
for obj in list(ENV.objects) + list(shared_env.objects):
    if obj.type.name != "Sprite":
        continue
    sprite = obj.read()
    key = ICON_NAMES.get(sprite.m_Name)
    if key is None or key in icons:
        continue
    image = sprite.image
    image.save(icon_dir / (key + ".png"))
    icons[key] = {
        "file": key + ".png",
        "sourceName": sprite.m_Name,
        "sourceFile": obj.assets_file.name,
        "sourcePathId": str(obj.path_id),
        "width": image.width,
        "height": image.height,
    }
assert set(icons) == set(NAMES), set(NAMES) - set(icons)
(icon_dir / "manifest.json").write_text(json.dumps({"icons": icons}, ensure_ascii=False, indent=2))
print("商品图标", len(icons))

# HUD 沿用通用表情与岗位图标，仅用本关原商品图替换对应键。
ui_icons = json.loads((OUT.parent / "ui-icons.json").read_text())
if (OUT / "ui-icons.json").exists():
    ui_icons.update(json.loads((OUT / "ui-icons.json").read_text()))
for product_id in NAMES:
    ui_icons[product_id] = (
        "data:image/png;base64,"
        + base64.b64encode((icon_dir / (product_id + ".png")).read_bytes()).decode()
    )
(OUT / "ui-icons.json").write_text(json.dumps(ui_icons, ensure_ascii=False, separators=(",", ":")))
