"""在 Blender 中并列预览原顾客、帽子和推车，检查配件挂接及坐标转换。"""

import bpy, json, math
from pathlib import Path
from mathutils import Vector

P = Path("/Users/yikangzhuo/Source/MyMinimart/character-export")
a = json.load(open(P / "character-accessories.json"))
ch = json.load(open(P / "customer-play.json"))
cm = json.load(open(P / "materials.json"))
for ob in list(bpy.data.objects):
    bpy.data.objects.remove(ob, do_unlink=True)
mats = {}


def textured(k, filename):
    """加载原调色板贴图并建立预览材质，避免用替代颜色掩盖贴图错误。"""
    m = bpy.data.materials.new(k)
    m.use_nodes = True
    bs = m.node_tree.nodes.get("Principled BSDF")
    bs.inputs["Roughness"].default_value = 0.85
    tx = m.node_tree.nodes.new("ShaderNodeTexImage")
    tx.image = bpy.data.images.load(str(P / filename))
    tx.interpolation = "Closest"
    m.node_tree.links.new(tx.outputs["Color"], bs.inputs["Base Color"])
    mats[k] = m


for k, m in a["materials"].items():
    t = m.get("texture")
    if t:
        textured(k, a["textures"][t]["file"])
for k, m in cm.items():
    t = m["textures"].get("_MainTex") or m["textures"].get("_BaseMap")
    if t:
        textured("CHAR" + k, t["file"])


def mesh(name, v, uv, subs, keys, off=(0, 0, 0), flip=False):
    """按原子网格和 UV 重建预览对象；轴转换与绕序反转配套执行。"""
    vs = [(v[i] + off[0], v[i + 2] + off[2], v[i + 1] + off[1]) for i in range(0, len(v), 3)]
    fs = []
    mi = []
    for j, sub in enumerate(subs):
        fs += [tuple(sub[i : i + 3][::-1]) for i in range(0, len(sub), 3)]
        mi += [j] * (len(sub) // 3)
    me = bpy.data.meshes.new(name)
    me.from_pydata(vs, [], fs)
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    for k in keys:
        me.materials.append(mats[k])
    lay = me.uv_layers.new()
    for p, j in zip(me.polygons, mi):
        p.material_index = j
        p.use_smooth = True
        for li in p.loop_indices:
            i = me.loops[li].vertex_index
            lay.data[li].uv = (uv[i * 2], 1 - uv[i * 2 + 1] if flip else uv[i * 2 + 1])
    return ob


hats = [
    "hat_straw",
    "hat_beanie",
    "hat_fedora",
    "hat_ribbon",
    "hat_headphones",
    "hat_winter",
    "hat_cap",
]
cn = "Idle_Happy_Carry"
fi = 0
for ix, h in enumerate(hats):
    off = (ix * 7, 0, 0)
    for ri, t in enumerate(ch["topology"]):
        mesh(
            "customer" + str(ix),
            ch["clips"][cn]["frames"][fi][ri],
            t["uv"],
            t["submeshes"],
            ["CHAR" + k for k in t["materials"]],
            off,
        )
    hat = a["assets"][h]
    mesh(
        h,
        hat["clips"][cn]["frames"][fi],
        hat["uvs"],
        [s["indices"] for s in hat["submeshes"]],
        [s["material"] for s in hat["submeshes"]],
        off,
        True,
    )
    if ix % 2 == 0:
        t = a["assets"]["trolley"]
        mesh(
            "trolley" + str(ix),
            t["positions"],
            t["uvs"],
            [s["indices"] for s in t["submeshes"]],
            [s["material"] for s in t["submeshes"]],
            off,
            True,
        )
    bpy.ops.object.text_add(location=(ix * 7 - 2, -3, 0.02))
    bpy.context.object.data.body = h
    bpy.context.object.data.size = 0.4
for ix, k in enumerate(["cash", "packaging_basket", "event_basket"]):
    t = a["assets"][k]
    mesh(
        k,
        t["positions"],
        t["uvs"],
        [s["indices"] for s in t["submeshes"]],
        [s["material"] for s in t["submeshes"]],
        (10 + ix * 10, 0.5, -9),
        True,
    )
    bpy.ops.object.text_add(location=(8 + ix * 10, -12, 0.02))
    bpy.context.object.data.body = k
    bpy.context.object.data.size = 0.5
bpy.ops.mesh.primitive_plane_add(size=200, location=(20, 0, -0.03))
m = bpy.data.materials.new("floor")
m.diffuse_color = (0.46, 0.57, 0.48, 1)
bpy.context.object.data.materials.append(m)
bpy.ops.object.light_add(type="AREA", location=(20, -8, 25))
bpy.context.object.data.energy = 7500
bpy.context.object.data.size = 30
bpy.ops.object.camera_add(location=(20, 35, 31))
cam = bpy.context.object
cam.rotation_euler = (Vector((20, -2, 2)) - cam.location).to_track_quat("-Z", "Y").to_euler()
cam.data.type = "ORTHO"
cam.data.ortho_scale = 53
sc = bpy.context.scene
sc.camera = cam
sc.render.engine = "BLENDER_EEVEE_NEXT"
sc.world.color = (0.6, 0.6, 0.6)
sc.render.resolution_x = 1800
sc.render.resolution_y = 950
sc.render.resolution_percentage = 100
sc.render.filepath = str(P / "accessories-preview.png")
sc.view_settings.view_transform = "Standard"
bpy.ops.wm.save_as_mainfile(filepath=str(P / "accessories-preview.blend"))
bpy.ops.render.render(write_still=True)
