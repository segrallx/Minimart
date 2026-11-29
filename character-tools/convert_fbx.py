"""将原角色 GLB 转为保留全部动作和贴图的 FBX，便于在其他工具中核验。"""

import bpy, json
from pathlib import Path

P = Path("/Users/yikangzhuo/Source/MyMinimart/character-export")
summary = []
for role in ["player", "customer", "worker1", "worker2", "worker3", "worker4"]:
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    bpy.ops.import_scene.gltf(filepath=str(P / (role + ".glb")))

    for obj in list(bpy.data.objects):
        if obj.type == "MESH" and obj.name.startswith("Icosphere"):
            bpy.data.objects.remove(obj, do_unlink=True)
    actions = [a.name for a in bpy.data.actions]
    arm = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    summary.append(
        {"role": role, "actions": actions, "armatures": len(arm), "meshCount": len(meshes)}
    )
    bpy.ops.export_scene.fbx(
        filepath=str(P / (role + ".fbx")),
        use_selection=False,
        object_types={"ARMATURE", "MESH"},
        add_leaf_bones=False,
        bake_anim=True,
        bake_anim_use_all_actions=True,
        bake_anim_simplify_factor=0.0,
        path_mode="COPY",
        embed_textures=True,
    )
    print(summary[-1], flush=True)
(P / "fbx-conversion-check.json").write_text(json.dumps(summary, indent=2))
