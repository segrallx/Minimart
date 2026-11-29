"""用原 APK 烘焙几何和调色板渲染升级缩略图。

这里只生成资源预览，不重绘参考视频；原拓扑与 UV 始终作为模型依据。
缺失的彩色界面预览使用这些原始资源的本地正交视图补齐。
"""

from pathlib import Path
import json, math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
D = ROOT / "cocos-first/assets/resources/mm"
P = json.loads((D / "props.json").read_text())
OUT = ROOT / "character-export/ui-upgrades"
textures = {
    k: Image.open(D / v["textures"]["_BaseMap"]["file"]).convert("RGB")
    for k, v in P["materials"].items()
}
want = {
    "Machine_Blender": "blender",
    "Machine_WheatMill": "mill",
    "Animal_Chicken": "chicken",
    "Animal_Cow": "cow",
}
for item in P["items"]:
    if item["name"] not in want:
        continue
    action = {
        "Animal_Chicken": "chicken_TurnHead",
        "Animal_Cow": "Cow_LookLeftRight",
        "Machine_WheatMill": "WheatMill_Idle",
        "Machine_Blender": "Machine_Idle",
    }[item["name"]]
    first = item["clips"][action]["frames"][0]
    positions = [np.array(p).reshape(-1, 3) for p in first[:1]]
    whole = np.concatenate(positions)
    center = (whole.max(0) + whole.min(0)) / 2
    view = np.array([1, 0.6, 1.8])
    view /= np.linalg.norm(view)
    right = np.cross(np.array([0, 1, 0]), view)
    right /= np.linalg.norm(right)
    up = np.cross(view, right)
    camera = np.array([right, up, view]).T
    transformed = [(p - center) @ camera for p in positions]
    allproj = np.concatenate(transformed)
    lo = allproj[:, :2].min(0)
    hi = allproj[:, :2].max(0)
    scale = 210 / max(hi - lo)
    offset = np.array([128, 128]) - (lo + hi) / 2 * scale
    tris = []
    for r, world in enumerate(positions):
        t = item["topology"][r]
        uv = np.array(t["uv"]).reshape(-1, 2)
        proj = transformed[r]
        for si, indices in enumerate(t["submeshes"]):
            texture = textures[t["materials"][si]]
            for tri in np.array(indices).reshape(-1, 3):
                ps = world[tri]
                normal = np.cross(ps[1] - ps[0], ps[2] - ps[0])
                normal /= max(1e-8, np.linalg.norm(normal))
                brightness = 0.76 + 0.24 * max(0, np.dot(normal, np.array([-0.3, 0.8, 0.45])))
                sample = uv[tri].mean(0)
                px = round(sample[0] * (texture.width - 1))
                py = round((1 - sample[1]) * (texture.height - 1))
                color = (
                    np.array(
                        texture.getpixel(
                            (
                                max(0, min(texture.width - 1, px)),
                                max(0, min(texture.height - 1, py)),
                            )
                        )
                    )
                    * brightness
                )
                q = proj[tri]
                screen = q[:, :2] * scale + offset
                screen[:, 1] = 256 - screen[:, 1]
                tris.append(
                    (
                        q[:, 2].mean(),
                        [tuple(v) for v in screen],
                        tuple(int(min(255, c)) for c in color),
                    )
                )
    image = Image.new("RGBA", (768, 768))
    draw = ImageDraw.Draw(image)
    for z, xy, color in sorted(
        tris,
        key=(
            # 以三角形的平均相机深度排序，让远处表面先绘制。
            lambda t: t[0]
        ),
    ):
        draw.polygon([(x * 3, y * 3) for x, y in xy], fill=(*color, 255))
    image = image.resize((256, 256), Image.Resampling.LANCZOS)
    alpha = image.getchannel("A")
    edge = alpha.filter(ImageFilter.MaxFilter(5))
    back = Image.new("RGBA", image.size, (17, 22, 22, 255))
    back.putalpha(edge)
    back.alpha_composite(image)
    back.save(OUT / (want[item["name"]] + "-model-preview.png"))
    print(want[item["name"]], len(tris))
