"""Stylized PC487 player character inspired by the reference photos.

Dark curly top with faded sides, light-medium warm tan skin, brown eyes, thick brows,
thin mustache + chin goatee/light stubble, black Dirtbags-style script tee, light-blue
jeans, black stripes sneakers, smartwatch, small right-bicep ink, silver pistol in his
left hand (relaxed right hand at the pocket).

Run headless (Blender 5.3):
  ~/.local/bin/blender -b --python pc487/blender/cousin_player.py -- --preview
  ~/.local/bin/blender -b --python pc487/blender/cousin_player.py -- --portrait
  ~/.local/bin/blender -b --python pc487/blender/cousin_player.py -- --full
  ~/.local/bin/blender -b --python pc487/blender/cousin_player.py -- --all --save
"""
import math
import os
import random
import sys
import time

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(SCRIPT_DIR, "renders", "cousin")
os.makedirs(OUT_DIR, exist_ok=True)
FONT_SCRIPT = "/usr/share/fonts/opentype/urw-base35/Z003-MediumItalic.otf"
FONT_SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


# ------------------------------------------------------------------ helpers

def srgb(r, g, b, a=1.0):
    def c(v):
        v = v / 255.0
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (c(r), c(g), c(b), a)


def linear(c):
    return srgb(c[0], c[1], c[2])


def make_mat(name, base, metallic=0.0, rough=0.5, coat=0.0, coat_rough=0.04,
             emission=None, emission_strength=0.0, subsurface=0.0, subsurface_radius=(1.0, 0.35, 0.2),
             subsurface_scale=0.05, noise=None, sheen=0.0, alpha=1.0):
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
    if "Subsurface Weight" in bsdf.inputs:
        bsdf.inputs["Subsurface Weight"].default_value = subsurface
        bsdf.inputs["Subsurface Radius"].default_value = subsurface_radius
        bsdf.inputs["Subsurface Scale"].default_value = subsurface_scale
    if "Sheen Weight" in bsdf.inputs:
        bsdf.inputs["Sheen Weight"].default_value = sheen
    if "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = alpha
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if noise:
        # (feature scale, detail, strength, distance, color_b_hex or None)
        nscale, ndetail, nstrength, ndist, color_b = noise
        tc = nt.nodes.new("ShaderNodeTexCoord")
        noise_node = nt.nodes.new("ShaderNodeTexNoise")
        noise_node.inputs["Scale"].default_value = nscale
        noise_node.inputs["Detail"].default_value = ndetail
        noise_node.inputs["Roughness"].default_value = 0.62
        nt.links.new(tc.outputs["Object"], noise_node.inputs["Vector"])
        if color_b is not None:
            mix = nt.nodes.new("ShaderNodeMixRGB")
            mix.blend_type = "MIX"
            mix.inputs["Color1"].default_value = base
            mix.inputs["Color2"].default_value = color_b
            ramp = nt.nodes.new("ShaderNodeValToRGB")
            ramp.color_ramp.elements[0].position = 0.36
            ramp.color_ramp.elements[1].position = 0.68
            nt.links.new(noise_node.outputs["Fac"], ramp.inputs["Fac"])
            nt.links.new(ramp.outputs["Color"], mix.inputs["Fac"])
            nt.links.new(mix.outputs["Color"], bsdf.inputs["Base Color"])
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = nstrength
        bump.inputs["Distance"].default_value = ndist
        nt.links.new(noise_node.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def link(obj, col=None):
    (col or COL).objects.link(obj)
    return obj


def set_smooth(obj, smooth=True):
    if obj.type == "MESH" and obj.data:
        for p in obj.data.polygons:
            p.use_smooth = smooth


def add_bevel(obj, width=0.01, segments=2, angle=45):
    if width <= 0:
        return
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(angle)
    try:
        mod.harden_normals = True
        wn = obj.modifiers.new("WeightedNormals", "WEIGHTED_NORMAL")
        wn.keep_sharp = True
        wn.weight = 50
    except Exception:
        pass
    set_smooth(obj, True)


def make_mesh(name, verts, faces, mats, face_mat=None, smooth=True, bevel=0.0, bevel_segments=2, recalc=True):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    if recalc:
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link(obj)
    if not isinstance(mats, (list, tuple, set)):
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


def make_box(name, center, dims, mat, bevel=0.0, rot=(0, 0, 0), segments=2, smooth=True, matrix=None):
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
    if matrix is not None:
        obj.matrix_world = matrix
    else:
        obj.location = center
        obj.rotation_euler = rot
    return obj


def make_tube(name, p1, p2, radius1, radius2, mat, segments=12, bevel=0.0):
    p1, p2 = Vector(p1), Vector(p2)
    vec = p2 - p1
    length = vec.length
    if length < 0.0001:
        return None
    verts, faces = [], []
    for k, (t, r) in enumerate(((0, radius1), (1, radius2))):
        for i in range(segments):
            a = 2 * math.pi * i / segments
            verts.append((math.cos(a) * r, math.sin(a) * r, t * length))
    for i in range(segments):
        j = (i + 1) % segments
        faces.append((i, j, segments + j, segments + i))
    faces.append(tuple(range(segments - 1, -1, -1)))
    faces.append(tuple(range(segments, segments * 2)))
    obj = make_mesh(name, verts, faces, mat, smooth=True, bevel=bevel)
    obj.matrix_world = Matrix.Translation(p1) @ vec.to_track_quat("Z", "Y").to_matrix().to_4x4()
    return obj


def make_ellipsoid(name, center, radii, mat, segments=24, rings=14, rot=(0, 0, 0), matrix=None):
    verts, faces = [], []
    for r in range(1, rings):
        phi = math.pi * r / rings
        y = math.cos(phi)
        sin_phi = math.sin(phi)
        for s in range(segments):
            th = 2 * math.pi * s / segments
            verts.append((radii[0] * sin_phi * math.cos(th), radii[1] * y, radii[2] * sin_phi * math.sin(th)))
    top = len(verts)
    verts.append((0, radii[1], 0))
    bottom = len(verts)
    verts.append((0, -radii[1], 0))
    for s in range(segments):
        sn = (s + 1) % segments
        faces.append((top, s, sn))
        br = (rings - 2) * segments
        faces.append((bottom, br + sn, br + s))
    for r in range(rings - 2):
        a = r * segments
        b = a + segments
        for s in range(segments):
            sn = (s + 1) % segments
            faces.append((a + s, b + s, b + sn, a + sn))
    obj = make_mesh(name, verts, faces, mat, smooth=True)
    if matrix is not None:
        obj.matrix_world = matrix
    else:
        obj.location = center
        obj.rotation_euler = rot
    return obj


def catmull_chain(points, samples_per_seg=8):
    pts = [Vector(p) for p in points]
    if len(pts) == 2:
        return [pts[0].lerp(pts[1], i / samples_per_seg) for i in range(samples_per_seg + 1)]
    out = []
    n = len(pts)
    for i in range(n - 1):
        p0 = pts[max(0, i - 1)]
        p1 = pts[i]
        p2 = pts[i + 1]
        p3 = pts[min(n - 1, i + 2)]
        for k in range(samples_per_seg):
            t = k / samples_per_seg
            t2 = t * t
            t3 = t2 * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(pts[-1])
    return out


def make_sweep(name, points, radii, mat, sides=20, samples_per_seg=6, cap=True, smooth=True):
    centers = catmull_chain(points, samples_per_seg)
    # interpolate radii along control indices
    rr = []
    n = len(radii)
    total = len(centers) - 1
    for idx in range(len(centers)):
        u = idx / total * (n - 1)
        i0 = min(n - 2, int(u))
        t = u - i0
        rr.append(radii[i0] * (1 - t) + radii[min(n - 1, i0 + 1)] * t)
    verts, faces = [], []
    prev_u = None
    for k, c in enumerate(centers):
        if k == 0:
            tan = (centers[1] - centers[0]).normalized()
        elif k == len(centers) - 1:
            tan = (centers[-1] - centers[-2]).normalized()
        else:
            tan = (centers[k + 1] - centers[k - 1]).normalized()
        ref = Vector((0, 0, 1)) if abs(tan.z) < 0.85 else Vector((0, 1, 0))
        u = tan.cross(ref).normalized()
        if prev_u is not None and u.dot(prev_u) < 0:
            u = -u
        prev_u = u
        v = tan.cross(u).normalized()
        r = rr[k]
        for s in range(sides):
            a = 2 * math.pi * s / sides
            verts.append(c + u * (math.cos(a) * r) + v * (math.sin(a) * r))
    for k in range(len(centers) - 1):
        a = k * sides
        b = (k + 1) * sides
        for s in range(sides):
            sn = (s + 1) % sides
            faces.append((a + s, b + s, b + sn, a + sn))
    if cap:
        c0 = len(verts)
        verts.append(centers[0])
        c1 = len(verts)
        verts.append(centers[-1])
        last = (len(centers) - 1) * sides
        for s in range(sides):
            sn = (s + 1) % sides
            faces.append((c0, sn, s))
            faces.append((c1, last + s, last + sn))
    obj = make_mesh(name, verts, faces, mat, smooth=smooth)
    return obj


def make_loft_z(name, sections, mat, segments=32, smooth=True, bevel=0.0, close_bottom=True, close_top=True, wave=0.0, seed=0):
    """sections: list of (z, rx, ry, cy)."""
    rnd = random.Random(seed)
    verts, faces = [], []
    for z, rx, ry, cy in sections:
        for s in range(segments):
            a = 2 * math.pi * s / segments
            w = 1.0 + (rnd.random() - 0.5) * wave if wave else 1.0
            verts.append((math.cos(a) * rx * w, cy + math.sin(a) * ry * w, z))
    for k in range(len(sections) - 1):
        a = k * segments
        b = (k + 1) * segments
        for s in range(segments):
            sn = (s + 1) % segments
            faces.append((a + s, a + sn, b + sn, b + s))
    if close_bottom:
        faces.append(tuple(range(segments - 1, -1, -1)))
    if close_top:
        base = (len(sections) - 1) * segments
        faces.append(tuple(range(base, base + segments)))
    return make_mesh(name, verts, faces, mat, smooth=smooth, bevel=bevel)


def make_text_mesh(name, body, font_path, size, mat, extrude=0.0, align="CENTER"):
    curve = bpy.data.curves.new(name + "_curve", "FONT")
    curve.body = body
    curve.size = size
    curve.align_x = align
    curve.align_y = "CENTER"
    curve.extrude = extrude
    curve.resolution_u = 4
    try:
        curve.font = bpy.data.fonts.load(font_path, check_existing=True)
    except Exception:
        pass
    tmp = bpy.data.objects.new(name + "_tmp", curve)
    link(tmp)
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(tmp.evaluated_get(deps))
    verts = [v.co.copy() for v in mesh.vertices]
    faces = [tuple(p.vertices) for p in mesh.polygons]
    bpy.data.objects.remove(tmp, do_unlink=True)
    bpy.data.curves.remove(curve)
    bpy.data.meshes.remove(mesh)
    obj = make_mesh(name, [tuple(v) for v in verts], faces, mat, smooth=False, recalc=False)
    return obj


def stance_matrix(loc, yaw_deg=0.0, scale=1.0):
    return Matrix.Translation(loc) @ Matrix.Rotation(math.radians(yaw_deg), 4, "Z") @ Matrix.Scale(scale, 4)


# ------------------------------------------------------------------ scene + materials

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
COL = scene.collection

M = {
    "skin": make_mat("CousinSkin", srgb(208, 156, 120), rough=0.5, subsurface=0.08,
                     subsurface_radius=(1.0, 0.34, 0.18), subsurface_scale=0.04,
                     noise=(95.0, 5.0, 0.04, 0.0025, srgb(193, 142, 107))),
    "skin_dark": make_mat("CousinSkinInner", srgb(164, 112, 84), rough=0.55),
    "lip": make_mat("CousinLips", srgb(166, 104, 92), rough=0.42, subsurface=0.07,
                    subsurface_radius=(1.0, 0.25, 0.18), subsurface_scale=0.02),
    "mouth": make_mat("MouthLine", srgb(64, 32, 30), rough=0.6),
    "hair": make_mat("CousinHair", srgb(11, 9, 8), rough=0.7, coat=0.0,
                     noise=(160.0, 4.0, 0.25, 0.004, None)),
    "hair_soft": make_mat("CousinHairFade", srgb(26, 21, 18), rough=0.88,
                          noise=(280.0, 4.0, 0.3, 0.002, srgb(18, 15, 13))),
    "stubble": make_mat("CousinStubble", srgb(58, 43, 34), rough=0.8),
    "eye_white": make_mat("EyeWhite", srgb(232, 226, 216), rough=0.18, coat=0.5, coat_rough=0.05),
    "iris": make_mat("BrownIris", srgb(54, 34, 19), rough=0.22, coat=0.5, coat_rough=0.05),
    "pupil": make_mat("Pupil", srgb(5, 4, 4), rough=0.1),
    "glint": make_mat("EyeGlint", srgb(255, 255, 255), rough=0.05, emission=srgb(255, 255, 255), emission_strength=0.6),
    "shirt": make_mat("BlackTee", srgb(17, 17, 19), rough=0.88, sheen=0.15,
                      noise=(120.0, 5.0, 0.25, 0.003, srgb(25, 25, 27))),
    "print": make_mat("TeePrintWhite", srgb(236, 232, 222), rough=0.72),
    "denim": make_mat("LightBlueDenim", srgb(102, 141, 182), rough=0.88, sheen=0.15,
                      noise=(55.0, 6.0, 0.25, 0.004, srgb(136, 170, 203))),
    "denim_dark": make_mat("DenimSeam", srgb(72, 100, 134), rough=0.85),
    "denim_thread": make_mat("DenimThread", srgb(170, 142, 96), rough=0.75),
    "shoe": make_mat("BlackShoe", srgb(16, 16, 18), rough=0.6),
    "shoe_white": make_mat("ShoeWhite", srgb(232, 230, 224), rough=0.55),
    "sole": make_mat("ShoeSole", srgb(184, 180, 170), rough=0.72),
    "metal_silver": make_mat("PistolSilver", srgb(128, 130, 133), metallic=0.55, rough=0.32),
    "metal_dark": make_mat("PistolDark", srgb(38, 39, 41), metallic=0.35, rough=0.42),
    "watch_band": make_mat("WatchBand", srgb(16, 16, 18), rough=0.62),
    "watch_gold": make_mat("WatchGold", srgb(188, 154, 88), metallic=0.85, rough=0.24),
    "watch_glass": make_mat("WatchGlass", srgb(8, 10, 12), rough=0.08, coat=1.0, coat_rough=0.02),
    "ink": make_mat("TattooInk", srgb(35, 40, 42), rough=0.65),
    "wall": make_mat("StudioWall", srgb(224, 214, 198), rough=0.9,
                     noise=(6.0, 5.0, 0.2, 0.01, srgb(208, 197, 180))),
    "floor": make_mat("StudioFloor", srgb(126, 106, 86), rough=0.62,
                      noise=(3.0, 4.0, 0.25, 0.012, srgb(96, 79, 63))),
    "art_arch": make_mat("ArchArtMauve", srgb(190, 152, 143), rough=0.85),
    "art_line": make_mat("ArchArtLine", srgb(72, 52, 44), rough=0.8),
    "pot": make_mat("PlanterPot", srgb(206, 196, 176), rough=0.75),
    "leaf": make_mat("PlantLeaf", srgb(52, 86, 46), rough=0.68, noise=(8.0, 3.0, 0.15, 0.005, srgb(72, 104, 52))),
    "leaf2": make_mat("PlantLeaf2", srgb(39, 70, 38), rough=0.72),
}


# ------------------------------------------------------------------ character geometry

# ---------------- jeans / lower body
WAIST_Z = 1.00
HIP_Z = 0.89
KNEE_Z = 0.47
ANKLE_Z = 0.095

# pelvis/hip jeans shape
make_loft_z("JeansHips", [
    (0.84, 0.160, 0.115, 0.0),
    (0.89, 0.177, 0.128, 0.0),
    (0.94, 0.181, 0.130, 0.0),
    (0.985, 0.178, 0.127, 0.0),
    (1.005, 0.176, 0.125, 0.0),
], M["denim"], segments=36, wave=0.012, seed=11)
make_loft_z("JeansWaistband", [
    (0.982, 0.181, 0.130, 0.0),
    (0.992, 0.183, 0.132, 0.0),
    (1.006, 0.181, 0.130, 0.0),
], M["denim_dark"], segments=36)

# simple jeans hardware
make_ellipsoid("JeanButton", (0.035, -0.132, 0.982), (0.010, 0.006, 0.010), M["metal_silver"], segments=12, rings=8)
# side seams
for side in (-1, 1):
    make_sweep("JeansSideSeam", [(side * 0.181, 0.01, 0.99), (side * 0.188, 0.015, 0.90), (side * 0.19, 0.01, 0.80)], [0.003] * 3, M["denim_dark"], sides=6, samples_per_seg=4)

# legs (jeans)
leg_specs = [
    ("L", +0.092, +0.118, +0.130, -0.008, -0.018, -0.032),
    ("R", -0.092, -0.108, -0.116, -0.004, -0.030, -0.050),
]
for tag, hx, kx, ax, hy, ky, ay in leg_specs:
    points = [
        (hx, 0.0, 0.90),
        (hx * 1.08, hy, 0.74),
        (kx * 0.97, ky * 0.7, 0.57),
        (kx, ky, KNEE_Z),
        (kx * 1.02, ky * 1.1, 0.31),
        (ax, ay, 0.12),
        (ax, ay, 0.085),
    ]
    radii = [0.119, 0.115, 0.107, 0.1, 0.104, 0.099, 0.096]
    make_sweep(f"JeansLeg{tag}", points, radii, M["denim"], sides=24, samples_per_seg=6)
    # outer seam + cuff fold
    make_sweep(f"LegSideSeam{tag}", [(hx * 1.02, hy + 0.02, 0.89), (kx * 1.16, ky + 0.01, 0.55), (ax * 1.17, ay, 0.13)], [0.0024] * 3, M["denim_dark"], sides=6, samples_per_seg=5)
    make_loft_z(f"JeansCuff{tag}", [
        (0.072, 0.099, 0.096, ay),
        (0.083, 0.105, 0.102, ay),
        (0.124, 0.104, 0.101, ay + 0.002),
        (0.133, 0.101, 0.098, ay + 0.002),
    ], M["denim"], segments=24)
    # shift cuff x manually not supported by loft helper; translate object
    cuff = bpy.data.objects.get(f"JeansCuff{tag}")
    if cuff:
        cuff.location.x = ax

# ---------------- sneakers
SHOE_GROUPS = {"L": [], "R": []}


def build_shoe(tag, ankle_x, ankle_y, yaw_deg):
    before_objs = set(bpy.data.objects)
    root = Matrix.Translation((ankle_x, ankle_y, 0.0)) @ Matrix.Rotation(math.radians(yaw_deg), 4, "Z")
    def place(obj):
        obj.matrix_world = root @ obj.matrix_basis
        return obj
    # sole
    sole = make_ellipsoid(f"ShoeSole{tag}", (0, -0.055, 0.028), (0.062, 0.162, 0.026), M["sole"], segments=28, rings=10)
    place(sole)
    make_box(f"ShoeSoleRim{tag}", (0, -0.062, 0.020), (0.12, 0.305, 0.024), M["sole"], bevel=0.018, segments=3, matrix=root @ Matrix.Translation((0, -0.062, 0.020)))
    # upper heel, mid, toe
    place(make_ellipsoid(f"ShoeHeel{tag}", (0, 0.022, 0.098), (0.056, 0.074, 0.07), M["shoe"], segments=24, rings=12))
    place(make_ellipsoid(f"ShoeMid{tag}", (0, -0.062, 0.082), (0.058, 0.115, 0.062), M["shoe"], segments=24, rings=12))
    place(make_ellipsoid(f"ShoeToe{tag}", (0, -0.155, 0.064), (0.056, 0.072, 0.048), M["shoe"], segments=24, rings=12))
    # tongue + collar
    place(make_box(f"ShoeTongue{tag}", (0, -0.035, 0.125), (0.062, 0.11, 0.022), M["shoe"], bevel=0.012, rot=(math.radians(-18), 0, 0)))
    place(make_ellipsoid(f"ShoeCollar{tag}", (0, 0.025, 0.127), (0.05, 0.058, 0.026), M["shoe"], segments=20, rings=8))
    # white stripes on both sides (3 slanted bars)
    for side in (-1, 1):
        for k in range(3):
            m = root @ Matrix.Translation((side * 0.057, -0.078 + k * 0.036, 0.084)) @ Matrix.Rotation(math.radians(-18), 4, "X") @ Matrix.Diagonal((0.006, 0.016, 0.062, 1.0))
            make_box(f"ShoeStripe{tag}{side}{k}", (0, 0, 0), (1, 1, 1), M["shoe_white"], bevel=0.004, matrix=m)
    # laces
    for k in range(4):
        y = -0.02 - k * 0.04
        z = 0.118 - k * 0.007
        m = root @ Matrix.Translation((0, y, z))
        p1 = Vector((0.027, 0, 0))
        p2 = Vector((-0.027, 0, 0))
        w1 = root @ Vector((0.03, y, z))
        w2 = root @ Vector((-0.03, y, z))
        make_tube(f"ShoeLace{tag}{k}", w1, w2, 0.0035, 0.0035, M["shoe_white"], segments=6)
    # heel tab
    place(make_box(f"ShoeHeelTab{tag}", (0, 0.075, 0.11), (0.04, 0.018, 0.05), M["shoe_white"], bevel=0.006, rot=(math.radians(-8), 0, 0)))
    for obj in bpy.data.objects:
        if obj not in before_objs:
            SHOE_GROUPS[tag].append(obj.name)


build_shoe("L", 0.130, -0.032, 8.0)
build_shoe("R", -0.116, -0.050, -6.0)

# ---------------- torso / tee
TORSO_SECTIONS = [
    (0.975, 0.184, 0.124, 0.0),
    (1.02, 0.19, 0.134, -0.004),
    (1.09, 0.196, 0.14, -0.006),
    (1.18, 0.192, 0.136, -0.002),
    (1.27, 0.197, 0.137, 0.0),
    (1.34, 0.205, 0.137, 0.0),
    (1.385, 0.21, 0.128, 0.0),
    (1.425, 0.183, 0.106, 0.0),
    (1.458, 0.124, 0.083, 0.0),
    (1.485, 0.077, 0.069, 0.0),
]


def torso_rx_ry(z):
    for i in range(len(TORSO_SECTIONS) - 1):
        z0, rx0, ry0, c0 = TORSO_SECTIONS[i]
        z1, rx1, ry1, c1 = TORSO_SECTIONS[i + 1]
        if z <= z1 or i == len(TORSO_SECTIONS) - 2:
            t = max(0.0, min(1.0, (z - z0) / (z1 - z0)))
            t = t * t * (3 - 2 * t)
            return rx0 + (rx1 - rx0) * t, ry0 + (ry1 - ry0) * t, c0 + (c1 - c0) * t
    return TORSO_SECTIONS[-1][1], TORSO_SECTIONS[-1][2], 0.0


def shirt_front_y(x, z):
    rx, ry, cy = torso_rx_ry(z)
    q = max(0.0, 1.0 - (x / rx) ** 2)
    return cy - ry * math.sqrt(q)


make_loft_z("TeeBody", TORSO_SECTIONS, M["shirt"], segments=44, wave=0.008, seed=3)
# collar rib
make_loft_z("TeeCollar", [
    (1.448, 0.072, 0.064, -0.003),
    (1.458, 0.079, 0.07, -0.003),
    (1.477, 0.076, 0.067, -0.003),
], M["shirt"], segments=36)
# tee hem seam
make_loft_z("TeeHem", [
    (0.972, 0.187, 0.127, 0.0),
    (0.982, 0.19, 0.13, 0.0),
    (0.995, 0.188, 0.128, 0.0),
], M["shirt"], segments=40)

# ---------------- Dirtbags script chest print (wrapped on tee front)
def wrap_print_mesh(name, text_obj, cx, cz, scale, offset=0.0045):
    verts = []
    for v in text_obj.data.vertices:
        u = v.co.x * scale + cx
        w = v.co.y * scale + cz
        z = w
        x = u
        y = shirt_front_y(x, z) - offset
        verts.append((x, y, z))
    faces = [tuple(p.vertices) for p in text_obj.data.polygons]
    bpy.data.objects.remove(text_obj, do_unlink=True)
    return make_mesh(name, verts, faces, M["print"], smooth=False, recalc=False)


txt = make_text_mesh("DirtbagsTmp", "Dirtbags", FONT_SCRIPT, 0.118, M["print"])
wrap_print_mesh("TeeWordmark", txt, -0.012, 1.255, 1.0)
# underline swoosh
verts, faces = [], []
N = 28
for i in range(N + 1):
    t = i / N
    x = -0.150 + t * 0.255
    z = 1.196 + math.sin(t * math.pi) * 0.012 + 0.008 * (t - 0.5)
    thick = 0.0075 * math.sin(t * math.pi) ** 0.65 + 0.0018
    verts.append((x, shirt_front_y(x, z + thick) - 0.0048, z + thick))
    verts.append((x, shirt_front_y(x, z - thick) - 0.0048, z - thick))
for i in range(N):
    a = i * 2
    faces.append((a, a + 2, a + 3, a + 1))
make_mesh("TeeSwoosh", verts, faces, M["print"], smooth=True, recalc=False)
# small LB monogram at right of print
lb = make_text_mesh("LBTmp", "LB", FONT_SCRIPT, 0.085, M["print"])
wrap_print_mesh("TeeLB", lb, 0.153, 1.245, 0.62)

# ---------------- arms + sleeves
# left arm extended (+X) holding pistol
L_shoulder = Vector((0.19, 0.0, 1.365))
L_elbow = Vector((0.485, -0.018, 1.335))
L_wrist = Vector((0.675, -0.052, 1.335))
L_arm_points = [Vector((0.30, -0.002, 1.365)), L_elbow, Vector((0.58, -0.036, 1.335)), L_wrist]
make_sweep("LeftArmSkin", L_arm_points, [0.062, 0.05, 0.053, 0.036], M["skin"], sides=20, samples_per_seg=6)
make_ellipsoid("LeftSleeveShoulder", (0.186, 0.0, 1.365), (0.064, 0.07, 0.062), M["shirt"], segments=24, rings=12)
make_sweep("LeftSleeve", [(0.17, 0.0, 1.372), (0.26, -0.002, 1.362), (0.348, -0.004, 1.352)], [0.073, 0.071, 0.066], M["shirt"], sides=24, samples_per_seg=5)
# sleeve hem ring
make_sweep("LeftSleeveHem", [(0.36, -0.004, 1.35), (0.37, -0.004, 1.349)], [0.0675, 0.0675], M["shirt"], sides=24, samples_per_seg=1, cap=False)

# right arm hanging relaxed
R_shoulder = Vector((-0.19, 0.0, 1.365))
R_elbow = Vector((-0.252, -0.012, 1.075))
R_wrist = Vector((-0.225, -0.085, 0.842))
make_sweep("RightArmSkin", [Vector((-0.24, -0.004, 1.24)), R_elbow, Vector((-0.244, -0.045, 0.96)), R_wrist], [0.064, 0.05, 0.05, 0.035], M["skin"], sides=20, samples_per_seg=6)
make_ellipsoid("RightSleeveShoulder", (-0.186, 0.0, 1.365), (0.064, 0.07, 0.062), M["shirt"], segments=24, rings=12)
make_sweep("RightSleeve", [(-0.17, 0.0, 1.372), (-0.218, -0.003, 1.30), (-0.246, -0.006, 1.232)], [0.073, 0.07, 0.064], M["shirt"], sides=24, samples_per_seg=5)
make_sweep("RightSleeveHem", [(-0.249, -0.006, 1.224), (-0.253, -0.007, 1.214)], [0.0655, 0.0655], M["shirt"], sides=24, samples_per_seg=1, cap=False)

# right hand near pocket (thumb showing, palm mostly tucked)
make_ellipsoid("RightHandPalm", (-0.222, -0.105, 0.79), (0.036, 0.026, 0.055), M["skin"], segments=20, rings=10, rot=(0.1, 0.15, 0.05))
make_sweep("RightThumb", [(-0.196, -0.115, 0.815), (-0.178, -0.132, 0.795), (-0.170, -0.128, 0.77)], [0.012, 0.0105, 0.008], M["skin"], sides=12, samples_per_seg=4)
make_ellipsoid("RightFinger1", (-0.201, -0.114, 0.83), (0.013, 0.012, 0.035), M["skin"], segments=12, rings=8, rot=(0.25, 0, 0.1))
# subtle right bicep tattoo ink
make_text_mesh("TattooLettersTmp", "RVL", FONT_SANS, 0.030, M["ink"])
tat = bpy.data.objects["TattooLettersTmp"]
# place on front/outer right bicep facing the camera side
tat.matrix_world = Matrix.Translation((-0.282, -0.035, 1.19)) @ Matrix.Rotation(math.radians(-68), 4, "Z") @ Matrix.Rotation(math.radians(86), 4, "X")
# tattoo: flatten text to a thin patch in Y and wrap? simple thin plane text works
for v in tat.data.vertices:
    pass
# squash depth
tat.scale = (1.0, 0.08, 1.0)

# ---------------- left hand + pistol
GUN_GRIP = Vector((0.752, -0.072, 1.335))
gun_dir = Vector((0.90, -0.43, 0.04)).normalized()
gun_yaw = math.atan2(gun_dir.y, gun_dir.x)
gun_root = Matrix.Translation(GUN_GRIP) @ Matrix.Rotation(gun_yaw, 4, "Z")
# palm wrapping grip
make_ellipsoid("LeftHandPalm", (0.724, -0.056, 1.33), (0.048, 0.034, 0.043), M["skin"], segments=22, rings=12, rot=(0.0, 0.25, -0.15))
# four fingers wrapping around the grip (local gun coordinates: +X barrel, -Y front, +Z up)
for k in range(4):
    z = 1.365 - k * 0.019
    x0, x1 = 0.720, 0.787
    pts = [
        gun_root @ Vector((-0.035, -0.032, (z - GUN_GRIP.z))),
        gun_root @ Vector((0.006, -0.047, (z - GUN_GRIP.z))),
        gun_root @ Vector((0.050, -0.030, (z - GUN_GRIP.z))),
        gun_root @ Vector((0.056, 0.014, (z - GUN_GRIP.z) - 0.005)),
    ]
    pts = [Vector((p.x, p.y, p.z)) for p in pts]
    # override z with direct world z for stacked fingers
    pts = [
        Vector((0.716, -0.086, z)),
        Vector((0.749, -0.104, z - 0.004)),
        Vector((0.780, -0.094, z - 0.008)),
        Vector((0.786, -0.060, z - 0.012)),
    ]
    make_sweep(f"LeftFinger{k}", pts, [0.0125, 0.012, 0.0105, 0.0085], M["skin"], sides=12, samples_per_seg=4)
make_sweep("LeftThumb", [Vector((0.713, -0.043, 1.356)), Vector((0.742, -0.038, 1.382)), Vector((0.772, -0.045, 1.393))], [0.014, 0.0125, 0.0095], M["skin"], sides=12, samples_per_seg=4)

# pistol parts in local coords (origin = grip center, +X barrel, +Y thickness)
def gun_box(name, center, dims, mat, bevel=0.004, rot=(0, 0, 0)):
    local = Matrix.Translation(center) @ Euler(rot, "XYZ").to_matrix().to_4x4()
    return make_box(name, center, dims, mat, bevel=bevel, matrix=gun_root @ local)


gun_box("PistolSlide", (0.062, 0.0, 0.066), (0.205, 0.031, 0.036), M["metal_silver"], 0.006)
gun_box("PistolSlideTop", (0.062, 0.0, 0.086), (0.19, 0.025, 0.008), M["metal_silver"], 0.003)
gun_box("PistolFrame", (0.050, 0.0, 0.041), (0.175, 0.029, 0.026), M["metal_dark"], 0.005)
gun_box("PistolBarrel", (0.125, 0.0, 0.066), (0.105, 0.018, 0.018), M["metal_dark"], 0.004)
gun_box("PistolGrip", (-0.018, 0.0, -0.023), (0.042, 0.036, 0.116), M["metal_dark"], 0.012, rot=(0, math.radians(13), 0))
gun_box("PistolMagBase", (-0.036, 0.0, -0.086), (0.05, 0.039, 0.012), M["metal_dark"], 0.004, rot=(0, math.radians(13), 0))
# trigger guard shape (3 small bars)
gun_box("TriggerGuardFront", (0.060, 0.0, 0.008), (0.009, 0.022, 0.042), M["metal_dark"], 0.003, rot=(0, math.radians(-20), 0))
gun_box("TriggerGuardBottom", (0.022, 0.0, -0.010), (0.08, 0.022, 0.009), M["metal_dark"], 0.003)
gun_box("PistolTrigger", (0.020, 0.0, 0.016), (0.008, 0.012, 0.032), M["metal_dark"], 0.002, rot=(0, math.radians(18), 0))
gun_box("PistolRearSight", (-0.028, 0.0, 0.095), (0.018, 0.026, 0.013), M["metal_dark"], 0.003)
gun_box("PistolFrontSight", (0.142, 0.0, 0.094), (0.012, 0.012, 0.012), M["metal_dark"], 0.002)
gun_box("PistolEjectionPort", (0.075, -0.0165, 0.074), (0.06, 0.004, 0.018), M["metal_dark"], 0.002)
# slide serrations
for k in range(5):
    gun_box(f"PistolSerration{k}", (-0.012 + k * 0.009, 0.0, 0.085), (0.004, 0.03, 0.016), M["metal_silver"], 0.001)

# left wrist smartwatch (faceless black/gold square like the photos)
make_tube("WatchBand", (0.648, -0.036, 1.335), (0.695, -0.047, 1.335), 0.041, 0.039, M["watch_band"], segments=24)
make_box("WatchCase", (0.664, -0.089, 1.342), (0.044, 0.012, 0.046), M["watch_gold"], bevel=0.008)
make_box("WatchScreen", (0.664, -0.097, 1.342), (0.035, 0.006, 0.037), M["watch_glass"], bevel=0.006)
make_box("WatchCrown", (0.689, -0.089, 1.342), (0.012, 0.012, 0.014), M["watch_gold"], bevel=0.004)

# ---------------- neck + head
make_sweep("Neck", [(0.0, 0.012, 1.38), (0.0, 0.010, 1.47), (0.0, 0.008, 1.57)], [0.063, 0.059, 0.058], M["skin"], sides=24, samples_per_seg=5)

# metaball face
def build_metaball(name, elements, mat, resolution=0.0045):
    mb = bpy.data.metaballs.new(name + "MB")
    mb.resolution = resolution
    mb.render_resolution = resolution
    mb.threshold = 0.6
    for co, radii, stiffness in elements:
        e = mb.elements.new(type="ELLIPSOID")
        e.co = co
        e.radius = 0.5
        e.stiffness = stiffness
        # calibrate: with radius .5 & stiffness 2, surface half-extent ~= 0.286 * size
        e.size_x = radii[0] / 0.286
        e.size_y = radii[1] / 0.286
        e.size_z = radii[2] / 0.286
    src = bpy.data.objects.new(name + "_src", mb)
    link(src)
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(src.evaluated_get(deps))
    obj = bpy.data.objects.new(name, me)
    link(obj)
    bpy.data.objects.remove(src, do_unlink=True)
    bpy.data.metaballs.remove(mb)
    me.materials.append(mat)
    set_smooth(obj, True)
    try:
        sub = obj.modifiers.new("Smooth", "SUBSURF")
        sub.levels = 1
        sub.render_levels = 1
    except Exception:
        pass
    return obj


face_elements = [
    ((0.0, 0.012, 1.658), (0.079, 0.092, 0.102), 2.0),   # cranium
    ((0.0, -0.004, 1.588), (0.072, 0.077, 0.062), 1.8),  # jaw
    ((0.0, -0.051, 1.548), (0.037, 0.043, 0.031), 2.0),  # chin
    ((0.049, -0.046, 1.620), (0.023, 0.024, 0.018), 1.2),   # cheekbone L
    ((-0.049, -0.046, 1.620), (0.023, 0.024, 0.018), 1.2),  # cheekbone R
    ((0.045, -0.043, 1.59), (0.021, 0.026, 0.032), 1.2),    # full cheek L
    ((-0.045, -0.043, 1.59), (0.021, 0.026, 0.032), 1.2),   # full cheek R
    ((0.061, -0.020, 1.578), (0.013, 0.026, 0.023), 1.2),   # jaw angle L
    ((-0.061, -0.020, 1.578), (0.013, 0.026, 0.023), 1.2),  # jaw angle R
    ((0.051, -0.040, 1.557), (0.012, 0.024, 0.020), 1.3),   # jawline L
    ((-0.051, -0.040, 1.557), (0.012, 0.024, 0.020), 1.3),  # jawline R
    ((0.0, -0.078, 1.631), (0.0092, 0.017, 0.028), 1.8),  # modest nose bridge
    ((0.0, -0.0895, 1.597), (0.0148, 0.017, 0.013), 2.0), # smaller rounded nose tip
    ((0.0150, -0.086, 1.590), (0.0095, 0.0115, 0.0085), 1.4),  # ala L
    ((-0.0150, -0.086, 1.590), (0.0095, 0.0115, 0.0085), 1.4), # ala R
    ((0.0, -0.068, 1.556), (0.029, 0.024, 0.017), 1.4),  # muzzle/lips
    ((0.0, 0.006, 1.505), (0.057, 0.06, 0.086), 1.8),    # neck blend
    ((0.0, -0.070, 1.686), (0.051, 0.013, 0.010), 0.9),  # brow ridge
]
build_metaball("CousinHead", face_elements, M["skin"], resolution=0.0042)
HEAD_SURFACE = [(v.co.x, v.co.y, v.co.z) for v in bpy.data.objects["CousinHead"].data.vertices if v.co.y < 0.03]


def front_surface_y(x, z):
    best = None
    best_d = 1e9
    for px, py, pz in HEAD_SURFACE:
        d = (px - x) ** 2 + (pz - z) ** 2
        if d < best_d and py < 0.0:
            # prefer the frontmost surface near this x/z cell
            if d < 0.00009:
                if best is None or py < best:
                    best = py
            if d < best_d:
                best_d = d
    if best is not None:
        return best
    # fallback: nearest front vertex weighted
    pts = [p for p in HEAD_SURFACE if p[1] < 0.0]
    pts.sort(key=lambda p: (p[0] - x) ** 2 + (p[2] - z) ** 2)
    return pts[0][1] if pts else None

# ears
for side in (-1, 1):
    make_ellipsoid(f"Ear{side}", (side * 0.084, 0.012, 1.638), (0.016, 0.021, 0.033), M["skin"], segments=18, rings=10, rot=(0.05, 0, side * -0.12))
    make_ellipsoid(f"EarInner{side}", (side * 0.092, 0.004, 1.635), (0.008, 0.012, 0.021), M["skin_dark"], segments=14, rings=8, rot=(0.05, 0, side * -0.12))
# sideburns
for side in (-1, 1):
    make_ellipsoid(f"Sideburn{side}", (side * 0.078, -0.017, 1.675), (0.009, 0.02, 0.036), M["hair_soft"], segments=14, rings=8, rot=(0, 0, side * -0.12))

# eyes (open, brown, relaxed lids)
for side in (-1, 1):
    ex = side * 0.0305
    make_ellipsoid(f"EyeWhite{side}", (ex, -0.0835, 1.6505), (0.0119, 0.0099, 0.0070), M["eye_white"], segments=24, rings=12)
    make_ellipsoid(f"Iris{side}", (ex, -0.093, 1.650), (0.0062, 0.0020, 0.0062), M["iris"], segments=22, rings=8)
    make_ellipsoid(f"Pupil{side}", (ex, -0.095, 1.650), (0.0034, 0.0014, 0.0034), M["pupil"], segments=16, rings=6)
    make_ellipsoid(f"Glint{side}", (ex - side * 0.0015, -0.0963, 1.6522), (0.00105, 0.0006, 0.00105), M["glint"], segments=10, rings=6)
    # almond eyelids: slightly hooded top lid, sharper eye corners
    pts_up = [(side * 0.0148, -0.0835, 1.6576), (side * 0.029, -0.0886, 1.6596), (side * 0.0432, -0.085, 1.6577), (side * 0.0502, -0.0755, 1.6522)]
    make_sweep(f"UpperLid{side}", pts_up, [0.0020, 0.0032, 0.0029, 0.0017], M["skin"], sides=10, samples_per_seg=5)
    pts_crease = [(side * 0.0155, -0.0845, 1.6608), (side * 0.0285, -0.0892, 1.6632), (side * 0.0430, -0.0855, 1.6612), (side * 0.0495, -0.077, 1.6562)]
    make_sweep(f"EyelidCrease{side}", pts_crease, [0.0007, 0.0010, 0.0008, 0.0005], M["skin_dark"], sides=6, samples_per_seg=4)
    pts_lash = [(side * 0.0160, -0.0868, 1.6548), (side * 0.0298, -0.0914, 1.6559), (side * 0.0448, -0.0884, 1.6540)]
    make_sweep(f"LashLine{side}", pts_lash, [0.0008, 0.0013, 0.0008], M["hair"], sides=6, samples_per_seg=4)
    pts_low = [(side * 0.0175, -0.0855, 1.6440), (side * 0.0300, -0.0898, 1.6428), (side * 0.0438, -0.086, 1.6442)]
    make_sweep(f"LowerLid{side}", pts_low, [0.0011, 0.0016, 0.0010], M["skin"], sides=8, samples_per_seg=4)
    # crisp, thick, slightly angled brows sitting close to the eyes
    pts_brow = [
        (side * 0.010, -0.095, 1.6650),
        (side * 0.026, -0.098, 1.6708),
        (side * 0.044, -0.093, 1.6700),
        (side * 0.060, -0.083, 1.6628),
    ]
    make_sweep(f"Brow{side}", pts_brow, [0.0040, 0.0052, 0.0042, 0.0018], M["hair"], sides=12, samples_per_seg=6)
    rnd = random.Random(31 + side)
    for k in range(15):
        t = k / 14
        bx = side * (0.011 + t * 0.046)
        bz = 1.666 + 0.0055 * math.sin(t * math.pi) + (rnd.random() - 0.5) * 0.0022
        by = -0.0965 + t * 0.012
        make_tube(f"BrowHair{side}{k}", (bx - side * 0.0035, by, bz - 0.0012), (bx + side * 0.004, by - 0.0015, bz + 0.0024), 0.0011, 0.0005, M["hair"], segments=5)

# nostrils
for side in (-1, 1):
    make_ellipsoid(f"Nostril{side}", (side * 0.009, -0.0955, 1.582), (0.0034, 0.0022, 0.0022), M["mouth"], segments=10, rings=5)

# lips (medium, natural, slight smile)
make_sweep("UpperLip", [(-0.027, -0.0915, 1.5482), (-0.015, -0.100, 1.5508), (-0.0055, -0.1028, 1.5520), (0.0, -0.1034, 1.5512), (0.0055, -0.1028, 1.5520), (0.015, -0.100, 1.5508), (0.027, -0.0915, 1.5490)], [0.0018, 0.0028, 0.0031, 0.0029, 0.0031, 0.0028, 0.0018], M["lip"], sides=12, samples_per_seg=4)
make_sweep("LowerLip", [(-0.0245, -0.0925, 1.5432), (-0.013, -0.0992, 1.5410), (0.0, -0.1018, 1.5398), (0.013, -0.0992, 1.5410), (0.0245, -0.0925, 1.5435)], [0.0020, 0.0038, 0.0044, 0.0038, 0.0020], M["lip"], sides=12, samples_per_seg=4)
make_sweep("MouthLine", [(-0.028, -0.0915, 1.5472), (-0.015, -0.1000, 1.5460), (0.0, -0.1034, 1.5453), (0.015, -0.1000, 1.5460), (0.028, -0.0915, 1.5480)], [0.0008, 0.0010, 0.0012, 0.0010, 0.0008], M["mouth"], sides=6, samples_per_seg=4)
# philtrum definition
make_sweep("Philtrum", [(0.0, -0.090, 1.569), (0.0, -0.096, 1.560), (0.0, -0.098, 1.556)], [0.0009, 0.0012, 0.0009], M["skin_dark"], sides=6, samples_per_seg=4)

# thin neat mustache
for side in (-1, 1):
    pts_m = [
        (side * 0.0015, -0.1030, 1.5588),
        (side * 0.014, -0.1008, 1.5586),
        (side * 0.028, -0.0938, 1.5548),
        (side * 0.037, -0.0855, 1.5478),
    ]
    make_sweep(f"Mustache{side}", pts_m, [0.0029, 0.0032, 0.0026, 0.0010], M["hair"], sides=10, samples_per_seg=5)
    rnd = random.Random(70 + side)
    for k in range(20):
        t = rnd.random()
        mx = side * (0.004 + t * 0.030)
        mz = 1.5590 - t * 0.0095 + (rnd.random() - 0.5) * 0.0022
        my = -0.1022 + t * 0.0155
        dx = side * (0.003 + rnd.random() * 0.0035)
        make_tube(f"MustacheHair{side}{k}", (mx, my, mz), (mx + dx, my + 0.001, mz - 0.0032 - rnd.random() * 0.002), 0.00095, 0.00045, M["hair"], segments=5)

# chin goatee + jaw stubble grown directly on the sampled face surface
rnd = random.Random(2024)


def hair_on_surface(name, x, z, length, rad0, rad1, mat, drift=0.0, normal_offset=0.0012):
    y0 = front_surface_y(x, z)
    if y0 is None:
        return
    x2 = x + drift
    z2 = z - length
    y2 = front_surface_y(x2, z2)
    if y2 is None:
        y2 = y0 - 0.001
    # keep the tip outside the body surface so hairs never disappear inside the chin
    y2 = min(y2, y0) - normal_offset
    make_tube(name, (x, y0 - normal_offset, z), (x2, y2, z2), rad0, rad1, mat, segments=5)


# soul patch just under the lower lip
for k in range(34):
    x = (rnd.random() - 0.5) * 0.03
    z = 1.529 + rnd.random() * 0.01
    hair_on_surface(f"SoulPatch{k}", x, z, 0.003 + rnd.random() * 0.0022, 0.00095, 0.0004, M["hair"], (rnd.random() - 0.5) * 0.0018)
# trimmed chin goatee: dense, close to the chin, no long drips
for k in range(190):
    t = rnd.random()
    x = (rnd.random() - 0.5) * 0.062
    limit = 0.03 * (0.72 + 0.28 * t)
    if abs(x) > limit:
        continue
    z = 1.508 + t * 0.03
    if z < 1.503:
        continue
    length = 0.0038 + rnd.random() * 0.0042
    hair_on_surface(f"ChinBeard{k}", x, z, length, 0.00115, 0.0005, M["hair"], (rnd.random() - 0.5) * 0.0026 + x * 0.04, 0.0015)
# tiny inner chin shadow hairs at the very bottom of the chin
for k in range(40):
    x = (rnd.random() - 0.5) * 0.04
    z = 1.503 + rnd.random() * 0.012
    hair_on_surface(f"ChinUnder{k}", x, z, 0.0025 + rnd.random() * 0.0025, 0.0009, 0.0004, M["hair_soft"], (rnd.random() - 0.5) * 0.002, 0.001)

# ---------------- curly hair with fade
# fade base cap around top/back/sides (short hair) + full curl base
make_ellipsoid("HairFadeSides", (0.0, 0.034, 1.678), (0.09, 0.086, 0.068), M["hair_soft"], segments=36, rings=18)
make_ellipsoid("HairTopBase", (0.0, 0.02, 1.762), (0.09, 0.098, 0.076), M["hair"], segments=36, rings=18)
for side in (-1, 1):
    make_ellipsoid(f"HairFadeSidePatch{side}", (side * 0.083, 0.022, 1.682), (0.009, 0.034, 0.046), M["hair_soft"], segments=20, rings=10)

# curly rings/arcs joined into one mesh
curl_verts, curl_faces = [], []


def add_curl(center, normal, R, r, arc_deg=320, n_major=11, n_minor=5, spin=0.0, phase=0.0):
    n = Vector(normal).normalized()
    ref = Vector((0, 0, 1)) if abs(n.z) < 0.9 else Vector((1, 0, 0))
    u = n.cross(ref).normalized()
    v = n.cross(u).normalized()
    if spin:
        q = Quaternion(n, spin)
        u = q @ u
        v = q @ v
    arc = math.radians(arc_deg)
    base = len(curl_verts)
    for i in range(n_major + 1):
        a = phase + arc * i / n_major
        circle_c = Vector(center) + u * (math.cos(a) * R) + v * (math.sin(a) * R)
        radial = (u * math.cos(a) + v * math.sin(a)).normalized()
        for j in range(n_minor):
            b = 2 * math.pi * j / n_minor
            pt = circle_c + radial * (math.cos(b) * r) + n * (math.sin(b) * r)
            curl_verts.append(tuple(pt))
    for i in range(n_major):
        a0 = base + i * n_minor
        a1 = base + (i + 1) * n_minor
        for j in range(n_minor):
            jn = (j + 1) % n_minor
            curl_faces.append((a0 + j, a1 + j, a1 + jn, a0 + jn))
    c0 = len(curl_verts)
    curl_verts.append(tuple(Vector(center) + u * (math.cos(phase) * R) + v * (math.sin(phase) * R)))
    c1 = len(curl_verts)
    curl_verts.append(tuple(Vector(center) + u * (math.cos(phase + arc) * R) + v * (math.sin(phase + arc) * R)))
    for j in range(n_minor):
        jn = (j + 1) % n_minor
        curl_faces.append((c0, base + jn, base + j))
        last = base + n_major * n_minor
        curl_faces.append((c1, last + j, last + jn))


rnd = random.Random(13)
HC = Vector((0.0, 0.012, 1.744))
HR = Vector((0.099, 0.108, 0.1))
placed = 0
attempts = 0
while placed < 310 and attempts < 15000:
    attempts += 1
    theta = rnd.random() * 2 * math.pi
    cos_phi = rnd.uniform(-0.38, 1.0)
    sin_phi = math.sqrt(max(0.0, 1 - cos_phi * cos_phi))
    dirv = Vector((sin_phi * math.cos(theta), sin_phi * math.sin(theta), cos_phi))
    expand = 0.95 + rnd.random() * 0.08
    pos = Vector((HC.x + dirv.x * HR.x * expand, HC.y + dirv.y * HR.y * expand, HC.z + dirv.z * HR.z * expand))
    # keep the face open
    if pos.y < -0.03 and pos.z < 1.728 and abs(pos.x) < 0.065:
        continue
    # faded sides/lower back: much shorter, sparser curls
    if pos.z < 1.69:
        if pos.y < 0.02:
            continue
        if rnd.random() < 0.5:
            continue
    normal = Vector((dirv.x / HR.x, dirv.y / HR.y, dirv.z / HR.z)).normalized()
    R = rnd.uniform(0.0065, 0.0115) * expand
    r = rnd.uniform(0.0038, 0.0052)
    if pos.z < 1.70:
        R *= 0.72
        r *= 0.88
    add_curl(pos, normal, R, r, arc_deg=rnd.uniform(170, 330), n_major=9, n_minor=5,
             spin=rnd.random() * math.pi * 2, phase=rnd.random() * math.pi * 2)
    placed += 1
# fluffy top layer
for k in range(70):
    theta = rnd.random() * 2 * math.pi
    rad = rnd.uniform(0.0, 0.084)
    pos = Vector((HC.x + math.cos(theta) * rad, HC.y + 0.015 + math.sin(theta) * rad * 0.85, 1.812 + rnd.uniform(-0.018, 0.024)))
    normal = Vector((math.cos(theta) * 0.4, math.sin(theta) * 0.35, 1.0)).normalized()
    add_curl(pos, normal, rnd.uniform(0.007, 0.0125), rnd.uniform(0.0038, 0.0052),
             arc_deg=rnd.uniform(180, 330), n_major=9, n_minor=5,
             spin=rnd.random() * math.pi * 2, phase=rnd.random() * math.pi * 2)
# fringe curls lower across the forehead hairline
for k in range(26):
    fx = -0.072 + k * (0.144 / 25)
    fz = 1.735 + 0.009 * math.sin(k * 1.9) + rnd.uniform(-0.007, 0.008)
    fy = -0.084 - 0.009 * math.cos((fx / 0.08) * math.pi * 0.5)
    add_curl((fx, fy, fz), (fx * 2.2, -0.7, 0.65), rnd.uniform(0.0075, 0.012), rnd.uniform(0.0038, 0.0051),
             arc_deg=rnd.uniform(180, 310), n_major=9, n_minor=5,
             spin=rnd.random() * 6.28, phase=rnd.random() * 6.28)
# side curls above the ears / temples
for side in (-1, 1):
    for k in range(14):
        add_curl((side * (0.082 + rnd.uniform(-0.007, 0.006)), rnd.uniform(-0.045, 0.035), rnd.uniform(1.662, 1.735)),
                 (side * 0.9, rnd.uniform(-0.3, 0.3), 0.35), rnd.uniform(0.0065, 0.0105), rnd.uniform(0.0036, 0.0048),
                 arc_deg=rnd.uniform(180, 310), n_major=9, n_minor=5,
                 spin=rnd.random() * 6.28, phase=rnd.random() * 6.28)
make_mesh("CousinCurls", curl_verts, curl_faces, M["hair"], smooth=True)
# soft curl clumps to fill gaps between ringlets
rnd2 = random.Random(77)
for k in range(58):
    theta = rnd2.random() * 2 * math.pi
    cos_phi = rnd2.uniform(-0.15, 1.0)
    sin_phi = math.sqrt(max(0.0, 1 - cos_phi * cos_phi))
    dv = Vector((sin_phi * math.cos(theta), sin_phi * math.sin(theta), cos_phi))
    pos = Vector((HC.x + dv.x * HR.x * 0.93, HC.y + dv.y * HR.y * 0.93, HC.z + dv.z * HR.z * 0.93))
    if pos.y < -0.028 and pos.z < 1.735 and abs(pos.x) < 0.065:
        continue
    rr = rnd2.uniform(0.011, 0.017)
    make_ellipsoid(f"HairClump{k}", pos, (rr, rr * rnd2.uniform(0.85, 1.1), rr * rnd2.uniform(0.85, 1.1)), M["hair"], segments=12, rings=8)
for k in range(170):
    side = -1 if k % 2 else 1
    t = rnd.random()
    ang = math.radians(35 + t * 125)
    x = side * (0.083 + 0.008 * math.sin(ang)) * math.sin(ang)
    y = 0.018 + math.cos(ang) * 0.094
    z = 1.60 + rnd.random() * 0.075
    if y < -0.02 and abs(x) < 0.075:
        continue
    make_tube(f"HairFuzz{k}", (x, y, z), (x + side * 0.0025, y + 0.002, z + 0.005), 0.001, 0.0004, M["hair_soft"], segments=4)

# scale the whole head group slightly for better adult proportions
HEAD_PREFIXES = ("CousinHead", "Ear", "Sideburn", "EyeWhite", "Iris", "Pupil", "Glint", "UpperLid",
                 "EyelidCrease", "LashLine", "LowerLid", "Brow", "Nostril", "UpperLip", "LowerLip",
                 "MouthLine", "Philtrum", "Mustache", "Goatee", "ChinBeard", "ChinUnder", "SoulPatch", "JawStubble",
                 "CheekStubble", "Stubble", "HairFadeSides", "HairTopBase", "CousinCurls", "HairFuzz",
                 "HairClump", "HairFadeSidePatch")
bpy.context.view_layer.update()
pivot = Vector((0.0, 0.0, 1.50))
head_mat = (
    Matrix.Translation(pivot)
    @ Matrix.Diagonal((1.105, 1.052, 1.075, 1.0))
    @ Matrix.Translation(-pivot)
)
for obj in list(scene.objects):
    if obj.name.startswith(HEAD_PREFIXES):
        obj.matrix_world = head_mat @ obj.matrix_world.copy()
bpy.context.view_layer.update()

# ---------------- armature rig (17-bone humanoid matching PC487 layout)
BONE_DEFS = [
    ("hips", None, (0.0, 0.0, 0.90), (0.0, 0.0, 1.04)),
    ("spine", "hips", (0.0, 0.0, 1.04), (0.0, 0.0, 1.24)),
    ("chest", "spine", (0.0, 0.0, 1.24), (0.0, 0.0, 1.44)),
    ("neck", "chest", (0.0, 0.008, 1.44), (0.0, 0.008, 1.54)),
    ("head", "neck", (0.0, 0.008, 1.54), (0.0, 0.008, 1.83)),
    ("upperArmL", "chest", (0.19, 0.0, 1.365), (0.485, -0.018, 1.335)),
    ("forearmL", "upperArmL", (0.485, -0.018, 1.335), (0.675, -0.052, 1.335)),
    ("handL", "forearmL", (0.675, -0.052, 1.335), (0.80, -0.075, 1.335)),
    ("upperArmR", "chest", (-0.19, 0.0, 1.365), (-0.252, -0.012, 1.075)),
    ("forearmR", "upperArmR", (-0.252, -0.012, 1.075), (-0.225, -0.085, 0.842)),
    ("handR", "forearmR", (-0.225, -0.085, 0.842), (-0.216, -0.105, 0.72)),
    ("thighL", "hips", (0.092, 0.0, 0.90), (0.118, -0.008, 0.47)),
    ("shinL", "thighL", (0.118, -0.008, 0.47), (0.13, -0.032, 0.095)),
    ("footL", "shinL", (0.13, -0.032, 0.095), (0.13, -0.20, 0.03)),
    ("thighR", "hips", (-0.092, 0.0, 0.90), (-0.108, -0.03, 0.47)),
    ("shinR", "thighR", (-0.108, -0.03, 0.47), (-0.116, -0.05, 0.095)),
    ("footR", "shinR", (-0.116, -0.05, 0.095), (-0.116, -0.22, 0.03)),
]


def build_rig():
    arm_data = bpy.data.armatures.new("CousinPlayerRig")
    arm_obj = bpy.data.objects.new("CousinPlayerRig", arm_data)
    link(arm_obj)
    arm_obj.show_in_front = True
    bpy.context.view_layer.objects.active = arm_obj
    arm_obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    ebones = {}
    for name, parent, head, tail in BONE_DEFS:
        b = arm_data.edit_bones.new(name)
        b.head = Vector(head)
        b.tail = Vector(tail)
        if parent:
            b.parent = ebones[parent]
            b.use_connect = False
        ebones[name] = b
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()

    def torso_weights(z):
        if z <= 1.02:
            return {"hips": 1.0}
        if z < 1.14:
            t = (z - 1.02) / 0.12
            return {"hips": 1 - t, "spine": t}
        if z < 1.24:
            return {"spine": 1.0}
        if z < 1.34:
            t = (z - 1.24) / 0.10
            return {"spine": 1 - t, "chest": t}
        return {"chest": 1.0}

    def arm_left_weights(x):
        if x < 0.42:
            return {"upperArmL": 1.0}
        if x < 0.50:
            t = (x - 0.42) / 0.08
            return {"upperArmL": 1 - t, "forearmL": t}
        if x < 0.63:
            return {"forearmL": 1.0}
        if x < 0.70:
            t = (x - 0.63) / 0.07
            return {"forearmL": 1 - t, "handL": t}
        return {"handL": 1.0}

    def arm_right_weights(z):
        if z >= 1.05:
            return {"upperArmR": 1.0}
        if z >= 0.98:
            t = (1.05 - z) / 0.07
            return {"upperArmR": 1 - t, "forearmR": t}
        if z >= 0.90:
            return {"forearmR": 1.0}
        if z >= 0.84:
            t = (0.90 - z) / 0.06
            return {"forearmR": 1 - t, "handR": t}
        return {"handR": 1.0}

    def leg_weights(z, side):
        thigh, shin, foot = f"thigh{side}", f"shin{side}", f"foot{side}"
        if z >= 0.52:
            return {thigh: 1.0}
        if z >= 0.42:
            t = (0.52 - z) / 0.10
            return {thigh: 1 - t, shin: t}
        if z >= 0.145:
            return {shin: 1.0}
        if z >= 0.085:
            t = (0.145 - z) / 0.06
            return {shin: 1 - t, foot: t}
        return {foot: 1.0}

    def weights_for(name, co):
        if name.startswith(HEAD_PREFIXES):
            return {"head": 1.0}
        if name == "Neck":
            return {"neck": 1.0}
        if name.startswith(("TeeBody", "TeeCollar", "TeeHem", "TeeWordmark", "TeeSwoosh", "TeeLB")):
            return torso_weights(co.z)
        if name.startswith("LeftSleeve"):
            return {"upperArmL": 1.0}
        if name.startswith("RightSleeve"):
            return {"upperArmR": 1.0}
        if name == "LeftArmSkin":
            return arm_left_weights(co.x)
        if name == "RightArmSkin":
            return arm_right_weights(co.z)
        if name.startswith(("LeftHand", "LeftFinger", "LeftThumb", "Pistol", "TriggerGuard")):
            return {"handL": 1.0}
        if name.startswith("Watch"):
            return {"forearmL": 1.0}
        if name.startswith(("RightHand", "RightThumb", "RightFinger")):
            return {"handR": 1.0}
        if name == "TattooLettersTmp":
            return {"upperArmR": 1.0}
        if name in ("JeansHips", "JeansWaistband", "JeanButton") or name.startswith("JeansSideSeam"):
            return {"hips": 1.0}
        if name.startswith(("JeansLegL", "LegSideSeamL", "JeansCuffL")):
            return leg_weights(co.z, "L")
        if name.startswith(("JeansLegR", "LegSideSeamR", "JeansCuffR")):
            return leg_weights(co.z, "R")
        if name in SHOE_GROUPS["L"]:
            return {"footL": 1.0}
        if name in SHOE_GROUPS["R"]:
            return {"footR": 1.0}
        return None

    char_meshes = [o for o in list(scene.objects) if o.type == "MESH"]
    unbound = []
    for obj in char_meshes:
        bpy.context.view_layer.update()
        world = obj.matrix_world.copy()
        assignments = {}
        vertex_weights = {}
        for v in obj.data.vertices:
            p = world @ v.co
            w = weights_for(obj.name, p)
            if w is None:
                unbound.append(obj.name)
                w = {"chest": 1.0}
            total = sum(w.values()) or 1.0
            vertex_weights[v.index] = [(bone, weight / total) for bone, weight in w.items() if weight > 0.0001]
            for bone, _ in vertex_weights[v.index]:
                assignments.setdefault(bone, [])
        for bone in assignments:
            obj.vertex_groups.new(name=bone)
        per_bone_indices = {bone: {} for bone in assignments}
        for idx, entries in vertex_weights.items():
            for bone, wt in entries:
                per_bone_indices[bone].setdefault(round(wt, 5), []).append(idx)
        for bone, weight_groups in per_bone_indices.items():
            vg = obj.vertex_groups[bone]
            for wt, idxs in weight_groups.items():
                vg.add(idxs, wt, "REPLACE")
        mod = obj.modifiers.new("CousinArmature", "ARMATURE")
        mod.object = arm_obj
        mod.use_vertex_groups = True
        obj.parent = arm_obj
        obj.matrix_parent_inverse = Matrix.Identity(4)
    if unbound:
        print("UNBOUND OBJECTS:", sorted(set(unbound))[:60])
    else:
        print("RIGGED:", len(char_meshes), "character meshes, all bound to", arm_obj.name)
    return arm_obj


RIG_OBJECT = build_rig()

# ---------------- studio set
make_box("BackWall", (0, 1.5, 1.5), (7.0, 0.12, 3.4), M["wall"], bevel=0.0, smooth=False)
make_box("Floor", (0, -1.6, -0.06), (8.0, 8.0, 0.12), M["floor"], bevel=0.0, smooth=False)
make_box("Baseboard", (0, 1.42, 0.06), (7.0, 0.04, 0.12), M["art_line"], bevel=0.01)
# plaster wall texture bump via noise already in material
# arch wall art behind (left side)
make_box("ArchPanel", (-0.50, 1.425, 1.14), (0.56, 0.03, 0.86), M["art_arch"], bevel=0.0, smooth=False)
make_ellipsoid("ArchTop", (-0.50, 1.425, 1.57), (0.28, 0.016, 0.28), M["art_arch"], segments=40, rings=12)
make_ellipsoid("ArchTopInset", (-0.50, 1.405, 1.57), (0.235, 0.01, 0.235), M["art_arch"], segments=40, rings=10)
# wavy botanical line art on the arch
art_pts_main = [(-0.50, 1.402, 0.78), (-0.48, 1.398, 0.96), (-0.52, 1.397, 1.15), (-0.48, 1.398, 1.34), (-0.51, 1.4, 1.56)]
make_sweep("ArtStem", art_pts_main, [0.005, 0.006, 0.006, 0.005, 0.004], M["art_line"], sides=8, samples_per_seg=8)
for i, (lx, lz, ang) in enumerate([(-0.58, 0.92, 0.6), (-0.41, 0.98, -0.55), (-0.60, 1.10, 0.5), (-0.40, 1.18, -0.52), (-0.58, 1.28, 0.65), (-0.43, 1.38, -0.5), (-0.54, 1.48, 0.3)]):
    dx = math.cos(ang) * 0.15
    dz = math.sin(ang) * 0.15
    make_sweep(f"ArtLeaf{i}", [(lx, 1.395, lz), (lx + dx * 0.55, 1.392, lz + dz * 0.55 + 0.02), (lx + dx, 1.395, lz + dz)], [0.006, 0.012, 0.003], M["art_line"], sides=8, samples_per_seg=6)
# a potted plant silhouette at left edge for depth
make_tube("PlantPot", (1.55, 1.12, 0.0), (1.55, 1.12, 0.42), 0.19, 0.24, M["pot"], segments=24)
for k in range(9):
    a = k * 0.7
    bx = 1.55 + math.cos(a) * 0.12
    by = 1.12 + math.sin(a) * 0.12
    tip = (1.55 + math.cos(a) * rnd.uniform(0.35, 0.6), 1.12 + math.sin(a) * rnd.uniform(0.25, 0.45), 0.75 + rnd.random() * 0.75)
    make_sweep(f"PlantStem{k}", [(bx, by, 0.4), ((bx + tip[0]) / 2, (by + tip[1]) / 2, (0.4 + tip[2]) / 2 + 0.08), tip], [0.018, 0.013, 0.006], M["leaf2"], sides=8, samples_per_seg=5)
    make_ellipsoid(f"PlantLeafA{k}", ((bx + tip[0]) / 2, (by + tip[1]) / 2 - 0.06, tip[2] - 0.05), (0.12, 0.035, 0.19), M["leaf"] if k % 2 else M["leaf2"], segments=16, rings=8, rot=(0.5, rnd.random(), a * 0.6))
    make_ellipsoid(f"PlantLeafB{k}", (tip[0] - 0.05, tip[1] - 0.04, tip[2] + 0.03), (0.10, 0.03, 0.16), M["leaf"], segments=16, rings=8, rot=(0.7, rnd.random(), a + 0.5))

# ------------------------------------------------------------------ lights + cameras + render settings
world = bpy.data.worlds.new("CousinStudioWorld")
scene.world = world
world.use_nodes = True
wn = world.node_tree
bg = wn.nodes.get("Background")
bg.inputs["Color"].default_value = srgb(224, 214, 198)
bg.inputs["Strength"].default_value = 0.24


def add_area(name, loc, target, size, energy, color=(1, 1, 1), shape="DISK"):
    data = bpy.data.lights.new(name, "AREA")
    data.energy = energy
    data.shape = shape
    data.size = size
    data.color = color
    obj = bpy.data.objects.new(name, data)
    link(obj)
    obj.location = loc
    obj.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return obj


add_area("KeyLight", (-2.0, -2.8, 2.7), (0.0, 0.0, 1.45), 2.0, 145, (1.0, 0.94, 0.86))
add_area("FillLight", (1.7, -2.6, 1.9), (0.0, 0.0, 1.35), 2.2, 46, (0.78, 0.86, 1.0))
add_area("RimLight", (0.4, 0.9, 2.7), (0.0, 0.05, 1.6), 1.2, 92, (1.0, 0.86, 0.68))
add_area("BackWallWash", (-0.8, 0.6, 2.6), (-0.8, 1.45, 1.2), 1.8, 42, (1.0, 0.88, 0.72))

cam_data = bpy.data.cameras.new("CousinCamera")
cam = bpy.data.objects.new("CousinCamera", cam_data)
link(cam)
scene.camera = cam

scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 24
scene.cycles.use_denoising = True
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.05
scene.cycles.adaptive_min_samples = 6
scene.cycles.max_bounces = 4
scene.cycles.diffuse_bounces = 2
scene.cycles.glossy_bounces = 3
scene.cycles.transmission_bounces = 2
scene.cycles.transparent_max_bounces = 4
try:
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
except Exception:
    pass
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.render.film_transparent = False
scene.view_settings.view_transform = "AgX"
try:
    scene.view_settings.look = "Medium High Contrast"
except Exception:
    pass
scene.view_settings.exposure = 0.08
scene.render.use_persistent_data = True


def aim_camera(loc, target, lens=70, fstop=3.2, res=(900, 1100), samples=24):
    cam.location = loc
    direction = Vector(target) - Vector(loc)
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = lens
    cam.data.dof.use_dof = True
    cam.data.dof.focus_distance = direction.length
    cam.data.dof.aperture_fstop = fstop
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.cycles.samples = samples


def render(name, loc, target, lens=70, fstop=3.2, res=(900, 1100), samples=24):
    aim_camera(loc, target, lens, fstop, res, samples)
    scene.render.filepath = os.path.join(OUT_DIR, name)
    t = time.time()
    bpy.ops.render.render(write_still=True)
    print(f"RENDERED {name} in {time.time() - t:.1f}s")


def export_character_glb():
    import json
    out_models = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "assets", "models"))
    os.makedirs(out_models, exist_ok=True)
    path = os.path.join(out_models, "cousin_player.glb")
    meta_path = os.path.join(out_models, "cousin_player.meta.json")

    def is_pistol(name):
        return name.startswith(("Pistol", "TriggerGuard"))

    def is_hair(name):
        return name.startswith((
            "Hair", "CousinCurls", "Brow", "Mustache", "Goatee", "ChinBeard", "ChinUnder",
            "SoulPatch", "JawStubble", "CheekStubble", "Stubble", "Sideburn", "LashLine",
        ))

    def is_body(name):
        return name.startswith((
            "CousinHead", "Ear", "EyeWhite", "Iris", "Pupil", "Glint", "UpperLid", "EyelidCrease",
            "LowerLid", "Nostril", "UpperLip", "LowerLip", "MouthLine", "Philtrum", "Neck",
            "LeftArmSkin", "RightArmSkin", "LeftHand", "LeftFinger", "LeftThumb", "RightHand",
            "RightThumb", "RightFinger", "Watch", "TattooLettersTmp",
        ))

    def group_for(name):
        if is_pistol(name):
            return "Cousin_Pistol"
        if is_hair(name):
            return "Cousin_Hair"
        if is_body(name):
            return "Cousin_Body"
        return "Cousin_Clothes"

    char_meshes = [o for o in list(scene.objects) if o.type == "MESH" and o.parent == RIG_OBJECT]
    groups = {"Cousin_Body": [], "Cousin_Clothes": [], "Cousin_Hair": [], "Cousin_Pistol": []}
    for obj in char_meshes:
        groups[group_for(obj.name)].append(obj)
    print("CONSOLIDATE GROUPS:", {k: len(v) for k, v in groups.items()})

    def activate(obj, selected=None):
        for o in bpy.context.scene.objects:
            try:
                o.select_set(False)
            except Exception:
                pass
        if selected:
            for o in selected:
                o.select_set(True)
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj

    # -------- A-pose: pose the armature, bake deformation into every character mesh, apply pose as rest
    bpy.context.view_layer.update()
    activate(RIG_OBJECT)
    bpy.ops.object.mode_set(mode="POSE")

    def aim_pose_bone(name, target_dir):
        bpy.context.view_layer.update()
        pb = RIG_OBJECT.pose.bones[name]
        current = (pb.tail - pb.head)
        if current.length < 1e-6:
            return
        target = Vector(target_dir).normalized()
        q = current.normalized().rotation_difference(target)
        head = pb.head.copy()
        pb.matrix = Matrix.Translation(head) @ q.to_matrix().to_4x4() @ Matrix.Translation(-head) @ pb.matrix
        bpy.context.view_layer.update()

    # relaxed A-pose: arms down, slightly out and slightly bent, hands relaxed at the sides
    aim_pose_bone("upperArmL", (0.32, -0.02, -0.947))
    aim_pose_bone("forearmL", (0.12, -0.14, -0.983))
    aim_pose_bone("handL", (0.05, -0.16, -0.986))
    aim_pose_bone("upperArmR", (-0.32, -0.02, -0.947))
    aim_pose_bone("forearmR", (-0.12, -0.14, -0.983))
    aim_pose_bone("handR", (-0.05, -0.16, -0.986))
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()

    # bake current pose by applying the armature modifier on every character mesh
    for obj in char_meshes:
        for mod in list(obj.modifiers):
            if mod.type != "ARMATURE":
                activate(obj)
                try:
                    bpy.ops.object.modifier_apply(modifier=mod.name)
                except Exception as exc:
                    print("modifier apply skip", obj.name, exc)
        for mod in list(obj.modifiers):
            if mod.type == "ARMATURE":
                activate(obj)
                try:
                    bpy.ops.object.modifier_apply(modifier=mod.name)
                except Exception as exc:
                    print("armature bake skip", obj.name, exc)
                    obj.modifiers.remove(mod)
        if obj.parent:
            activate(obj)
            bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
        activate(obj)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # make the A-pose the new rest pose of the armature
    bpy.context.view_layer.update()
    activate(RIG_OBJECT)
    bpy.ops.object.mode_set(mode="POSE")
    try:
        bpy.ops.pose.armature_apply(selected=False)
    except Exception as exc:
        print("armature_apply failed", exc)
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()
    for pb in RIG_OBJECT.pose.bones:
        pb.location = (0.0, 0.0, 0.0)
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()

    # -------- join, decimate, merge to 2 skinned meshes
    targets = {"Cousin_Body": 8500, "Cousin_Clothes": 7000, "Cousin_Hair": 10000, "Cousin_Pistol": 1000}
    group_objs = {}

    for group_name, objs in groups.items():
        if not objs:
            continue
        activate(objs[0], objs)
        bpy.ops.object.join()
        merged = bpy.context.view_layer.objects.active
        merged.name = group_name
        merged.data.name = group_name
        try:
            activate(merged)
            bpy.ops.object.material_slot_remove_unused()
        except Exception:
            pass
        merged.data.calc_loop_triangles()
        before_tris = len(merged.data.loop_triangles)
        target = targets[group_name]
        if before_tris > target:
            ratio = max(0.02, target / before_tris)
            activate(merged)
            dec = merged.modifiers.new("GameDecimate", "DECIMATE")
            dec.decimate_type = "COLLAPSE"
            dec.ratio = ratio
            dec.use_collapse_triangulate = True
            try:
                bpy.ops.object.modifier_apply(modifier=dec.name)
            except Exception as exc:
                print("decimate failed", group_name, exc)
        merged.data.calc_loop_triangles()
        print("MERGED", group_name, before_tris, "->", len(merged.data.loop_triangles), "tris")
        group_objs[group_name] = merged

    # join Body + Clothes + Hair into one Character mesh
    parts = [group_objs[k] for k in ("Cousin_Body", "Cousin_Clothes", "Cousin_Hair") if k in group_objs]
    character = parts[0]
    if len(parts) > 1:
        activate(character, parts)
        bpy.ops.object.join()
        character = bpy.context.view_layer.objects.active
    character.name = "Cousin_Character"
    character.data.name = "Cousin_Character"
    pistol = group_objs.get("Cousin_Pistol")
    if pistol:
        pistol.name = "Cousin_Pistol"
        pistol.data.name = "Cousin_Pistol"

    # -------- bake material colors into COLOR_0 vertex colors and collapse to 1 material per mesh
    def bake_vertex_colors(obj, mat_name, roughness, metallic):
        mesh = obj.data
        source_mats = list(mesh.materials)
        palette = []
        for mat in source_mats:
            base = (0.65, 0.65, 0.65, 1.0)
            try:
                bsdf = mat.node_tree.nodes.get("Principled BSDF")
                if bsdf and "Base Color" in bsdf.inputs:
                    base = tuple(bsdf.inputs["Base Color"].default_value)
            except Exception:
                pass
            palette.append(base)
        attr = mesh.color_attributes.new(name="Col", type="FLOAT_COLOR", domain="CORNER")
        for poly in mesh.polygons:
            mi = min(max(0, poly.material_index), len(palette) - 1) if palette else 0
            c = palette[mi] if palette else (0.65, 0.65, 0.65, 1.0)
            for li in poly.loop_indices:
                attr.data[li].color = (c[0], c[1], c[2], 1.0)
        try:
            mesh.color_attributes.active_color_name = "Col"
            mesh.color_attributes.render_color_index = list(mesh.color_attributes.keys()).index("Col")
        except Exception:
            pass
        new_mat = bpy.data.materials.new(mat_name)
        new_mat.use_nodes = True
        nt = new_mat.node_tree
        bsdf = nt.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        try:
            bsdf.inputs["Coat Weight"].default_value = 0.0
        except Exception:
            pass
        vc = nt.nodes.new("ShaderNodeVertexColor")
        vc.layer_name = "Col"
        nt.links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])
        mesh.materials.clear()
        mesh.materials.append(new_mat)
        for p in mesh.polygons:
            p.material_index = 0
            p.use_smooth = True
        mesh.update()
        return len(palette)

    mat_counts = {}
    mat_counts["Cousin_Character"] = bake_vertex_colors(character, "Cousin_CharacterMat", 0.64, 0.04)
    if pistol:
        mat_counts["Cousin_Pistol"] = bake_vertex_colors(pistol, "Cousin_PistolMat", 0.4, 0.35)

    # parent + armature modifier
    for obj in [character] + ([pistol] if pistol else []):
        obj.parent = RIG_OBJECT
        obj.matrix_parent_inverse = Matrix.Identity(4)
        mod = obj.modifiers.new("CousinArmature", "ARMATURE")
        mod.object = RIG_OBJECT
        mod.use_vertex_groups = True
        obj.data.calc_loop_triangles()
    results = {}
    for obj in [character] + ([pistol] if pistol else []):
        results[obj.name] = {
            "tris": len(obj.data.loop_triangles),
            "material_slots": len(obj.data.materials),
            "source_materials_baked": mat_counts.get(obj.name, 0),
        }
    print("FINAL MESHES:", results)

    bpy.context.view_layer.update()
    try:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(SCRIPT_DIR, "cousin_player_game.blend"))
    except Exception as exc:
        print("game blend save failed", exc)

    for obj in scene.objects:
        obj.select_set(False)
    RIG_OBJECT.select_set(True)
    for obj in [character] + ([pistol] if pistol else []):
        obj.select_set(True)
    bpy.context.view_layer.objects.active = RIG_OBJECT
    bpy.context.view_layer.update()
    kwargs = dict(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=False,
        export_yup=True,
        export_skins=True,
        export_animations=False,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_texcoords=False,
        export_vertex_color="ACTIVE",
        export_active_vertex_color_when_no_material=True,
        export_all_vertex_colors=False,
    )
    try:
        bpy.ops.export_scene.gltf(**kwargs)
    except TypeError as exc:
        print("glTF export fallback:", exc)
        for k in ("export_texcoords", "export_all_vertex_colors", "export_vertex_color", "export_active_vertex_color_when_no_material"):
            kwargs.pop(k, None)
        bpy.ops.export_scene.gltf(**kwargs)

    meta = {
        "source": "pc487/blender/cousin_player.py",
        "meshes": results,
        "total_tris": sum(v["tris"] for v in results.values()),
        "bones": [b.name for b in RIG_OBJECT.data.bones],
        "rest_pose": "A-pose",
        "skeleton": "CousinPlayerRig",
        "materials": "1 vertex-colored material per mesh (COLOR_0)",
    }
    with open(meta_path, "w", encoding="utf-8") as fh:
        json.dump(meta, fh, indent=2)
    print("EXPORTED", path, "total tris", meta["total_tris"])
    print("EXPORTED", meta_path)


args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
preview = "--preview" in args
if "--save" in args:
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(SCRIPT_DIR, "cousin_player.blend"))

if "--export-glb" in args:
    export_character_glb()
elif "--rig-check" in args:
    print("RIG CHECK:", RIG_OBJECT.name, len(RIG_OBJECT.data.bones), "bones")
elif preview:
    render("preview_portrait.png", (-0.34, -1.42, 1.66), (0.0, 0.0, 1.64), lens=74, fstop=3.0, res=(520, 650), samples=8)
    render("preview_full.png", (-1.25, -4.25, 1.26), (0.05, -0.02, 1.0), lens=55, fstop=4.0, res=(520, 650), samples=8)
elif "--portrait" in args:
    render("cousin_portrait.png", (-0.34, -1.42, 1.66), (0.0, 0.0, 1.64), lens=74, fstop=2.8, res=(760, 950), samples=18)
elif "--full" in args:
    render("cousin_fullbody.png", (-1.25, -4.25, 1.26), (0.05, -0.02, 1.0), lens=55, fstop=4.0, res=(760, 950), samples=18)
elif "--all" in args or not args:
    render("cousin_portrait.png", (-0.34, -1.42, 1.66), (0.0, 0.0, 1.64), lens=74, fstop=2.8, res=(760, 950), samples=18)
    render("cousin_fullbody.png", (-1.25, -4.25, 1.26), (0.05, -0.02, 1.0), lens=55, fstop=4.0, res=(760, 950), samples=18)
print("DONE")