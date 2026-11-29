"""将核验过的原版首店场景导出为浏览器可读的静态 GLB 与来源清单。

使用 Blender --background --python <本文件> 运行，不保存源 .blend 文件。
导出前把几何展平至世界变换，并在 glTF 节点附加数据与场景清单中保留原始 Unity 路径和标识。
"""

from pathlib import Path
import argparse
import bpy
import hashlib
import json
import sys
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument(
    "--source",
    type=Path,
    default=Path(
        "/Users/yikangzhuo/Documents/ChatGPT/rok/outputs/minimart-all/常规01_Store/独立场景.blend"
    ),
)
parser.add_argument("--output", type=Path, default=ROOT / "scene-export")
parser.add_argument("--basename", default="level1")
arguments = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
SOURCE = arguments.source
OUT = arguments.output
GLB = OUT / (arguments.basename + ".glb")
OUT.mkdir(exist_ok=True)
bpy.ops.wm.open_mainfile(filepath=str(SOURCE))

rows, excluded = [], []
for ob in list(bpy.context.scene.objects):
    if ob.type != "MESH":
        continue
    path = ob.get("source_path", "")
    keep = bool(ob.get("layout_visible", False)) and not ob.hide_render
    reason = "source-hidden-or-presentation"
    if "CashierQueuingSlot" in path:
        keep = False
        reason = "navigation-queue-helper"
    if not keep:
        excluded.append({"name": ob.name, "source_path": path, "reason": reason})
        continue
    world = ob.matrix_world.copy()
    ob.parent = None
    ob.matrix_world = world
    ob.name = "src_" + str(ob["source_node_id"])
    ob.hide_set(False)
    ob.hide_viewport = False
    pts = [world @ Vector(v) for v in ob.bound_box]
    rows.append(
        {
            "name": ob.name,
            "source_node_id": int(ob["source_node_id"]),
            "source_path": path,
            "source_mesh": ob.get("source_mesh"),
            "vertices": len(ob.data.vertices),
            "triangles": sum(len(p.vertices) - 2 for p in ob.data.polygons),
            "blender_bounds": [
                [min(p[i] for p in pts) for i in range(3)],
                [max(p[i] for p in pts) for i in range(3)],
            ],
            "materials": [m.name if m else None for m in ob.data.materials],
            "static_batch_first_submesh": ob.get("static_batch_first_submesh", 0),
            "static_batch_submesh_count": ob.get("static_batch_submesh_count", 0),
        }
    )

chosen = {r["name"] for r in rows}
for ob in list(bpy.context.scene.objects):
    if ob.name not in chosen:
        bpy.data.objects.remove(ob, do_unlink=True)
for ob in bpy.context.scene.objects:
    ob.select_set(True)

bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(
    filepath=str(GLB),
    export_format="GLB",
    use_selection=True,
    export_yup=True,
    export_extras=True,
    export_cameras=False,
    export_lights=False,
    export_animations=False,
    export_apply=True,
    export_image_format="AUTO",
    export_materials="EXPORT",
)

images = [
    {"name": im.name, "width": im.size[0], "height": im.size[1], "packed": bool(im.packed_file)}
    for im in bpy.data.images
    if im.users and im.source == "FILE"
]
receipt = {
    "source_blend": str(SOURCE),
    "source_blend_sha256": hashlib.sha256(SOURCE.read_bytes()).hexdigest(),
    "glb": str(GLB),
    "glb_sha256": hashlib.sha256(GLB.read_bytes()).hexdigest(),
    "glb_bytes": GLB.stat().st_size,
    "coordinate_basis": "glTF Y-up: (x,y,z) = (Unity X,Unity Y,-Unity Z)",
    "source_pipeline": bpy.context.scene.get("export_pipeline_version"),
    "scope": (
        "full expansion geometry, runtime unlock controls visibility; exc"
        "ludes source-hidden alternatives, backdrop, workers, queue helpe"
        "rs"
    ),
    "mesh_nodes": len(rows),
    "vertices": sum(r["vertices"] for r in rows),
    "triangles": sum(r["triangles"] for r in rows),
    "images": images,
    "materials_note": (
        "Packaged palette/base texture and BaseColor exported through Pri"
        "ncipled glTF PBR. Original Unity custom shader, lighting and run"
        "time animation are not transferred."
    ),
    "nodes": rows,
    "excluded": excluded,
}
(OUT / "manifest.json").write_text(json.dumps(receipt, ensure_ascii=False, indent=2))
print(
    "SCENE_EXPORT",
    json.dumps(
        {k: receipt[k] for k in ["glb_bytes", "mesh_nodes", "vertices", "triangles", "images"]},
        ensure_ascii=False,
    ),
    flush=True,
)
