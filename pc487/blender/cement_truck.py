"""Procedural CEMEX-style concrete mixer truck for Blender 5.3.

Run headless:
  ~/.local/bin/blender -b --python pc487/blender/cement_truck.py -- --shot preview

Outputs renders to pc487/blender/renders/.
"""
import math
import os
import random
import sys
import time

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
EXPORT_GLB_MODE = "--export-glb" in sys.argv
RENDER_DIR = os.path.join(SCRIPT_DIR, "renders")
os.makedirs(RENDER_DIR, exist_ok=True)


# ------------------------------------------------------------------ helpers

def srgb(r, g, b, a=1.0):
    def c(v):
        v = v / 255.0
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (c(r), c(g), c(b), a)


def make_mat(name, base, metallic=0.0, rough=0.5, coat=0.0, coat_rough=0.05,
             emission=None, emission_strength=0.0, alpha=1.0, transmission=0.0,
             noise_bump=None):
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = base
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = rough
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = coat_rough
    if "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = alpha
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = transmission
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if noise_bump:
        scale, strength, distance = noise_bump
        tex = nt.nodes.new("ShaderNodeTexNoise")
        tex.inputs["Scale"].default_value = scale
        tex.inputs["Detail"].default_value = 6.0
        tex.inputs["Roughness"].default_value = 0.65
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = strength
        bump.inputs["Distance"].default_value = distance
        nt.links.new(tex.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def set_smooth(obj, smooth=True):
    if obj.type == "MESH" and obj.data:
        for p in obj.data.polygons:
            p.use_smooth = smooth


def add_bevel(obj, width=0.02, segments=3):
    if width <= 0 or obj.type != "MESH":
        return
    mod = obj.modifiers.new("EdgeBevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(45)
    mod.harden_normals = True
    try:
        wn = obj.modifiers.new("WeightedNormals", "WEIGHTED_NORMAL")
        wn.keep_sharp = True
        wn.weight = 50
    except Exception:
        pass
    set_smooth(obj, True)


def link(obj, collection=None):
    (collection or COL).objects.link(obj)
    return obj


def make_mesh(name, verts, faces, mats, face_mat=None, smooth=True, bevel=0.0, bevel_segments=3):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link(obj)
    if not isinstance(mats, (list, tuple)):
        mats = [mats]
    for m in mats:
        mesh.materials.append(m)
    if face_mat is not None:
        for p, idx in zip(mesh.polygons, face_mat):
            p.material_index = idx
    set_smooth(obj, smooth)
    if bevel > 0:
        add_bevel(obj, bevel, bevel_segments)
    return obj


def make_box(name, center, dims, mat, bevel=0.02, rot=(0, 0, 0), segments=3, smooth=True):
    hx, hy, hz = dims[0] / 2, dims[1] / 2, dims[2] / 2
    verts = [
        (-hx, -hy, -hz), (hx, -hy, -hz), (hx, hy, -hz), (-hx, hy, -hz),
        (-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz),
    ]
    faces = [
        (4, 5, 6, 7), (0, 3, 2, 1), (1, 2, 6, 5),
        (0, 4, 7, 3), (3, 7, 6, 2), (0, 1, 5, 4),
    ]
    obj = make_mesh(name, verts, faces, mat, smooth=smooth, bevel=bevel, bevel_segments=segments)
    obj.location = center
    obj.rotation_euler = rot
    return obj


def make_cylinder(name, center, radius, depth, mat, axis="Z", segments=32, bevel=0.012, rot=None):
    verts = []
    faces = []
    z0, z1 = -depth / 2, depth / 2
    for k, z in enumerate((z0, z1)):
        for i in range(segments):
            a = 2 * math.pi * i / segments
            verts.append((math.cos(a) * radius, math.sin(a) * radius, z))
    for i in range(segments):
        j = (i + 1) % segments
        faces.append((i, j, segments + j, segments + i))
    faces.append(tuple(range(segments - 1, -1, -1)))
    faces.append(tuple(range(segments, segments * 2)))
    obj = make_mesh(name, verts, faces, mat, smooth=True, bevel=bevel, bevel_segments=2)
    if axis == "X":
        obj.rotation_euler = (0, math.pi / 2, 0)
    elif axis == "Y":
        obj.rotation_euler = (math.pi / 2, 0, 0)
    if rot:
        obj.rotation_euler = rot
    obj.location = center
    return obj


def make_tube(name, p1, p2, radius, mat, segments=14):
    p1, p2 = Vector(p1), Vector(p2)
    vec = p2 - p1
    length = vec.length
    obj = make_cylinder(name, (p1 + p2) / 2, radius, length, mat, axis="Z", segments=segments, bevel=0.0)
    obj.rotation_euler = vec.to_track_quat("Z", "Y").to_euler()
    return obj


def make_torus_ring(name, center, major, minor, mat, axis="Y", major_seg=36, minor_seg=10):
    # ring around axis using revolve helper below (for hose / tyre trims)
    verts, faces = [], []
    for i in range(major_seg):
        a = 2 * math.pi * i / major_seg
        for j in range(minor_seg):
            b = 2 * math.pi * j / minor_seg
            r = major + math.cos(b) * minor
            verts.append((math.cos(a) * r, math.sin(a) * r, math.sin(b) * minor))
    for i in range(major_seg):
        ni = (i + 1) % major_seg
        for j in range(minor_seg):
            nj = (j + 1) % minor_seg
            faces.append((i * minor_seg + j, ni * minor_seg + j, ni * minor_seg + nj, i * minor_seg + nj))
    obj = make_mesh(name, verts, faces, mat, smooth=True)
    if axis == "Y":
        obj.rotation_euler = (math.pi / 2, 0, 0)
    elif axis == "X":
        obj.rotation_euler = (0, math.pi / 2, 0)
    obj.location = center
    return obj


def make_ellipsoid(name, center, radii, mat, segments=16, rings=10):
    verts = []
    faces = []
    for i in range(rings + 1):
        phi = math.pi * i / rings
        for j in range(segments):
            th = 2 * math.pi * j / segments
            verts.append((
                math.sin(phi) * math.cos(th) * radii[0],
                math.sin(phi) * math.sin(th) * radii[1],
                math.cos(phi) * radii[2],
            ))
    for i in range(rings):
        for j in range(segments):
            jn = (j + 1) % segments
            a = i * segments + j
            b = i * segments + jn
            c = (i + 1) * segments + jn
            d = (i + 1) * segments + j
            faces.append((a, b, c, d))
    obj = make_mesh(name, verts, faces, mat, smooth=True)
    obj.location = center
    return obj


def add_text(name, body, loc, side, size, mat, extrude=0.002, line_spacing=1.0):
    curve = bpy.data.curves.new(name, "FONT")
    curve.body = body
    curve.size = size
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    curve.extrude = extrude
    curve.space_line = line_spacing
    curve.resolution_u = 6
    obj = bpy.data.objects.new(name, curve)
    link(obj)
    curve.materials.append(mat)
    obj.location = loc
    if side == "L":
        obj.rotation_euler = (math.pi / 2, 0, math.pi)
    elif side == "R":
        obj.rotation_euler = (math.pi / 2, 0, 0)
    elif side == "FRONT":
        obj.rotation_euler = (math.pi / 2, 0, math.pi / 2)
    return obj


def add_cemex_logo(prefix, x, z, side, scale=1.0, y_pos=None):
    y_side = side * 1.196 if y_pos is None else y_pos
    text = add_text(f"{prefix}_Text", "CEMEX", (x, y_side, z), "L" if side > 0 else "R",
                    0.15 * scale, M["navy_text"], extrude=0.003)
    # two red slashes to the left of the word on screen
    mark_x = x + side * 0.42 * scale
    for i, dx in enumerate((0.0, 0.085 * scale)):
        slash = make_box(
            f"{prefix}_Slash{i}",
            (mark_x + side * dx, y_side + side * 0.001, z),
            (0.048 * scale, 0.006, 0.2 * scale),
            M["red"],
            bevel=0.0,
            rot=(0, math.radians(24), 0),
            smooth=False,
        )
    return text


def add_curved_drum_logo(prefix, F, axis, side, up, radius_at, s_center, scale=1.0):
    """CEMEX wordmark + slashes wrapped flush onto the curved drum surface."""
    curve = bpy.data.curves.new(prefix + "_Curve", "FONT")
    curve.body = "CEMEX"
    curve.size = 0.15 * scale
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    curve.extrude = 0.0
    curve.resolution_u = 6
    tmp = bpy.data.objects.new(prefix + "_Tmp", curve)
    link(tmp)
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    tmesh = bpy.data.meshes.new_from_object(tmp.evaluated_get(deps))
    text_verts = [v.co.copy() for v in tmesh.vertices]
    text_faces = [tuple(p.vertices) for p in tmesh.polygons]
    bpy.data.objects.remove(tmp, do_unlink=True)
    bpy.data.curves.remove(curve)
    bpy.data.meshes.remove(tmesh)

    def map_uv(u, v):
        # Blender renders read the wordmark correctly with +u; glTF/Babylon handedness needs the mirrored wrap.
        s = s_center + (-u if EXPORT_GLB_MODE else u)
        r = radius_at(s) + 0.008
        ang = v / r
        return F + axis * s + (side * math.cos(ang) + up * math.sin(ang)) * r

    verts = [map_uv(v.x, v.y) for v in text_verts]
    faces = list(text_faces)
    face_mats = [0] * len(faces)

    # two red slashes to the left of the word
    slash_specs = [(-0.47 * scale, 0.0), (-0.385 * scale, 0.0)]
    half_w, half_h = 0.024 * scale, 0.10 * scale
    ang = 0.38
    ca, sa = math.cos(ang), math.sin(ang)
    for uc, vc in slash_specs:
        corners = [(-half_w, -half_h), (half_w, -half_h), (half_w, half_h), (-half_w, half_h)]
        base = len(verts)
        for dx, dy in corners:
            u = uc + dx * ca - dy * sa
            v = vc + dx * sa + dy * ca
            verts.append(map_uv(u, v))
        faces.append((base, base + 1, base + 2, base + 3))
        face_mats.append(1)

    obj = make_mesh(prefix, verts, faces, [M["navy_text"], M["red"]], face_mat=face_mats, smooth=False)
    return obj


# ------------------------------------------------------------------ scene reset + materials

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
COL = scene.collection

M = {
    "white": make_mat("CemexWhitePaint", srgb(225, 230, 234), metallic=0.05, rough=0.23, coat=0.85, coat_rough=0.035),
    "red": make_mat("CemexRedPaint", srgb(190, 14, 24), metallic=0.04, rough=0.25, coat=0.75, coat_rough=0.045),
    "blue": make_mat("CemexNavyPaint", srgb(6, 22, 62), metallic=0.05, rough=0.25, coat=0.75, coat_rough=0.045),
    "offwhite": make_mat("OffWhiteCompartment", srgb(220, 223, 226), metallic=0.05, rough=0.32, coat=0.5),
    "chrome": make_mat("Chrome", srgb(205, 210, 216), metallic=1.0, rough=0.1),
    "mirror": make_mat("TruckMirrorGlass", srgb(198, 210, 220), metallic=1.0, rough=0.025),
    "interior_mirror": make_mat("InteriorMirrorGlass", srgb(198, 210, 220), metallic=1.0, rough=0.02),
    "steel": make_mat("BrushedSteel", srgb(140, 146, 152), metallic=0.9, rough=0.32),
    "dark": make_mat("BlackFrameMetal", srgb(24, 26, 29), metallic=0.65, rough=0.42),
    "plastic": make_mat("BlackPlastic", srgb(17, 18, 20), metallic=0.0, rough=0.48),
    "rubber": make_mat("TireRubber", srgb(14, 14, 15), metallic=0.0, rough=0.86, noise_bump=(95, 0.25, 0.015)),
    "rim": make_mat("WheelChrome", srgb(198, 202, 208), metallic=1.0, rough=0.16),
    "glass": make_mat("TintedGlass", srgb(16, 25, 34), metallic=0.1, rough=0.05, coat=1.0, coat_rough=0.02, alpha=0.22),
    "cab_interior": make_mat("CabInterior", srgb(162, 146, 128), metallic=0.0, rough=0.84),
    "cab_dark": make_mat("CabInteriorDark", srgb(58, 55, 51), metallic=0.0, rough=0.78),
    "seat": make_mat("SeatVinyl", srgb(142, 84, 46), metallic=0.0, rough=0.48, coat=0.18, coat_rough=0.35),
    "seat_insert": make_mat("SeatFabric", srgb(182, 160, 136), metallic=0.0, rough=0.9),
    "gauge_face": make_mat("GaugeFace", srgb(14, 16, 18), metallic=0.15, rough=0.32),
    "gauge_glow": make_mat("GaugeGlow", srgb(255, 178, 88), metallic=0.0, rough=0.35, emission=srgb(255, 150, 55), emission_strength=2.0),
    "navy_text": make_mat("CemexNavyInk", srgb(8, 24, 66), metallic=0.0, rough=0.45),
    "grey_ink": make_mat("GreyInk", srgb(58, 63, 68), metallic=0.0, rough=0.5),
    "amber": make_mat("AmberLens", srgb(242, 132, 10), metallic=0.0, rough=0.18, emission=srgb(255, 120, 8), emission_strength=1.8),
    "redlens": make_mat("RedLens", srgb(210, 18, 16), metallic=0.0, rough=0.18, emission=srgb(255, 18, 10), emission_strength=1.5),
    "headlight": make_mat("HeadlightLens", srgb(250, 246, 228), metallic=0.0, rough=0.08, emission=srgb(255, 244, 214), emission_strength=2.2),
    "reverselens": make_mat("ReverseLens", srgb(232, 231, 222), metallic=0.0, rough=0.2, emission=srgb(230, 226, 208), emission_strength=0.35),
    "black_decal": make_mat("BlackRubberTrim", srgb(22, 23, 25), metallic=0.0, rough=0.6),
}


def make_asphalt():
    mat = bpy.data.materials.new("AsphaltWorn")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = 0.68
    coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (1.0, 1.0, 1.0)
    nt.links.new(coord.outputs["Object"], mapping.inputs["Vector"])
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 0.85
    noise.inputs["Detail"].default_value = 9.0
    noise.inputs["Roughness"].default_value = 0.68
    nt.links.new(mapping.outputs["Vector"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.36
    ramp.color_ramp.elements[0].color = srgb(20, 21, 22)
    ramp.color_ramp.elements[1].position = 0.72
    ramp.color_ramp.elements[1].color = srgb(52, 53, 52)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    grain = nt.nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 55.0
    grain.inputs["Detail"].default_value = 8.0
    grain.inputs["Roughness"].default_value = 0.75
    nt.links.new(mapping.outputs["Vector"], grain.inputs["Vector"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.28
    bump.inputs["Distance"].default_value = 0.025
    nt.links.new(grain.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


M["asphalt"] = make_asphalt()
M["concrete"] = make_mat("ConcreteWall", srgb(148, 144, 134), rough=0.84, noise_bump=(25, 0.18, 0.02))
M["tree_green"] = make_mat("TreeGreen", srgb(30, 56, 26), rough=0.9)
M["tree_green2"] = make_mat("TreeGreenOlive", srgb(48, 72, 34), rough=0.92)
M["trunk"] = make_mat("TreeTrunk", srgb(58, 43, 31), rough=0.92, noise_bump=(30, 0.3, 0.02))


# ------------------------------------------------------------------ ground + background

make_box("GroundAsphalt", (0, 0, -0.12), (120, 120, 0.2), M["asphalt"], bevel=0.0, smooth=False)

# concrete curb / low wall + soft green belt behind the truck
make_box("RearConcreteWall", (-2, -15.5, 0.9), (50, 0.45, 1.8), M["concrete"], bevel=0.04)
make_box("RearWallCap", (-2, -15.5, 1.82), (50.2, 0.55, 0.08), M["offwhite"], bevel=0.02)
make_box("RearGrassStrip", (-2, -19.0, 0.02), (52, 5.5, 0.08), M["tree_green2"], bevel=0.0, smooth=False)


def make_tree(x, y, h, kind="broadleaf", seed=0):
    rnd = random.Random(seed)
    make_cylinder(f"TreeTrunk_{seed}", (x, y, h * 0.3), 0.16, h * 0.62, M["trunk"], segments=12, bevel=0.0)
    blobs = 15
    for i in range(blobs):
        ang = rnd.random() * math.pi * 2
        rad = (rnd.random() ** 0.7) * h * 0.17
        z = h * (0.55 + rnd.random() * 0.4)
        r = h * (0.11 + rnd.random() * 0.065)
        mat = M["tree_green"] if i % 2 == 0 else M["tree_green2"]
        make_ico(f"TreeFoliage_{seed}_{i}",
                 (x + math.cos(ang) * rad, y + math.sin(ang) * rad * 0.7, z),
                 (r * 1.15, r * 1.05, r * 0.95), mat, subdiv=2)


def make_ico(name, center, scale, mat, subdiv=2):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=1.0)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link(obj)
    mesh.materials.append(mat)
    obj.location = center
    obj.scale = scale
    set_smooth(obj, True)
    return obj


# trees behind the truck (between truck and wall, plus taller behind wall)
for i, (x, y, h) in enumerate([
    (-22, -19.0, 8.6), (-16.5, -18.0, 9.4), (-11.0, -19.5, 8.2), (-5.5, -18.4, 9.8),
    (0.0, -19.2, 8.8), (5.4, -18.2, 9.6), (11.0, -19.6, 8.4), (16.5, -18.8, 9.4),
    (22.0, -19.4, 8.8), (-13.0, -23.0, 11.0), (2.8, -23.4, 10.6), (17.5, -23.6, 10.8),
]):
    make_tree(x, y, h, seed=i)


# ------------------------------------------------------------------ truck geometry

# Chassis frame rails / cross members / axles
make_box("ChassisRailL", (0.05, 0.45, 0.75), (8.9, 0.13, 0.25), M["dark"], bevel=0.015)
make_box("ChassisRailR", (0.05, -0.45, 0.75), (8.9, 0.13, 0.25), M["dark"], bevel=0.015)
for x in (-4.05, -3.0, -1.9, -0.7, 0.7, 2.4):
    make_box("ChassisCross", (x, 0, 0.75), (0.1, 0.95, 0.17), M["dark"], bevel=0.012)
make_box("SubframeBeamL", (-1.7, 0.55, 0.95), (5.2, 0.14, 0.2), M["dark"], bevel=0.012)
make_box("SubframeBeamR", (-1.7, -0.55, 0.95), (5.2, 0.14, 0.2), M["dark"], bevel=0.012)

# Axles + differentials
make_tube("FrontAxle", (3.82, -0.98, 0.56), (3.82, 0.98, 0.56), 0.085, M["dark"])
make_tube("RearAxle1", (-1.72, -0.7, 0.56), (-1.72, 0.7, 0.56), 0.13, M["dark"])
make_tube("RearAxle2", (-2.92, -0.7, 0.56), (-2.92, 0.7, 0.56), 0.13, M["dark"])
make_box("RearDiff1", (-1.72, 0, 0.56), (0.42, 0.42, 0.44), M["dark"], bevel=0.09)
make_box("RearDiff2", (-2.92, 0, 0.56), (0.42, 0.42, 0.44), M["dark"], bevel=0.09)
make_tube("Driveshaft", (-1.72, 0, 0.56), (3.82, 0, 0.56), 0.048, M["steel"], 12)

# Leaf springs
for x in (-1.72, -2.92):
    for side in (-1, 1):
        make_box("LeafSpringPack", (x, side * 0.62, 0.72), (1.15, 0.07, 0.07), M["dark"], bevel=0.02)

# Rear deck / white mixer subframe platform
make_box("RearDeck", (-2.2, 0, 1.255), (4.1, 2.42, 0.11), M["white"], bevel=0.025)
make_box("RearDeckSkirtL", (-2.2, 1.245, 1.12), (4.1, 0.07, 0.28), M["white"], bevel=0.02)
make_box("RearDeckSkirtR", (-2.2, -1.245, 1.12), (4.1, 0.07, 0.28), M["white"], bevel=0.02)
# red / white reflective strip along the deck sides
for side in (-1, 1):
    y = side * 1.283
    for i in range(16):
        x = -4.1 + i * 0.245
        mat = M["red"] if i % 2 == 0 else M["offwhite"]
        make_box("DeckReflectiveStrip", (x, y, 1.20), (0.22, 0.012, 0.07), mat, bevel=0.0, smooth=False)

# Rear bumper / tail panel / lights / plate / mudflaps
make_box("RearBumperWhite", (-4.34, 0, 0.78), (0.24, 2.38, 0.28), M["white"], bevel=0.035)
make_box("RearBumperChrome", (-4.36, 0, 0.58), (0.2, 2.28, 0.12), M["chrome"], bevel=0.025)
make_box("RearTailPanel", (-4.27, 0, 1.0), (0.12, 1.8, 0.30), M["white"], bevel=0.02)
for side in (-1, 1):
    make_tube("RearTailLightAmber", (-4.36, side * 0.92, 1.03), (-4.40, side * 0.92, 1.03), 0.055, M["amber"], 16)
    make_tube("RearTailLightRed", (-4.36, side * 0.72, 1.03), (-4.40, side * 0.72, 1.03), 0.06, M["redlens"], 16)
    make_tube("RearTailLightRed2", (-4.36, side * 0.54, 1.03), (-4.40, side * 0.54, 1.03), 0.06, M["redlens"], 16)
    make_box("RearMudflap", (-3.63, side * 1.04, 0.43), (0.035, 0.66, 0.58), M["plastic"], bevel=0.006)
make_box("RearLicensePlate", (-4.34, 0, 0.99), (0.025, 0.46, 0.22), M["offwhite"], bevel=0.005)
add_text("RearPlateText", "CAL 487", (-4.357, 0, 0.99), "FRONT", 0.075, M["grey_ink"], extrude=0.001)
# rear tail light panel two red round lamps in the middle corners
for side in (-1, 1):
    make_tube("BackupLight", (-4.35, side * 0.24, 1.03), (-4.39, side * 0.24, 1.03), 0.04, M["reverselens"], 12)

# White mixer pedestal / subframe supports
make_box("FrontPedestal", (1.06, 0, 1.55), (0.42, 1.42, 1.34), M["white"], bevel=0.06)
make_box("FrontDrumSaddle", (1.22, 0, 2.15), (0.55, 1.25, 0.40), M["white"], bevel=0.07)
make_box("FrontRoller", (1.12, 0, 2.34), (0.28, 1.62, 0.16), M["chrome"], bevel=0.04)
make_box("RearPedestal", (-3.35, 0, 1.88), (0.72, 1.25, 1.72), M["white"], bevel=0.075)
make_box("RearPedestalTop", (-3.28, 0, 2.74), (0.85, 1.1, 0.42), M["white"], bevel=0.08)
make_box("RearDriveGearbox", (-3.68, 0, 2.35), (0.32, 0.55, 0.50), M["steel"], bevel=0.07)
make_tube("RearRoller", (-3.26, -0.62, 2.26), (-3.26, 0.62, 2.26), 0.13, M["chrome"], 18)
# hydraulic hoses along the rear pedestal
for side in (-1, 1):
    make_tube("HydHoseA", (-3.4, side * 0.44, 2.5), (-3.0, side * 0.7, 1.55), 0.032, M["plastic"], 10)
    make_tube("HydHoseB", (-3.55, side * 0.36, 2.1), (-2.75, side * 0.58, 1.28), 0.026, M["plastic"], 10)

# Mirrors / cab and hood -------------------------------------------------
# Single smooth sloping hood shell (cowl high at cab, tapering down to the grille).
def build_hood():
    sections = [
        (2.54, 1.06, 1.09, 2.13),
        (3.15, 1.03, 1.09, 2.11),
        (3.85, 0.98, 1.10, 2.06),
        (4.38, 0.92, 1.12, 1.99),
        (4.70, 0.86, 1.13, 1.94),
    ]
    verts = []
    for x, hw, z_bot, z_top in sections:
        verts.extend([
            (x, -hw, z_bot), (x, hw, z_bot), (x, hw, z_top), (x, -hw, z_top),
        ])
    faces = []
    n = len(sections)
    for i in range(n - 1):
        a = i * 4
        b = (i + 1) * 4
        faces.extend([
            (a + 0, a + 1, b + 1, b + 0),  # bottom
            (a + 1, a + 2, b + 2, b + 1),  # right side
            (a + 2, a + 3, b + 3, b + 2),  # top
            (a + 3, a + 0, b + 0, b + 3),  # left side
        ])
    faces.append((0, 3, 2, 1))          # rear cap
    end = (n - 1) * 4
    faces.append((end, end + 1, end + 2, end + 3))  # front cap
    return make_mesh("Hood", verts, faces, M["white"], smooth=True, bevel=0.085, bevel_segments=4)


build_hood()
# hood side chrome strips / latches / hood numbers follow the tapered hood sides
for side in (-1, 1):
    make_box("HoodSideChrome", (3.55, side * 0.985, 1.66), (1.05, 0.022, 0.032), M["chrome"], bevel=0.01)
    for x, hw in ((2.98, 1.02), (4.16, 0.94)):
        make_box("HoodLatch", (x, side * (hw + 0.008), 1.35), (0.085, 0.032, 0.15), M["chrome"], bevel=0.018)
    add_text("HoodNumber", "6\n8\n4\n0\n5", (4.27, side * 0.935, 1.62), "L" if side > 0 else "R",
             0.095, M["navy_text"], extrude=0.002, line_spacing=0.88)

# cab shell - hollow panels so the modeled interior is visible through the glass
make_box("CabFloor", (1.93, 0, 1.115), (1.34, 2.36, 0.07), M["white"], bevel=0.03)
make_box("CabFrontLower", (2.53, 0, 1.60), (0.14, 2.36, 1.02), M["white"], bevel=0.04)
make_box("CabFrontHeader", (2.545, 0, 2.835), (0.11, 2.36, 0.10), M["white"], bevel=0.02)
for side in (-1, 1):
    make_box("CabSideLower", (1.93, side * 1.145, 1.60), (1.34, 0.07, 1.02), M["white"], bevel=0.04)
    make_box("CabSideRearPillar", (1.425, side * 1.145, 2.46), (0.33, 0.07, 0.72), M["white"], bevel=0.025)
    make_box("CabSideFrontPillar", (2.525, side * 1.145, 2.46), (0.15, 0.07, 0.72), M["white"], bevel=0.02)
    make_box("CabSideRoofRail", (1.93, side * 1.145, 2.825), (1.34, 0.07, 0.11), M["white"], bevel=0.025)
    make_box("CabFrontCorner", (2.545, side * 1.075, 2.46), (0.11, 0.21, 0.72), M["white"], bevel=0.02)
make_box("CabRoof", (1.92, 0, 2.90), (1.24, 2.22, 0.11), M["white"], bevel=0.07)
# cab back wall with a rear window opening above the seats
make_box("CabBackLower", (1.28, 0, 1.70), (0.08, 2.28, 1.18), M["white"], bevel=0.035)
make_box("CabBackHeader", (1.28, 0, 2.75), (0.08, 2.28, 0.14), M["white"], bevel=0.02)
for side in (-1, 1):
    make_box("CabBackSide", (1.28, side * 0.81, 2.49), (0.08, 0.66, 0.38), M["white"], bevel=0.025)
make_box("RearWindowGlass", (1.29, 0, 2.49), (0.03, 0.96, 0.38), M["glass"], bevel=0.015)
make_box("RearWindowTrimTop", (1.30, 0, 2.69), (0.05, 1.02, 0.035), M["black_decal"], bevel=0.008)
make_box("RearWindowTrimBottom", (1.30, 0, 2.29), (0.05, 1.02, 0.035), M["black_decal"], bevel=0.008)
for side in (-1, 1):
    make_box("RearWindowTrimSide", (1.30, side * 0.50, 2.49), (0.05, 0.035, 0.43), M["black_decal"], bevel=0.008)
# roof marker lights
for i in range(5):
    y = -0.72 + i * 0.36
    make_box("RoofMarker", (2.36, y, 2.975), (0.11, 0.09, 0.055), M["amber"], bevel=0.02)
# windshield / side windows
wind = make_box("WindshieldGlass", (2.594, 0, 2.45), (0.035, 1.94, 0.69), M["glass"], bevel=0.03, rot=(0, math.radians(-7), 0))
make_box("WindshieldTopTrim", (2.54, 0, 2.80), (0.05, 1.94, 0.045), M["black_decal"], bevel=0.01, rot=(0, math.radians(-7), 0))
make_box("WindshieldBottomTrim", (2.63, 0, 2.11), (0.05, 1.94, 0.045), M["black_decal"], bevel=0.01)
for side in (-1, 1):
    make_box("SideWindow", (2.02, side * 1.187, 2.43), (0.86, 0.022, 0.64), M["glass"], bevel=0.02)
    make_box("SideWindowTrimTop", (2.02, side * 1.196, 2.775), (0.94, 0.02, 0.045), M["black_decal"], bevel=0.01)
    make_box("SideWindowTrimBottom", (2.02, side * 1.196, 2.085), (0.94, 0.02, 0.045), M["black_decal"], bevel=0.01)
    make_box("SideWindowTrimRear", (1.58, side * 1.196, 2.43), (0.045, 0.02, 0.72), M["black_decal"], bevel=0.01)
    # door seam / handle
    make_box("DoorSeamRear", (1.44, side * 1.188, 1.55), (0.022, 0.018, 0.88), M["black_decal"], bevel=0.0)
    make_box("DoorSeamFront", (2.50, side * 1.188, 1.55), (0.018, 0.018, 0.95), M["black_decal"], bevel=0.0)
    make_box("DoorHandle", (1.64, side * 1.198, 1.93), (0.18, 0.035, 0.045), M["chrome"], bevel=0.015)
# wipers parked low along the bottom of the windshield so they stay out of the cockpit view
for side in (-1, 1):
    make_tube("WiperArm", (2.642, side * 0.86, 2.145), (2.65, side * 0.42, 2.175), 0.012, M["plastic"], 8)
    make_tube("WiperBlade", (2.65, side * 0.50, 2.175), (2.65, side * 0.08, 2.175), 0.016, M["plastic"], 8)
# sun visor
make_box("SunVisor", (2.67, 0, 2.86), (0.34, 2.15, 0.045), M["white"], bevel=0.02, rot=(0, math.radians(14), 0))
# air horns on roof
for side in (-1, 1):
    make_tube("AirHorn", (1.85, side * 0.38, 3.015), (1.42, side * 0.38, 3.015), 0.055, M["chrome"], 14)
    make_tube("AirHornBell", (1.85, side * 0.38, 3.015), (1.93, side * 0.38, 3.015), 0.08, M["chrome"], 14)

# CEMEX door livery + DOT
for side in (-1, 1):
    add_cemex_logo("DoorLogo", 1.97, 1.70, side, scale=1.0)
    add_text("DotNumber", "USDOT 328986", (1.97, side * 1.197, 1.44), "L" if side > 0 else "R",
             0.053, M["grey_ink"], extrude=0.0015)

# Mirrors
DRIVER_EYE = Vector((1.58, 0.55, 2.36))

def aim_mirror(center, reflected_direction):
    """Orient a mirror box (local +X = mirror normal) so the driver eye at DRIVER_EYE
    sees the requested reflected world direction."""
    incoming = (center - DRIVER_EYE).normalized()
    reflected = Vector(reflected_direction).normalized()
    normal = (incoming - reflected).normalized()
    rot = Vector((1, 0, 0)).rotation_difference(normal).to_euler()
    return normal, rot

for side in (-1, 1):
    glass_center = Vector((2.428, side * 1.62, 2.46))
    normal, mirror_rot = aim_mirror(glass_center, Vector((-1.0, side * 0.26, -0.035)))
    head_center = glass_center + normal * 0.036
    make_tube("MirrorArmTop", (2.46, side * 1.17, 2.68), (2.48, side * 1.56, 2.58), 0.022, M["chrome"], 10)
    make_tube("MirrorArmBottom", (2.46, side * 1.17, 2.22), (2.48, side * 1.56, 2.40), 0.022, M["chrome"], 10)
    make_box("MirrorHead", head_center, (0.075, 0.22, 0.48), M["plastic"], bevel=0.03, rot=mirror_rot)
    make_box("MirrorGlass", glass_center, (0.06, 0.20, 0.42), M["mirror"], bevel=0.03, rot=mirror_rot)
    make_tube("MirrorSmallStem", (2.5, side * 1.22, 2.16), (2.53, side * 1.43, 2.08), 0.018, M["chrome"], 8)
    make_tube("MirrorSmallHead", (2.54, side * 1.45, 2.07), (2.55, side * 1.45, 2.07), 0.085, M["chrome"], 16)

# ------------------------------------------------------------------ cab interior
STEER_CENTER = Vector((2.02, 0.55, 2.08))
STEER_COLUMN_END = Vector((2.30, 0.55, 1.99))
STEER_AXIS = (STEER_COLUMN_END - STEER_CENTER).normalized()
STEER_NORMAL = -STEER_AXIS

# floor, headliner and wall trim
make_box("InteriorFloorMat", (1.91, 0, 1.175), (1.20, 2.14, 0.035), M["cab_dark"], bevel=0.008)
make_box("InteriorHeadliner", (1.92, 0, 2.825), (1.14, 2.14, 0.03), M["cab_interior"], bevel=0.01)
make_box("InteriorDomeLight", (1.95, 0.0, 2.795), (0.16, 0.24, 0.028), M["offwhite"], bevel=0.012)
make_box("InteriorRearLowerPanel", (1.355, 0, 1.75), (0.035, 2.12, 1.08), M["cab_interior"], bevel=0.01)
make_box("InteriorRearHeaderPanel", (1.355, 0, 2.745), (0.035, 2.12, 0.12), M["cab_interior"], bevel=0.01)
for side in (-1, 1):
    make_box("InteriorRearSidePanel", (1.355, side * 0.78, 2.49), (0.035, 0.56, 0.38), M["cab_interior"], bevel=0.01)
make_box("InteriorRearWindowSill", (1.34, 0, 2.295), (0.05, 1.02, 0.035), M["cab_dark"], bevel=0.01)
make_box("InteriorRearWindowHead", (1.34, 0, 2.685), (0.05, 1.02, 0.035), M["cab_dark"], bevel=0.01)
for side in (-1, 1):
    make_box("InteriorRearWindowFrame", (1.34, side * 0.50, 2.49), (0.05, 0.035, 0.42), M["cab_dark"], bevel=0.01)
make_box("InteriorRearLower", (1.38, 0, 1.32), (0.05, 2.0, 0.24), M["cab_dark"], bevel=0.015)
make_box("InteriorFirewall", (2.435, 0, 1.66), (0.035, 2.10, 0.90), M["cab_dark"], bevel=0.01)
for side in (-1, 1):
    make_box("InteriorDoorCard", (1.93, side * 1.092, 1.63), (1.18, 0.035, 0.86), M["cab_interior"], bevel=0.02)
    make_box("InteriorDoorInsert", (1.93, side * 1.068, 1.62), (0.88, 0.018, 0.42), M["cab_dark"], bevel=0.015)
    make_box("InteriorArmrest", (1.78, side * 1.035, 1.585), (0.46, 0.13, 0.075), M["cab_dark"], bevel=0.025)
    make_box("InteriorDoorSill", (1.93, side * 1.092, 2.065), (1.18, 0.035, 0.06), M["cab_dark"], bevel=0.012)
    make_box("InteriorDoorHandle", (2.17, side * 1.062, 1.91), (0.16, 0.025, 0.035), M["chrome"], bevel=0.01)
    make_box("InteriorDoorPocket", (1.68, side * 1.066, 1.36), (0.58, 0.02, 0.13), M["cab_dark"], bevel=0.01)
    make_cylinder("InteriorWindowCrank", (1.80, side * 1.05, 1.70), 0.038, 0.028, M["black_decal"], axis="Y", segments=16, bevel=0.008)
    make_box("InteriorBeltLine", (1.93, side * 1.065, 2.04), (1.20, 0.025, 0.03), M["black_decal"], bevel=0.006)
# rear-view mirror + interior sun visors
interior_mirror_center = Vector((2.357, 0.40, 2.64))
int_mirror_normal, int_mirror_rot = aim_mirror(interior_mirror_center, Vector((-1.0, -0.32, -0.13)))
interior_mirror_head = interior_mirror_center + int_mirror_normal * 0.018
# slim rounded rear-view mirror housing with a slightly proud reflective glass pane
make_box("InteriorMirror", interior_mirror_head, (0.026, 0.31, 0.095), M["plastic"], bevel=0.017, rot=int_mirror_rot, segments=4)
make_box("InteriorMirrorGlass", interior_mirror_center, (0.006, 0.275, 0.072), M["interior_mirror"], bevel=0.003, rot=int_mirror_rot, segments=2)
_mirror_rot_matrix = int_mirror_rot.to_matrix()
_mirror_top = interior_mirror_head + _mirror_rot_matrix @ Vector((0, 0, 0.046))
_mirror_mount = Vector((2.44, 0.40, 2.795))
make_tube("InteriorMirrorStem", _mirror_top, _mirror_mount, 0.010, M["plastic"], 8)
make_ellipsoid("InteriorMirrorBall", _mirror_top, (0.015, 0.015, 0.015), M["plastic"], segments=14, rings=8)
make_box("InteriorMirrorMountPlate", (2.44, 0.40, 2.795), (0.08, 0.09, 0.018), M["plastic"], bevel=0.008, rot=int_mirror_rot)
# World-space plane anchors used by Babylon's planar MirrorTexture.
mirror_anchor = bpy.data.objects.new("InteriorMirrorAnchor", None)
link(mirror_anchor)
mirror_anchor.location = interior_mirror_center
mirror_normal_anchor = bpy.data.objects.new("InteriorMirrorNormalPoint", None)
link(mirror_normal_anchor)
mirror_normal_anchor.location = interior_mirror_center + int_mirror_normal * 0.5
for side in (-1, 1):
    make_box("InteriorSunVisor", (2.36, side * 0.53, 2.70), (0.20, 0.54, 0.04), M["cab_interior"], bevel=0.02, rot=(0, math.radians(-16), 0))
    make_box("InteriorVisorClip", (2.45, side * 0.53, 2.78), (0.04, 0.08, 0.035), M["cab_dark"], bevel=0.008)

# dashboard: main structure, padded top, knee panel and passenger glovebox
make_box("DashMain", (2.36, 0, 1.95), (0.24, 2.16, 0.36), M["cab_dark"], bevel=0.035)
make_box("DashTopPad", (2.38, 0, 2.165), (0.34, 2.16, 0.075), M["cab_dark"], bevel=0.035, segments=4)
make_box("DashLowerKnee", (2.41, 0, 1.69), (0.12, 2.16, 0.24), M["cab_dark"], bevel=0.025)
make_box("DashTrimAccent", (2.232, -0.58, 2.065), (0.022, 1.00, 0.055), M["cab_interior"], bevel=0.012)
make_box("GloveboxDoor", (2.232, -0.58, 1.92), (0.026, 0.60, 0.23), M["cab_interior"], bevel=0.015)
make_box("GloveboxLatch", (2.216, -0.58, 2.00), (0.024, 0.12, 0.024), M["chrome"], bevel=0.008)
for side, y in ((1, -0.93), (-1, -0.26)):
    make_box("DashVentTrimi", (2.222, y, 2.02), (0.025, 0.20, 0.12), M["chrome"], bevel=0.012)
    make_box("DashVentOutlet", (2.207, y, 2.02), (0.018, 0.16, 0.085), M["plastic"], bevel=0.008)
    for k in range(3):
        make_box("DashVentSlat", (2.198, y, 2.02 - 0.024 + k * 0.024), (0.008, 0.14, 0.008), M["cab_dark"], bevel=0.002)
make_box("DefrostVent", (2.48, 0, 2.205), (0.16, 1.72, 0.018), M["cab_dark"], bevel=0.006)

# instrument binnacle and gauges in front of the driver
make_box("ClusterPod", (2.215, 0.55, 2.135), (0.17, 0.60, 0.23), M["plastic"], bevel=0.045, segments=4)
make_box("ClusterFace", (2.121, 0.55, 2.135), (0.012, 0.54, 0.20), M["gauge_face"], bevel=0.008)
make_box("ClusterBrow", (2.20, 0.55, 2.262), (0.15, 0.64, 0.028), M["cab_dark"], bevel=0.012)

def add_gauge(name, y, z, radius, needle_deg=35, ticks=7):
    gx = 2.106
    make_cylinder(name + "Face", (gx, y, z), radius, 0.012, M["gauge_face"], axis="X", segments=24, bevel=0.002)
    make_torus_ring(name + "Bezel", (gx - 0.009, y, z), radius + 0.007, 0.008, M["chrome"], axis="X", major_seg=24, minor_seg=6)
    na = math.radians(needle_deg)
    make_tube(name + "Needle", (gx - 0.012, y, z), (gx - 0.012, y + math.sin(na) * radius * 0.70, z + math.cos(na) * radius * 0.70), 0.004, M["gauge_glow"], 6)
    for k in range(ticks):
        a = math.radians(-120 + k * 240 / (ticks - 1))
        make_tube(
            name + "Tick",
            (gx - 0.011, y + math.sin(a) * radius * 0.72, z + math.cos(a) * radius * 0.72),
            (gx - 0.011, y + math.sin(a) * radius * 0.90, z + math.cos(a) * radius * 0.90),
            0.0024, M["offwhite"], 5,
        )

add_gauge("TachGauge", 0.665, 2.135, 0.072, needle_deg=-28, ticks=8)
add_gauge("SpeedoGauge", 0.435, 2.135, 0.072, needle_deg=22, ticks=8)
add_gauge("AuxGauge", 0.55, 2.135, 0.030, needle_deg=10, ticks=5)

# center stack: radio, climate controls and switches
make_box("CenterStackPanel", (2.224, -0.03, 2.015), (0.026, 0.40, 0.29), M["plastic"], bevel=0.02)
make_box("CenterStackTrim", (2.234, -0.03, 2.155), (0.018, 0.42, 0.022), M["chrome"], bevel=0.006)
make_box("RadioScreen", (2.206, -0.03, 2.085), (0.01, 0.23, 0.055), M["gauge_glow"], bevel=0.005)
make_box("RadioBezel", (2.214, -0.03, 2.085), (0.014, 0.28, 0.085), M["gauge_face"], bevel=0.008)
for side, y in ((-1, -0.13), (1, 0.07)):
    make_cylinder("ClimateKnob", (2.204, y, 1.975), 0.034, 0.02, M["black_decal"], axis="X", segments=18, bevel=0.006)
    make_box("ClimateKnobMark", (2.19, y, 1.985), (0.006, 0.006, 0.022), M["gauge_glow"], bevel=0.001)
for k in range(3):
    make_box("DashSwitch", (2.206, -0.10 + k * 0.07, 1.90), (0.014, 0.045, 0.035), M["black_decal"], bevel=0.006)
    make_box("DashSwitchPilot", (2.196, -0.10 + k * 0.07, 1.915), (0.006, 0.014, 0.008), M["gauge_glow"], bevel=0.001)

# steering column and wheel (SteeringWheel* objects become one rotating node)
make_tube("SteerColumn", STEER_CENTER + STEER_AXIS * 0.03, STEER_COLUMN_END, 0.046, M["plastic"], 18)
make_box("SteerColumnShroud", (2.10, 0.55, 2.045), (0.20, 0.14, 0.13), M["cab_dark"], bevel=0.03)
make_tube("TurnSignalStalk", (2.12, 0.66, 2.04), (2.15, 0.80, 2.07), 0.012, M["plastic"], 8)
make_tube("WiperStalk", (2.12, 0.44, 2.02), (2.15, 0.30, 2.04), 0.012, M["plastic"], 8)
_z = Vector((0, 0, 1))
_steer_quat = _z.rotation_difference(STEER_NORMAL)
_steer_rot = _steer_quat.to_euler()
_wheel_side = Vector((0, 1, 0))
_wheel_up = STEER_NORMAL.cross(_wheel_side).normalized()

def steer_plane(u, v):
    return STEER_CENTER + _wheel_side * u + _wheel_up * v

wheel_rim = make_torus_ring("SteeringWheelRim", STEER_CENTER, 0.205, 0.027, M["plastic"], axis="Z", major_seg=40, minor_seg=12)
wheel_rim.rotation_euler = _steer_rot
make_cylinder("SteeringWheelHub", STEER_CENTER + STEER_NORMAL * 0.015, 0.072, 0.05, M["cab_dark"], axis="Z", segments=24, bevel=0.015, rot=_steer_rot)
make_cylinder("SteeringWheelHorn", STEER_CENTER + STEER_NORMAL * 0.048, 0.058, 0.020, M["plastic"], axis="Z", segments=24, bevel=0.012, rot=_steer_rot)
make_torus_ring("SteeringWheelBadge", STEER_CENTER + STEER_NORMAL * 0.060, 0.026, 0.005, M["chrome"], axis="Z", major_seg=20, minor_seg=6).rotation_euler = _steer_rot
for k, (u, v) in enumerate(((0.0, 0.19), (-0.17, -0.09), (0.17, -0.09))):
    p1 = steer_plane(u * 0.28, v * 0.28) + STEER_NORMAL * 0.008
    p2 = steer_plane(u, v) + STEER_NORMAL * 0.004
    make_tube("SteeringWheelSpoke%d" % k, p1, p2, 0.018, M["steel"], 10)

# pedals in the driver footwell
for name, y, w, h in (("BrakePedal", 0.44, 0.14, 0.11), ("ThrottlePedal", 0.64, 0.09, 0.16)):
    make_tube(name + "Arm", (2.38, y, 1.20), (2.34, y, 1.40), 0.012, M["steel"], 8)
    make_box(name + "Pad", (2.335, y, 1.44), (0.028, w, h), M["black_decal"], bevel=0.008, rot=(0, math.radians(-18), 0))
    make_box(name + "Grip", (2.316, y, 1.445), (0.008, w * 0.8, h * 0.8), M["rubber"], bevel=0.006, rot=(0, math.radians(-18), 0))

# seats: driver seat on the left (+Y), passenger seat to the right (-Y)
def build_seat(prefix, y, width):
    make_box(prefix + "Pedestal", (1.60, y, 1.33), (0.44, width * 0.72, 0.28), M["cab_dark"], bevel=0.035)
    make_box(prefix + "Cushion", (1.72, y, 1.555), (0.62, width, 0.17), M["seat"], bevel=0.055, segments=4)
    make_box(prefix + "CushionInsert", (1.73, y, 1.643), (0.43, width * 0.55, 0.022), M["seat_insert"], bevel=0.012)
    for s in (-1, 1):
        make_box(prefix + "CushionBolster", (1.72, y + s * width * 0.44, 1.61), (0.55, 0.085, 0.085), M["seat"], bevel=0.032)
        make_cylinder(prefix + "HeadrestPost", (1.46, y + s * width * 0.18, 2.49), 0.012, 0.14, M["chrome"], axis="Z", segments=8, bevel=0.003)
    recl = (0, math.radians(-6), 0)
    make_box(prefix + "Back", (1.46, y, 2.04), (0.15, width, 0.88), M["seat"], bevel=0.055, segments=4, rot=recl)
    make_box(prefix + "BackInsert", (1.536, y, 2.055), (0.022, width * 0.56, 0.62), M["seat_insert"], bevel=0.012, rot=recl)
    make_box(prefix + "Headrest", (1.445, y, 2.60), (0.14, width * 0.56, 0.25), M["seat"], bevel=0.05, rot=recl)
    make_box(prefix + "HeadrestInsert", (1.515, y, 2.60), (0.018, width * 0.40, 0.16), M["seat_insert"], bevel=0.01, rot=recl)
    # seat base trim and recliner knob
    make_box(prefix + "BaseRail", (1.64, y, 1.43), (0.52, width * 0.82, 0.045), M["steel"], bevel=0.012)
    make_cylinder(prefix + "ReclineKnob", (1.50, y + width * 0.55, 1.64), 0.038, 0.035, M["black_decal"], axis="Y", segments=16, bevel=0.008)

build_seat("DriverSeat", 0.55, 0.56)
build_seat("PassengerSeat", -0.50, 0.68)

# center tunnel / engine cover, shifter, cupholders and seatbelts
make_box("CabTunnel", (1.72, 0.06, 1.42), (0.86, 0.36, 0.48), M["cab_dark"], bevel=0.055, segments=4)
make_box("CabTunnelPad", (1.70, 0.06, 1.67), (0.52, 0.30, 0.035), M["seat"], bevel=0.015)
for k, y in enumerate((-0.02, 0.14)):
    make_cylinder("CupHolder", (1.94, y, 1.695), 0.046, 0.025, M["black_decal"], axis="Z", segments=20, bevel=0.008)
    make_cylinder("CupHolderWell", (1.94, y, 1.703), 0.034, 0.020, M["cab_dark"], axis="Z", segments=20, bevel=0.006)
make_tube("GearShifterLever", (2.02, 0.08, 1.70), (1.99, 0.08, 1.95), 0.016, M["steel"], 10)
make_ellipsoid("GearShifterKnob", (1.985, 0.08, 1.985), (0.048, 0.048, 0.055), M["plastic"], segments=18, rings=10)
for side, y in ((1, 0.81), (-1, -0.84)):
    make_box("SeatBeltRetractor", (1.42, y, 2.20), (0.05, 0.06, 0.22), M["cab_dark"], bevel=0.012)
    make_tube("SeatBeltStrap", (1.44, y, 2.18), (1.58, y * 0.62, 1.78), 0.024, M["black_decal"], 8)
    make_box("SeatBeltBuckle", (1.61, y * 0.58, 1.70), (0.05, 0.055, 0.085), M["chrome"], bevel=0.012)

# front fenders: curved white wheel arches
def arch_fender(name, wheel_x, side, inner_r=0.68, outer_r=0.84, width=0.5, y_center=None, mat=None, a0=-12, a1=192):
    yc = side * 1.10 if y_center is None else y_center
    y0, y1 = yc - width / 2, yc + width / 2
    n = 18
    verts, faces = [], []
    for i in range(n + 1):
        a = math.radians(a0 + (a1 - a0) * i / n)
        for r in (inner_r, outer_r):
            for y in (y0, y1):
                verts.append((wheel_x + math.cos(a) * r, y, 0.563 + math.sin(a) * r))
    # 4 verts per station: (r_in y0, r_in y1, r_out y0, r_out y1) indexes 0..3
    per = 4
    for i in range(n):
        b0 = i * per
        b1 = (i + 1) * per
        faces.append((b0 + 2, b0 + 3, b1 + 3, b1 + 2))  # outer
        faces.append((b0 + 0, b1 + 0, b1 + 1, b0 + 1))  # inner
        faces.append((b0 + 0, b0 + 2, b1 + 2, b1 + 0))  # y0 side
        faces.append((b0 + 3, b0 + 1, b1 + 1, b1 + 3))  # y1 side
    faces.append((0, 1, 3, 2))
    b = n * per
    faces.append((b, b + 2, b + 3, b + 1))
    return make_mesh(name, verts, faces, mat or M["white"], smooth=True, bevel=0.012, bevel_segments=2)


for side in (-1, 1):
    arch_fender("FrontFender", 3.82, side, inner_r=0.67, outer_r=0.81, width=0.46, mat=M["white"])

# Rear mudguard trim strips above tandem wheels
for side in (-1, 1):
    make_box("RearMudguardTrim", (-2.32, side * 1.295, 1.12), (2.75, 0.035, 0.08), M["dark"], bevel=0.02)
    make_box("RearDeckToolbox", (-3.2, side * 0.82, 1.37), (0.9, 0.55, 0.2), M["offwhite"], bevel=0.03)

# Hood front / grille / bumper / lights
make_box("HoodFrontFascia", (4.74, 0, 1.54), (0.16, 1.74, 0.78), M["white"], bevel=0.05)
make_box("GrilleSurround", (4.815, 0, 1.48), (0.09, 1.44, 0.86), M["chrome"], bevel=0.045)
make_box("GrilleCore", (4.835, 0, 1.48), (0.06, 1.22, 0.7), M["dark"], bevel=0.02)
for i in range(11):
    y = -0.55 + i * 0.11
    make_box("GrilleVerticalBar", (4.872, y, 1.48), (0.035, 0.035, 0.68), M["chrome"], bevel=0.008)
for z in (1.22, 1.48, 1.74):
    make_box("GrilleHorizontalBar", (4.874, 0, z), (0.035, 1.2, 0.03), M["chrome"], bevel=0.008)
# grille badge
make_box("GrilleBadgePlate", (4.878, 0, 1.95), (0.03, 0.46, 0.13), M["white"], bevel=0.015)
add_text("GrilleBadgeText", "CEMEX", (4.9, 0, 1.948), "FRONT", 0.095, M["navy_text"], extrude=0.001)

# front bumper
make_box("FrontBumper", (4.90, 0, 0.77), (0.28, 2.48, 0.36), M["chrome"], bevel=0.075)
make_box("FrontBumperLower", (4.88, 0, 0.48), (0.18, 2.3, 0.22), M["dark"], bevel=0.035)
for side in (-1, 1):
    make_box("BumperStep", (5.04, side * 0.82, 0.45), (0.28, 0.34, 0.045), M["chrome"], bevel=0.02)
    make_box("BumperFogLight", (5.05, side * 0.62, 0.73), (0.06, 0.18, 0.12), M["headlight"], bevel=0.025)
    make_tube("TowHook", (5.03, side * 0.34, 0.64), (5.09, side * 0.34, 0.64), 0.035, M["dark"], 10)

# headlights / front signals on hood sides
for side in (-1, 1):
    make_box("HeadlightBezel", (4.78, side * 1.0, 1.42), (0.09, 0.25, 0.23), M["chrome"], bevel=0.03)
    make_box("HeadlightLens", (4.825, side * 1.0, 1.42), (0.055, 0.2, 0.18), M["headlight"], bevel=0.02)
    make_box("FrontAmberSignal", (4.80, side * 1.0, 1.24), (0.07, 0.2, 0.07), M["amber"], bevel=0.02)
    # chrome fender trim strip
    make_box("FenderTrim", (3.85, side * 1.335, 1.06), (1.0, 0.025, 0.045), M["chrome"], bevel=0.012)

# Cab side steps / fuel tank / battery box / air tanks
for side in (-1, 1):
    for z in (0.49, 0.76):
        make_box("CabStep", (2.02, side * 1.25, z), (0.6, 0.26, 0.075), M["chrome"], bevel=0.025)
        make_box("CabStepTread", (2.02, side * 1.28, z + 0.045), (0.5, 0.12, 0.02), M["black_decal"], bevel=0.008)
    make_box("CabStepBracket", (2.02, side * 1.12, 0.63), (0.12, 0.2, 0.4), M["dark"], bevel=0.015)

make_cylinder("FuelTank", (1.35, 1.10, 0.94), 0.30, 1.15, M["offwhite"], axis="X", segments=32, bevel=0.045)
make_cylinder("FuelTankCap", (1.16, 1.35, 1.08), 0.07, 0.12, M["chrome"], axis="X", segments=16, bevel=0.02)
for x in (0.95, 1.72):
    make_torus_ring("FuelTankStrap", (x, 1.10, 0.94), 0.308, 0.018, M["dark"], axis="X", major_seg=28, minor_seg=7)
make_cylinder("WaterTank", (0.35, 1.12, 1.00), 0.25, 1.45, M["chrome"], axis="X", segments=28, bevel=0.035)
for x in (-0.22, 0.3, 0.9):
    make_torus_ring("WaterTankStrap", (x, 1.12, 1.00), 0.258, 0.014, M["dark"], axis="X", major_seg=24, minor_seg=6)
make_box("BatteryBox", (1.75, -1.12, 0.86), (1.08, 0.38, 0.52), M["dark"], bevel=0.035)
make_box("BatteryBoxLid", (1.75, -1.12, 1.135), (1.12, 0.42, 0.08), M["steel"], bevel=0.02)
for x in (0.55, 0.95):
    make_cylinder("AirTank", (x, -1.08, 0.93), 0.18, 0.72, M["dark"], axis="X", segments=24, bevel=0.035)
# exhaust stacks behind cab
for side in (-1, 1):
    make_cylinder("ExhaustStack", (1.08, side * 1.12, 2.28), 0.075, 1.95, M["chrome"], axis="Z", segments=20, bevel=0.008)
    make_cylinder("ExhaustShieldHole", (1.08, side * 1.12, 2.76), 0.089, 0.5, M["steel"], axis="Z", segments=20, bevel=0.008)
    make_cylinder("ExhaustBase", (1.08, side * 1.12, 1.27), 0.085, 0.12, M["dark"], axis="Z", segments=16, bevel=0.01)

# Mixer drum ------------------------------------------------------------
def build_drum():
    F = Vector((1.18, 0.0, 2.40))
    R = Vector((-3.05, 0.0, 3.12))
    axis = (R - F).normalized()
    L = (R - F).length
    side = Vector((0, 1, 0))
    up = side.cross(axis).normalized()
    profile = [
        (0.00, 0.46), (0.10, 0.67), (0.24, 0.88), (0.48, 1.01),
        (0.82, 1.08), (1.30, 1.12), (2.05, 1.12), (2.75, 1.07),
        (3.35, 0.99), (3.80, 0.90), (4.12, 0.84), (L, 0.80),
    ]
    # dense samples for smooth shading
    ss = []
    nstep = 68
    for i in range(nstep + 1):
        s = L * i / nstep
        ss.append(s)
    def radius_at(s):
        for k in range(len(profile) - 1):
            s0, r0 = profile[k]
            s1, r1 = profile[k + 1]
            if s <= s1 or k == len(profile) - 2:
                t = max(0.0, min(1.0, (s - s0) / (s1 - s0)))
                # smoothstep blend between control points
                t = t * t * (3 - 2 * t)
                return r0 + (r1 - r0) * t
        return profile[-1][1]
    segs = 64
    verts = []
    for s in ss:
        r = radius_at(s)
        for j in range(segs):
            a = 2 * math.pi * j / segs
            verts.append(F + axis * s + side * math.cos(a) * r + up * math.sin(a) * r)
    faces = []
    face_mats = []
    for i in range(nstep):
        s_mid = (ss[i] + ss[i + 1]) / 2
        for j in range(segs):
            jn = (j + 1) % segs
            a_mid = 2 * math.pi * (j + 0.5) / segs
            faces.append((i * segs + j, (i + 1) * segs + j, (i + 1) * segs + jn, i * segs + jn))
            se = s_mid + 0.13 * math.cos(a_mid + 0.6) + 0.035 * math.sin(2 * a_mid - 0.4)
            if se < 0.48:
                mi = 0  # white
            elif se < 1.16:
                mi = 1  # red
            elif se < 1.26:
                mi = 0  # white pinstripe
            elif se < 1.96:
                mi = 2  # navy blue
            else:
                mi = 0
            face_mats.append(mi)
    # front nose cap
    nose_center = F - axis * 0.15
    ci = len(verts)
    verts.append(nose_center)
    for j in range(segs):
        jn = (j + 1) % segs
        faces.append((j, ci, jn))
        face_mats.append(0)
    drum = make_mesh("MixerDrum", verts, faces, [M["white"], M["red"], M["blue"]], face_mat=face_mats, smooth=True)
    # subtle raised hoops
    for s_hoop in (0.35, 1.20, 2.55, 3.65):
        r = radius_at(s_hoop) + 0.011
        hv, hf = [], []
        for k, ds in enumerate((-0.035, 0.035)):
            for j in range(segs):
                a = 2 * math.pi * j / segs
                hv.append(F + axis * (s_hoop + ds) + side * math.cos(a) * r + up * math.sin(a) * r)
        for j in range(segs):
            jn = (j + 1) % segs
            hf.append((j, segs + j, segs + jn, jn))
        make_mesh("DrumHoop", hv, hf, M["white"], smooth=True)
    # rear opening inner dark disc
    rear_center = F + axis * (L - 0.06)
    rv, rf = [], []
    rr = 0.74
    rv.append(rear_center)
    for j in range(segs):
        a = 2 * math.pi * j / segs
        rv.append(rear_center + side * math.cos(a) * rr + up * math.sin(a) * rr)
    for j in range(segs):
        rf.append((0, j + 1, (j + 1) % segs + 1))
    make_mesh("DrumOpening", rv, rf, M["dark"], smooth=True)
    # polished lip around rear opening
    lipv, lipf = [], []
    for k, s in enumerate((L - 0.05, L + 0.01)):
        for j in range(segs):
            a = 2 * math.pi * j / segs
            lipv.append(F + axis * s + side * math.cos(a) * 0.86 + up * math.sin(a) * 0.86)
    for j in range(segs):
        jn = (j + 1) % segs
        lipf.append((j, segs + j, segs + jn, jn))
    make_mesh("DrumRearRim", lipv, lipf, M["chrome"], smooth=True)
    # CEMEX wordmark on the white rear flank (left side facing hero camera)
    add_curved_drum_logo("DrumLogo", F, axis, side, up, radius_at, 2.05, scale=1.35)

    return F, R, axis, L, up, radius_at


DRUM_F, DRUM_R, DRUM_AXIS, DRUM_L, DRUM_UP, DRUM_RADIUS = build_drum()

# Mixer rear tower / hopper / chute / ladder --------------------------------
make_box("HopperLeftSide", (-3.92, 0.515, 3.1), (0.98, 0.05, 0.8), M["white"], bevel=0.025, rot=(0, 0, 0))
# custom frustum hopper (open top)
def frustum_hopper():
    cx, cz_top, cz_bot = -3.95, 3.44, 2.78
    tw, td = 0.58, 0.52  # half widths y, x
    bw, bd = 0.25, 0.26
    v = [
        (cx - bd, -bw, cz_bot), (cx + bd, -bw, cz_bot), (cx + bd, bw, cz_bot), (cx - bd, bw, cz_bot),
        (cx - td, -tw, cz_top), (cx + td, -tw, cz_top), (cx + td, tw, cz_top), (cx - td, tw, cz_top),
    ]
    f = [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    return make_mesh("DischargeHopper", v, f, M["white"], smooth=False, bevel=0.018, bevel_segments=2)

frustum_hopper()
# hopper rim
make_box("HopperRimFront", (-3.95 - 0.52, 0, 3.455), (0.045, 1.16, 0.045), M["chrome"], bevel=0.015)
make_box("HopperRimBack", (-3.95 + 0.52, 0, 3.455), (0.045, 1.16, 0.045), M["chrome"], bevel=0.015)
for side in (-1, 1):
    make_box("HopperRimSide", (-3.95, side * 0.58, 3.455), (1.04, 0.045, 0.045), M["chrome"], bevel=0.015)

# chute trough (two segments) using oriented boxes
def make_trough_segment(name, p1, p2, width, wall_h, mat, thick=0.035):
    p1, p2 = Vector(p1), Vector(p2)
    axis = (p2 - p1).normalized()
    side = Vector((0, 1, 0))
    up = side.cross(axis).normalized()
    length = (p2 - p1).length
    mid = (p1 + p2) / 2
    basis = Matrix((axis, side, up)).transposed()
    rot = basis.to_4x4()
    def add_local_box(suffix, local_center, dims, mat_):
        obj = make_box(name + suffix, (0, 0, 0), dims, mat_, bevel=0.02, smooth=False)
        obj.matrix_world = Matrix.Translation(mid) @ rot @ Matrix.Translation(local_center)
        return obj
    # bottom plate (local x along chute, y across, z up)
    add_local_box("Bottom", (0, 0, -thick / 2), (length, width, thick), mat)
    add_local_box("WallL", (0, width / 2 + thick / 2, wall_h / 2), (length, thick, wall_h), mat)
    add_local_box("WallR", (0, -width / 2 - thick / 2, wall_h / 2), (length, thick, wall_h), mat)
    # end lip
    add_local_box("Lip", (length / 2 + 0.03, 0, wall_h * 0.28), (0.055, width + 0.08, wall_h * 0.55), mat)

make_trough_segment("ChuteUpper", (-4.25, 0, 2.62), (-5.28, 0, 2.04), 0.48, 0.22, M["white"])
make_trough_segment("ChuteLower", (-5.28, 0, 2.04), (-5.98, 0, 1.42), 0.40, 0.18, M["offwhite"])
# chute hydraulic ram / supports
make_tube("ChuteRamBarrel", (-3.55, 0.48, 2.1), (-4.55, 0.34, 2.24), 0.06, M["dark"], 14)
make_tube("ChuteRamRod", (-4.55, 0.34, 2.24), (-5.05, 0.26, 2.22), 0.035, M["chrome"], 12)
make_tube("ChutePivotBar", (-4.2, -0.5, 2.68), (-4.2, 0.5, 2.68), 0.045, M["steel"], 12)
make_tube("ChuteChain", (-3.9, 0.52, 3.2), (-4.55, 0.42, 2.75), 0.012, M["dark"], 8)

# ladder tower on the left (camera) side
for x in (-3.24, -3.86):
    make_box("LadderRail", (x, 1.21, 2.28), (0.06, 0.06, 2.62), M["white"], bevel=0.02)
for i in range(9):
    z = 1.04 + i * 0.31
    make_box("LadderRung", (-3.55, 1.21, z), (0.68, 0.035, 0.035), M["chrome"], bevel=0.01)
# top platform + cage
make_box("LadderTopPlatform", (-3.55, 1.05, 3.56), (1.12, 0.42, 0.055), M["offwhite"], bevel=0.02)
make_box("LadderTopRailFront", (-2.98, 1.24, 3.78), (0.05, 0.05, 0.46), M["white"], bevel=0.02)
make_box("LadderTopRailRear", (-4.12, 1.24, 3.8), (0.05, 0.05, 0.5), M["white"], bevel=0.02)
make_box("LadderTopRailLong", (-3.55, 1.24, 4.03), (1.2, 0.05, 0.05), M["white"], bevel=0.02)
for x in (-2.98, -4.12):
    make_tube("LadderBrace", (x, 0.68, 2.95), (x, 1.18, 2.05), 0.028, M["dark"], 8)
# hydraulic tank / small platform boxes
make_box("LadderFoot", (-3.55, 1.05, 1.03), (0.85, 0.42, 0.12), M["white"], bevel=0.02)

# extra rounded pipes along top of drum rear (water hose / fill pipe)
make_tube("FillPipeA", (1.2, 0.72, 2.38), (-0.2, 0.9, 2.55), 0.055, M["chrome"], 12)
make_tube("FillPipeB", (-0.2, 0.9, 2.55), (-0.75, 1.02, 2.78), 0.055, M["chrome"], 12)

# ------------------------------------------------------------------ wheels

def tire_lathe(name, width, r_rim=0.315, r_tread=0.562):
    hw = width / 2
    prof = [
        (-hw, r_rim), (-hw + 0.012, r_rim + 0.065), (-hw + 0.035, r_tread - 0.09),
        (-hw + 0.065, r_tread - 0.035), (-hw + 0.10, r_tread - 0.008), (-hw + 0.14, r_tread),
        (0.0, r_tread), (hw - 0.14, r_tread), (hw - 0.10, r_tread - 0.008),
        (hw - 0.065, r_tread - 0.035), (hw - 0.035, r_tread - 0.09),
        (hw - 0.012, r_rim + 0.065), (hw, r_rim),
    ]
    segs = 48
    verts, faces = [], []
    for y, r in prof:
        for j in range(segs):
            a = 2 * math.pi * j / segs
            verts.append((math.cos(a) * r, y, math.sin(a) * r))
    for i in range(len(prof) - 1):
        for j in range(segs):
            jn = (j + 1) % segs
            faces.append((i * segs + j, i * segs + jn, (i + 1) * segs + jn, (i + 1) * segs + j))
    return make_mesh(name, verts, faces, M["rubber"], smooth=True)


def rim_assembly(root, side, y_rim, rim_r=0.31, label=""):
    # disc + hub + lug nuts on outer face
    disc = make_cylinder(f"{label}RimDisc", (0, 0, 0), rim_r, 0.045, M["rim"], axis="Y", segments=40, bevel=0.015)
    disc.parent = root
    disc.location = (0, y_rim, 0)
    # shallow lip ring
    ring = make_torus_ring(f"{label}RimLip", (0, 0, 0), rim_r - 0.02, 0.028, M["rim"], axis="Y", major_seg=36, minor_seg=8)
    ring.parent = root
    ring.location = (0, y_rim + side * 0.012, 0)
    hub = make_cylinder(f"{label}RimHub", (0, 0, 0), 0.105, 0.085, M["chrome"], axis="Y", segments=24, bevel=0.02)
    hub.parent = root
    hub.location = (0, y_rim + side * 0.035, 0)
    cap = make_cylinder(f"{label}RimCap", (0, 0, 0), 0.06, 0.035, M["dark"], axis="Y", segments=18, bevel=0.012)
    cap.parent = root
    cap.location = (0, y_rim + side * 0.088, 0)
    for k in range(10):
        a = 2 * math.pi * k / 10
        lug = make_cylinder(f"{label}Lug", (0, 0, 0), 0.021, 0.04, M["chrome"], axis="Y", segments=10, bevel=0.006)
        lug.parent = root
        lug.location = (math.cos(a) * 0.205, y_rim + side * 0.05, math.sin(a) * 0.205)
    # dark inner cavity ring behind rim
    cavity = make_cylinder(f"{label}RimDarkBack", (0, 0, 0), rim_r - 0.03, 0.1, M["dark"], axis="Y", segments=28, bevel=0.0)
    cavity.parent = root
    cavity.location = (0, y_rim - side * 0.07, 0)


def build_wheel(name, center, side, dual=False, steer_deg=0.0):
    root = bpy.data.objects.new(name + "_Root", None)
    link(root)
    root.location = center
    root.rotation_euler = (0, 0, math.radians(steer_deg))
    root.empty_display_size = 0.3
    if dual:
        # outer and inner tire; root center near track middle
        for idx, off in enumerate((0.145, -0.165)):
            tire = tire_lathe(f"{name}_Tire{idx}", 0.29)
            tire.parent = root
            tire.location = (0, side * (off if idx == 0 else -off), 0)
        # wait: for side=-1 outer side is -Y, flip offsets
        # rebuild? handled below by sign
        y_rim = side * (0.145 + 0.16)
        rim_assembly(root, side, y_rim, label=f"{name}_")
    else:
        tire = tire_lathe(f"{name}_Tire", 0.34)
        tire.parent = root
        rim_assembly(root, side, side * 0.185, label=f"{name}_")
    return root


# correction: build_wheel dual offsets must use side sign; patch dual branch inline
def build_wheel_fixed(name, center, side, dual=False, steer_deg=0.0):
    root = bpy.data.objects.new(name + "_Root", None)
    link(root)
    root.location = center
    root.rotation_euler = (0, 0, math.radians(steer_deg))
    root.empty_display_size = 0.3
    if dual:
        # root is centered at y = side * 0.90; outer tire center = side * 1.045, inner = side * 0.735
        for idx, world_off in enumerate((0.145, -0.165)):
            tire = tire_lathe(f"{name}_Tire{idx}", 0.29)
            tire.parent = root
            tire.location = (0, side * world_off, 0)
        rim_assembly(root, side, side * (0.145 + 0.145), label=f"{name}_")
    else:
        tire = tire_lathe(f"{name}_Tire", 0.34)
        tire.parent = root
        rim_assembly(root, side, side * 0.17, label=f"{name}_")
    return root


build_wheel_fixed("FrontWheelL", (3.82, 1.05, 0.563), +1, dual=False, steer_deg=7.0)
build_wheel_fixed("FrontWheelR", (3.82, -1.05, 0.563), -1, dual=False, steer_deg=7.0)
for i, x in enumerate((-1.72, -2.92)):
    build_wheel_fixed(f"RearWheelL{i}", (x, 0.90, 0.563), +1, dual=True)
    build_wheel_fixed(f"RearWheelR{i}", (x, -0.90, 0.563), -1, dual=True)

# ------------------------------------------------------------------ sky / lights / cameras

world = bpy.data.worlds.new("CemexSky")
scene.world = world
world.use_nodes = True
wn = world.node_tree
bg = wn.nodes.get("Background")
wn.nodes.remove(wn.nodes.get("Sky Texture") or wn.nodes[1]) if len(wn.nodes) > 2 else None
# procedural blue-hour gradient sky (clean, stable in Cycles)
wcoord = wn.nodes.new("ShaderNodeTexCoord")
wsep = wn.nodes.new("ShaderNodeSeparateXYZ")
wmap = wn.nodes.new("ShaderNodeMapRange")
wmap.inputs["From Min"].default_value = -0.02
wmap.inputs["From Max"].default_value = 0.42
wramp = wn.nodes.new("ShaderNodeValToRGB")
wramp.color_ramp.elements[0].position = 0.0
wramp.color_ramp.elements[0].color = srgb(248, 224, 196)
wramp.color_ramp.elements[1].position = 0.58
wramp.color_ramp.elements[1].color = srgb(28, 88, 174)
mid = wramp.color_ramp.elements.new(0.09)
mid.color = srgb(182, 210, 234)
mid2 = wramp.color_ramp.elements.new(0.24)
mid2.color = srgb(76, 140, 208)
wn.links.new(wcoord.outputs["Generated"], wsep.inputs["Vector"])
wn.links.new(wsep.outputs["Z"], wmap.inputs["Value"])
wn.links.new(wmap.outputs["Result"], wramp.inputs["Fac"])
wn.links.new(wramp.outputs["Color"], bg.inputs["Color"])
bg.inputs["Strength"].default_value = 1.0

# warm late-afternoon sun
sun_data = bpy.data.lights.new("KeySun", "SUN")
sun_data.energy = 3.4
sun_data.color = (1.0, 0.86, 0.68)
sun_data.angle = math.radians(1.3)
sun_obj = bpy.data.objects.new("KeySun", sun_data)
link(sun_obj)
sun_dir = Vector((0.60, 0.58, 0.46)).normalized()  # toward sun
sun_obj.rotation_euler = sun_dir.to_track_quat("Z", "Y").to_euler()


def add_area_light(name, loc, target, size, energy, color=(1, 1, 1)):
    data = bpy.data.lights.new(name, "AREA")
    data.energy = energy
    data.shape = "DISK"
    data.size = size
    data.color = color
    obj = bpy.data.objects.new(name, data)
    link(obj)
    obj.location = loc
    obj.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return obj


fill = add_area_light("CoolFill", (9, 11, 7.5), (0.5, 0, 2.0), 6.0, 130, (0.72, 0.84, 1.0))
rim = add_area_light("WarmRim", (-8, -6, 5), (-1, 0, 2.4), 5.0, 180, (1.0, 0.72, 0.45))
interior_fill = add_area_light("InteriorFill", (1.95, 0.35, 2.70), (1.95, 0.35, 1.85), 1.0, 28, (1.0, 0.9, 0.78))

cam_data = bpy.data.cameras.new("Camera")
cam = bpy.data.objects.new("Camera", cam_data)
link(cam)
scene.camera = cam
cam_data.lens = 52
cam_data.sensor_width = 36
cam_data.dof.use_dof = True
cam_data.dof.aperture_fstop = 6.3

scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 32
scene.cycles.use_denoising = True
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.04
scene.cycles.adaptive_min_samples = 8
try:
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
except Exception:
    pass
scene.cycles.max_bounces = 4
scene.cycles.diffuse_bounces = 2
scene.cycles.glossy_bounces = 3
scene.cycles.transmission_bounces = 2
scene.cycles.transparent_max_bounces = 4
try:
    scene.cycles.caustics_reflective = False
    scene.cycles.caustics_refractive = False
except Exception:
    pass
scene.render.resolution_x = 1280
scene.render.resolution_y = 720
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.render.film_transparent = False
scene.view_settings.view_transform = "AgX"
try:
    scene.view_settings.look = "Medium High Contrast"
except Exception:
    pass
scene.view_settings.exposure = -0.35
scene.render.use_persistent_data = True


def aim_camera(cam_obj, loc, target, lens=52, fstop=6.3):
    cam_obj.location = loc
    direction = Vector(target) - Vector(loc)
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    cam_obj.data.lens = lens
    cam_obj.data.dof.use_dof = True
    cam_obj.data.dof.focus_distance = direction.length
    cam_obj.data.dof.aperture_fstop = fstop


def render_shot(name, loc, target, lens=52, fstop=6.3, samples=None, res=None, preview=False):
    aim_camera(cam, loc, target, lens, fstop)
    if samples:
        scene.cycles.samples = samples
    if res:
        scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.filepath = os.path.join(RENDER_DIR, name)
    t = time.time()
    bpy.ops.render.render(write_still=True)
    print(f"RENDERED {name} in {time.time() - t:.1f}s")


args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
preview = "--preview" in args
save_blend = "--save" in args
if save_blend:
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(SCRIPT_DIR, "cemex_truck.blend"))

hero_shot = dict(loc=(11.9, 10.6, 3.7), target=(0.05, 0.0, 2.15), lens=54, fstop=4.2)
rear_shot = dict(loc=(-11.45, 9.8, 3.95), target=(-0.65, 0.0, 2.2), lens=54, fstop=4.2)
detail_shot = dict(loc=(-8.2, 7.8, 2.75), target=(-2.0, 0.0, 2.45), lens=72, fstop=3.4)
interior_shot = dict(loc=(1.58, 0.55, 2.36), target=(4.2, 0.52, 2.27), lens=20, fstop=4.0)

if "--export-glb" in args:
    sys.path.insert(0, SCRIPT_DIR)
    import export_cement_truck
    export_cement_truck.main()
elif preview:
    render_shot("preview_hero.png", **hero_shot, samples=8, res=(640, 360))
    if "--both" in args:
        render_shot("cemex_rear34.png", **rear_shot, samples=16, res=(800, 450))
elif "--rear" in args:
    render_shot("cemex_rear34.png", **rear_shot, samples=24, res=(1024, 576))
elif "--hero" in args:
    render_shot("cemex_front34.png", **hero_shot, samples=24, res=(1024, 576))
elif "--detail" in args:
    render_shot("cemex_detail_rear.png", **detail_shot, samples=24, res=(1024, 576))
elif "--interior" in args:
    render_shot("cemex_interior.png", **interior_shot, samples=24, res=(1024, 576))
elif "--interior-preview" in args:
    render_shot("preview_interior.png", **interior_shot, samples=8, res=(640, 360))
elif "--all" in args:
    render_shot("cemex_front34.png", **hero_shot, samples=24, res=(1024, 576))
    render_shot("cemex_rear34.png", **rear_shot, samples=24, res=(1024, 576))
    render_shot("cemex_detail_rear.png", **detail_shot, samples=24, res=(1024, 576))
    render_shot("cemex_interior.png", **interior_shot, samples=24, res=(1024, 576))
else:
    render_shot("cemex_front34.png", **hero_shot, samples=24, res=(1024, 576))
    render_shot("cemex_rear34.png", **rear_shot, samples=24, res=(1024, 576))
print("DONE")
