"""用原场景道具的烘焙帧生成预览，检查动物、作物和机器的拓扑及贴图。"""

import bpy, json, math
from pathlib import Path
from mathutils import Vector

P = Path("/Users/yikangzhuo/Source/MyMinimart/character-export")
d = json.load(open(P / "props-play.json"))
for obj in list(bpy.data.objects):
    bpy.data.objects.remove(obj, do_unlink=True)
mats = {}
for k, m in d["materials"].items():
    ma = bpy.data.materials.new(k)
    ma.use_nodes = True
    bs = ma.node_tree.nodes.get("Principled BSDF")
    bs.inputs["Roughness"].default_value = 0.8
    t = m["textures"].get("_MainTex") or m["textures"].get("_BaseMap")
    if t:
        tx = ma.node_tree.nodes.new("ShaderNodeTexImage")
        tx.image = bpy.data.images.load(str(P / t["file"]))
        tx.interpolation = "Closest"
        ma.node_tree.links.new(tx.outputs["Color"], bs.inputs["Base Color"])
    mats[k] = ma
order = [
    "Animal_Chicken",
    "Animal_Cow",
    "Plant_Tomato",
    "Plant_Wheat1",
    "Machine_Blender",
    "Machine_WheatMill",
    "Machine_Oven_Tabletop",
]
for ix, name in enumerate(order):
    it = next(i for i in d["items"] if i["name"] == name)
    cn = next((k for k in it["clips"] if k.endswith("_Work")), None) or next(iter(it["clips"]))
    c = it["clips"][cn]
    frame = c["frames"][len(c["frames"]) // 3]
    verts0 = frame[0]
    xs = verts0[::3]
    zs = verts0[2::3]
    cx = (min(xs) + max(xs)) / 2
    cz = (min(zs) + max(zs)) / 2
    cy = min(verts0[1::3])
    for ri, (t, fr) in enumerate(zip(it["topology"], frame)):
        if ri > 0 and name.startswith("Animal_Chicken"):
            continue
        verts = [
            (fr[j] - cx + ix * 7, fr[j + 2] - cz, fr[j + 1] - cy) for j in range(0, len(fr), 3)
        ]
        faces = []
        mi = []
        for ji, sub in enumerate(t["submeshes"]):
            faces += [tuple(sub[j : j + 3][::-1]) for j in range(0, len(sub), 3)]
            mi += [ji] * (len(sub) // 3)
        me = bpy.data.meshes.new(name)
        me.from_pydata(verts, [], faces)
        me.update()
        ob = bpy.data.objects.new(name, me)
        bpy.context.collection.objects.link(ob)
        for key in t["materials"]:
            me.materials.append(mats[key])
        uv = me.uv_layers.new()
        for po, ji in zip(me.polygons, mi):
            po.material_index = ji
            po.use_smooth = True
            for li in po.loop_indices:
                vi = me.loops[li].vertex_index
                uv.data[li].uv = (t["uv"][vi * 2], t["uv"][vi * 2 + 1])
    bpy.ops.object.text_add(location=(ix * 7 - 2, -3, 0.02))
    tx = bpy.context.object
    tx.data.body = name
    tx.data.size = 0.4
bpy.ops.mesh.primitive_plane_add(size=200, location=(20, 0, -0.03))
ma = bpy.data.materials.new("floor")
ma.diffuse_color = (0.4, 0.5, 0.46, 1)
bpy.context.object.data.materials.append(ma)
bpy.ops.object.light_add(type="AREA", location=(20, -10, 25))
bpy.context.object.data.energy = 7000
bpy.context.object.data.size = 30
bpy.ops.object.camera_add(location=(20, -35, 28))
cam = bpy.context.object
cam.rotation_euler = (Vector((20, 0, 2)) - cam.location).to_track_quat("-Z", "Y").to_euler()
cam.data.type = "ORTHO"
cam.data.ortho_scale = 51
sc = bpy.context.scene
sc.camera = cam
sc.render.engine = "BLENDER_EEVEE_NEXT"
sc.world.color = (0.6, 0.6, 0.6)
sc.render.resolution_x = 1800
sc.render.resolution_y = 650
sc.render.resolution_percentage = 100
sc.render.filepath = str(P / "props-preview.png")
sc.view_settings.view_transform = "Standard"
bpy.ops.wm.save_as_mainfile(filepath=str(P / "props-preview.blend"))
bpy.ops.render.render(write_still=True)
