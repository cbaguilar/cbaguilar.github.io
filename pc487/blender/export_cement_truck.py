"""Game-ready GLB export for the procedural CEMEX mixer truck.

Invoked from cement_truck.py with --export-glb. Expects the full Blender scene to exist.
Produces pc487/assets/models/cement_truck.glb (+ .meta.json).

Game optimization:
- deletes ground / wall / trees / lights / camera
- clamps all bevel modifiers to 1 segment before applying
- joins static body parts by material (~one mesh per material)
- joins wheels into single meshes with origins at wheel centres
- joins drum + livery + hoops into one mesh under a DrumPivot empty aligned to the drum axis
- exports GLB (Y-up) plus a tiny JSON metadata sidecar with wheel/drum pivots in vehicle-local coordinates
"""
import json
import math
import os

import bpy
from mathutils import Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_DIR = os.path.join(REPO_DIR, "pc487", "assets", "models")
os.makedirs(OUT_DIR, exist_ok=True)
GLB_PATH = os.path.join(OUT_DIR, "cement_truck.glb")
META_PATH = os.path.join(OUT_DIR, "cement_truck.meta.json")

ENV_PREFIXES = ("GroundAsphalt", "RearConcreteWall", "RearWallCap", "RearGrassStrip", "TreeTrunk", "TreeFoliage",
                "KeySun", "CoolFill", "WarmRim", "Camera")
DRIVER_EYE = Vector((1.58, 0.55, 2.36))
STEER_CENTER = Vector((2.02, 0.55, 2.08))
STEER_COLUMN_END = Vector((2.30, 0.55, 1.99))
STEER_AXIS = (STEER_COLUMN_END - STEER_CENTER).normalized()
WHEEL_MAP = {
    "FrontWheelL_Root": ("Wheel_FL", True, False),
    "FrontWheelR_Root": ("Wheel_FR", True, False),
    "RearWheelL0_Root": ("Wheel_RL1", False, True),
    "RearWheelR0_Root": ("Wheel_RR1", False, True),
    "RearWheelL1_Root": ("Wheel_RL2", False, True),
    "RearWheelR1_Root": ("Wheel_RR2", False, True),
}


def deselect_all():
    for obj in bpy.context.scene.objects:
        if obj is not None:
            try:
                obj.select_set(False)
            except Exception:
                pass


def activate(obj, selected=None):
    deselect_all()
    if selected:
        for o in selected:
            o.select_set(True)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def delete_object(obj):
    data = obj.data
    bpy.data.objects.remove(obj, do_unlink=True)
    if data and data.users == 0:
        try:
            if isinstance(data, bpy.types.Mesh):
                bpy.data.meshes.remove(data)
            elif isinstance(data, bpy.types.Curve):
                bpy.data.curves.remove(data)
        except Exception:
            pass


def is_env(name):
    return name.startswith(ENV_PREFIXES)


def collect_truck_objects():
    objs = list(bpy.context.scene.objects)
    for obj in objs:
        if is_env(obj.name) or obj.type in {"LIGHT", "CAMERA"}:
            delete_object(obj)
    return list(bpy.context.scene.objects)


def apply_modifiers_and_convert():
    for obj in list(bpy.context.scene.objects):
        if obj.type == "MESH":
            for mod in obj.modifiers:
                if mod.type == "BEVEL":
                    mod.segments = 1
            activate(obj)
            try:
                bpy.ops.object.convert(target="MESH")
            except Exception as exc:
                print("convert mesh failed", obj.name, exc)
        elif obj.type == "FONT":
            try:
                obj.data.resolution_u = 2
            except Exception:
                pass
            activate(obj)
            try:
                bpy.ops.object.convert(target="MESH")
            except Exception as exc:
                print("convert font failed", obj.name, exc)


def join_group(objs, name):
    objs = [o for o in objs if o and o.name in bpy.data.objects]
    if not objs:
        return None
    if len(objs) == 1:
        obj = objs[0]
        obj.name = name
        obj.data.name = name
        return obj
    activate(objs[0], objs)
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    obj.data.name = name
    return obj


def is_steering_wheel_object(name):
    return name.startswith("SteeringWheel")


def is_drum_object(name):
    return name.startswith(("MixerDrum", "DrumHoop", "DrumOpening", "DrumRearRim", "DrumLogo"))


def origin_to(obj, location):
    bpy.context.scene.cursor.location = location
    activate(obj)
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")


def main():
    collect_truck_objects()
    apply_modifiers_and_convert()

    # Remove any remaining non-mesh helper objects except wheel root empties (needed for grouping)
    # 1. Wheels: join children per wheel root, origin at wheel centre
    wheel_meta = {}
    wheel_nodes = {}
    for root_name, (node_name, steers, is_rear) in WHEEL_MAP.items():
        root = bpy.data.objects.get(root_name)
        if not root:
            print("missing wheel root", root_name)
            continue
        center = root.matrix_world.translation.copy()
        children = [c for c in bpy.context.scene.objects if c.parent == root and c.type == "MESH"]
        # straighten steering for rest pose export
        root.rotation_euler = (0, 0, 0)
        bpy.context.view_layer.update()
        wheel_obj = join_group(children, node_name)
        if wheel_obj:
            # clear parent preserving world
            activate(wheel_obj)
            bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
            origin_to(wheel_obj, center)
            activate(wheel_obj)
            bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
            wheel_nodes[node_name] = wheel_obj
            wheel_meta[node_name] = {
                "center": [round(center.x, 4), round(center.y, 4), round(center.z, 4)],
                "steers": steers,
                "isRear": is_rear,
            }
        delete_object(root)

    # 2. Drum group
    drum_objs = [o for o in bpy.context.scene.objects if o.type == "MESH" and is_drum_object(o.name)]
    drum_center = Vector((1.18 - 3.05, 0, 2.40 + 3.12)) / 2
    drum_axis = (Vector((-3.05, 0, 3.12)) - Vector((1.18, 0, 2.40))).normalized()
    drum_mesh = join_group(drum_objs, "DrumMesh")
    if drum_mesh:
        activate(drum_mesh)
        bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
        origin_to(drum_mesh, drum_center)
        activate(drum_mesh)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    # 2b. Steering wheel group: one mesh, origin at steering wheel centre, parented to a steerable pivot.
    steering_objs = [o for o in bpy.context.scene.objects if o.type == "MESH" and is_steering_wheel_object(o.name)]
    steering_mesh = join_group(steering_objs, "SteeringWheelMesh")
    if steering_mesh:
        activate(steering_mesh)
        bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
        origin_to(steering_mesh, STEER_CENTER)
        activate(steering_mesh)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    # 3. Static body: everything else grouped by material
    skip = set([o.name for o in wheel_nodes.values()])
    if drum_mesh:
        skip.add(drum_mesh.name)
    if steering_mesh:
        skip.add(steering_mesh.name)
    static_groups = {}
    for obj in list(bpy.context.scene.objects):
        if obj.type != "MESH" or obj.name in skip:
            continue
        # ignore leftover children of wheel roots if any
        mat = obj.data.materials[0] if obj.data.materials else None
        key = mat.name if mat else "NoMaterial"
        static_groups.setdefault(key, []).append(obj)
    body_objs = []
    for mat_name, objs in static_groups.items():
        clean_name = "Body_" + "".join(ch if ch.isalnum() else "_" for ch in mat_name)
        body = join_group(objs, clean_name)
        if body:
            activate(body)
            bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
            bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
            body_objs.append(body)

    # Delete leftover empties, but keep the interior mirror plane anchors for the game mirror.
    keep_empties = {"InteriorMirrorAnchor", "InteriorMirrorNormalPoint"}
    for obj in list(bpy.context.scene.objects):
        if obj.type == "EMPTY" and obj.name not in keep_empties:
            delete_object(obj)

    # 4. Drum pivot empty aligned so its local Y axis = drum axis
    x_axis = Vector((0, 1, 0))  # side
    y_axis = drum_axis.normalized()
    z_axis = x_axis.cross(y_axis).normalized()
    x_axis = y_axis.cross(z_axis).normalized()
    pivot = bpy.data.objects.new("DrumPivot", None)
    pivot.empty_display_size = 0.3
    bpy.context.scene.collection.objects.link(pivot)
    basis = Matrix((x_axis, y_axis, z_axis)).transposed().to_4x4()
    basis.translation = drum_center
    pivot.matrix_world = basis
    if drum_mesh:
        # parent the drum to the pivot preserving world transform
        drum_mesh.parent = pivot
        drum_mesh.matrix_parent_inverse = pivot.matrix_world.inverted()

    # 4b. Steering wheel pivot (local Y = steering column axis) and driver eye anchor.
    steer_pivot = bpy.data.objects.new("SteeringWheelPivot", None)
    steer_pivot.empty_display_size = 0.2
    bpy.context.scene.collection.objects.link(steer_pivot)
    sx = Vector((0, 1, 0))
    sy = STEER_AXIS.normalized()
    sz = sx.cross(sy).normalized()
    sx = sy.cross(sz).normalized()
    steer_basis = Matrix((sx, sy, sz)).transposed().to_4x4()
    steer_basis.translation = STEER_CENTER
    steer_pivot.matrix_world = steer_basis
    if steering_mesh:
        steering_mesh.parent = steer_pivot
        steering_mesh.matrix_parent_inverse = steer_pivot.matrix_world.inverted()

    eye_anchor = bpy.data.objects.new("DriverEyeAnchor", None)
    eye_anchor.empty_display_size = 0.15
    bpy.context.scene.collection.objects.link(eye_anchor)
    eye_anchor.location = DRIVER_EYE

    # Optional reducer for the whole export: decimate? Keep as is if tri count reasonable.
    tri_count = 0
    for obj in bpy.context.scene.objects:
        if obj.type == "MESH":
            obj.data.calc_loop_triangles()
            tri_count += len(obj.data.loop_triangles)
    print("EXPORT TRI COUNT:", tri_count, "objects:", len([o for o in bpy.context.scene.objects if o.type == "MESH"]))

    # select all remaining
    deselect_all()
    for obj in bpy.context.scene.objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = drum_mesh or body_objs[0]

    export_kwargs = dict(
        filepath=GLB_PATH,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_texcoords=False,
        export_normals=True,
        export_tangents=False,
        export_animations=False,
    )
    try:
        bpy.ops.export_scene.gltf(**export_kwargs)
    except TypeError as exc:
        print("gltf export fallback due to", exc)
        for k in ("export_tangents", "export_texcoords", "export_normals", "export_animations"):
            export_kwargs.pop(k, None)
        bpy.ops.export_scene.gltf(**export_kwargs)

    meta = {
        "source": "pc487/blender/cement_truck.py",
        "scale": 1.1,
        "groundOffsetY": -0.82,
        "wheels": wheel_meta,
        "drum": {
            "center": [round(drum_center.x, 4), round(drum_center.y, 4), round(drum_center.z, 4)],
            "axis": [round(drum_axis.x, 5), round(drum_axis.y, 5), round(drum_axis.z, 5)],
            "pivotUp": [round(y_axis.x, 5), round(y_axis.y, 5), round(y_axis.z, 5)],
        },
        "interior": {
            "driverEye": [round(DRIVER_EYE.x, 4), round(DRIVER_EYE.y, 4), round(DRIVER_EYE.z, 4)],
            "steeringWheel": {
                "center": [round(STEER_CENTER.x, 4), round(STEER_CENTER.y, 4), round(STEER_CENTER.z, 4)],
                "axis": [round(STEER_AXIS.x, 5), round(STEER_AXIS.y, 5), round(STEER_AXIS.z, 5)],
            },
        },
        "triangles": tri_count,
    }
    with open(META_PATH, "w", encoding="utf-8") as fh:
        json.dump(meta, fh, indent=2)
    print("EXPORTED", GLB_PATH)
    print("EXPORTED", META_PATH)
