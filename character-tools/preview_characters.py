"""用原角色搬运跑步帧生成并列预览，检查六类角色的模型、贴图和姿态。"""

import bpy, json, math
from pathlib import Path
from mathutils import Vector

P = Path("/Users/yikangzhuo/Source/MyMinimart/character-export")
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)
materials = json.load(open(P / "materials.json"))
mats = {}
for key, d in materials.items():
    m = bpy.data.materials.new(key)
    m.use_nodes = True
    bs = m.node_tree.nodes.get("Principled BSDF")
    bs.inputs["Roughness"].default_value = 0.8
    t = d["textures"].get("_MainTex") or d["textures"].get("_BaseMap")
    if t:
        tx = m.node_tree.nodes.new("ShaderNodeTexImage")
        tx.image = bpy.data.images.load(str(P / t["file"]))
        tx.interpolation = "Closest"
        m.node_tree.links.new(tx.outputs["Color"], bs.inputs["Base Color"])
    mats[key] = m
for ri, role in enumerate(["player", "customer", "worker1", "worker2", "worker3", "worker4"]):
    d = json.load(open(P / (role + "-baked.json")))
    cl = d["clips"]["Run_Carry"]
    frame = cl["frames"][3]
    for top, fr in zip(d["topology"], frame):
        # 将原 Y 向上的坐标转为 Blender 的 Z 向上坐标，并同步反转三角形绕序。
        a = fr["positions"]
        v = [(a[i] + ri * 4, a[i + 2], a[i + 1]) for i in range(0, len(a), 3)]
        faces = []
        mi = []
        for j, sub in enumerate(top["submeshes"]):
            faces += [tuple(sub[i : i + 3][::-1]) for i in range(0, len(sub), 3)]
            mi += [j] * (len(sub) // 3)
        mesh = bpy.data.meshes.new(role)
        mesh.from_pydata(v, [], faces)
        mesh.update()
        ob = bpy.data.objects.new(role, mesh)
        bpy.context.collection.objects.link(ob)
        for k in top["materials"]:
            ob.data.materials.append(mats[k])
        uv = mesh.uv_layers.new()
        a = top["uv"]
        for po, j in zip(mesh.polygons, mi):
            po.material_index = j
            po.use_smooth = True
            for li in po.loop_indices:
                vi = mesh.loops[li].vertex_index
                uv.data[li].uv = (a[2 * vi], a[2 * vi + 1])
    bpy.ops.object.text_add(location=(ri * 4, -1.4, 0.02), rotation=(0, 0, 0))
    t = bpy.context.object
    t.data.body = role
    t.data.size = 0.4
bpy.ops.mesh.primitive_plane_add(size=200, location=(10, 0, -0.03))
floor = bpy.context.object
m = bpy.data.materials.new("floor")
m.diffuse_color = (0.42, 0.56, 0.48, 1)
floor.data.materials.append(m)
bpy.ops.object.light_add(type="AREA", location=(6, -5, 15))
bpy.context.object.data.energy = 2500
bpy.context.object.data.shape = "DISK"
bpy.context.object.data.size = 15
bpy.ops.object.camera_add(location=(10, -26, 17))
cam = bpy.context.object
cam.rotation_euler = (Vector((10, 0, 2)) - cam.location).to_track_quat("-Z", "Y").to_euler()
cam.data.type = "ORTHO"
cam.data.ortho_scale = 28
sc = bpy.context.scene
sc.camera = cam
sc.render.engine = "BLENDER_EEVEE_NEXT"
sc.world.color = (0.6, 0.6, 0.6)
sc.render.resolution_x = 1500
sc.render.resolution_y = 650
sc.render.resolution_percentage = 100
sc.render.filepath = str(P / "characters-preview.png")
sc.view_settings.view_transform = "Standard"
bpy.ops.wm.save_as_mainfile(filepath=str(P / "characters-preview.blend"))
bpy.ops.render.render(write_still=True)
