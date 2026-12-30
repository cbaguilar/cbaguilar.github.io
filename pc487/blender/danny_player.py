"""Danny — stylized PC487 player character built from code.

Likeness cues from the reference photos: warm light-medium tan skin, oval face with
full cheeks and a defined, tapered jaw/chin, thick dark straight-ish brows, open brown
almond eyes, medium straight nose with a rounded tip (not oversized), medium lips, thin
dark mustache, light chin/jaw scruff, short thick dark textured crop with a heavy fringe
and faded sides, athletic/stocky medium build.

Iconic outfit: the neon lime-green "alien" hooded fleece onesie (worn hood-up with two
springy alien antennae and bulb tips on the crown, cream zipper, charcoal tee peeking
through the V, black sunglasses hanging from the zip, black square watch on the left wrist) and his washed-black canvas backpack with brown leather
patches / zipper pulls.  The backpack lives in the hideable handL prop slot, named
`Danny_Pistol` to match the PC487 two-mesh export convention (no firearm is in the
reference photos).

Run headless (Blender 5.3, Cycles CPU):
  ~/.local/bin/blender -b --python pc487/blender/danny_player.py -- --preview
  ~/.local/bin/blender -b --python pc487/blender/danny_player.py -- --portrait
  ~/.local/bin/blender -b --python pc487/blender/danny_player.py -- --full
  ~/.local/bin/blender -b --python pc487/blender/danny_player.py -- --all
  ~/.local/bin/blender -b --python pc487/blender/danny_player.py -- --export-glb
"""
import json
import math
import os
import random
import struct
import sys
import time

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree

NAME = "danny"
CAP = "Danny"
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(SCRIPT_DIR, "renders", NAME)
MODELS_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "assets", "models"))
HIGH_BLEND = os.path.join(SCRIPT_DIR, f"{NAME}_player.blend")
GAME_BLEND = os.path.join(SCRIPT_DIR, f"{NAME}_player_game.blend")
GLB_PATH = os.path.join(MODELS_DIR, f"{NAME}_player.glb")
META_PATH = os.path.join(MODELS_DIR, f"{NAME}_player.meta.json")
GAME_COLORS = {}   # material name -> linear RGBA used for baked vertex colors
CHAR_OBJS = []     # every mesh that belongs to the character (pre-rig)
RIG_OBJS = {}      # filled by rig setup
FONT_SCRIPT = "/usr/share/fonts/opentype/urw-base35/Z003-MediumItalic.otf"


# ------------------------------------------------------------------ generic helpers

def srgb(r, g, b, a=1.0):
    def c(v):
        v = v / 255.0
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (c(r), c(g), c(b), a)


def linear(c):
    return srgb(c[0], c[1], c[2])


def make_mat(name, base, metallic=0.0, rough=0.5, coat=0.0, coat_rough=0.04,
             emission=None, emission_strength=0.0, subsurface=0.0,
             subsurface_radius=(1.0, 0.35, 0.2), subsurface_scale=0.05,
             noise=None, sheen=0.0, alpha=1.0, game_color=None):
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
        # (feature scale, detail, bump strength, bump distance, secondary color or None)
        nscale, ndetail, nstrength, ndist, color_b = noise
        tc = nt.nodes.new("ShaderNodeTexCoord")
        nn = nt.nodes.new("ShaderNodeTexNoise")
        nn.inputs["Scale"].default_value = nscale
        nn.inputs["Detail"].default_value = ndetail
        nn.inputs["Roughness"].default_value = 0.62
        nt.links.new(tc.outputs["Object"], nn.inputs["Vector"])
        if color_b is not None:
            mix = nt.nodes.new("ShaderNodeMixRGB")
            mix.blend_type = "MIX"
            mix.inputs["Color1"].default_value = base
            mix.inputs["Color2"].default_value = color_b
            ramp = nt.nodes.new("ShaderNodeValToRGB")
            ramp.color_ramp.elements[0].position = 0.36
            ramp.color_ramp.elements[1].position = 0.68
            nt.links.new(nn.outputs["Fac"], ramp.inputs["Fac"])
            nt.links.new(ramp.outputs["Color"], mix.inputs["Fac"])
            nt.links.new(mix.outputs["Color"], bsdf.inputs["Base Color"])
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = nstrength
        bump.inputs["Distance"].default_value = ndist
        nt.links.new(nn.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    # linear vertex-color fallback used by the compact game export
    gc = game_color if game_color is not None else base
    if len(gc) == 3:
        gc = (gc[0], gc[1], gc[2], 1.0)
    GAME_COLORS[name] = tuple(gc)
    return mat


ACTIVE_COL = None


def link(obj, col=None):
    (col or ACTIVE_COL or bpy.context.scene.collection).objects.link(obj)
    return obj


def track(obj, character=True):
    if character and obj is not None and obj.type == "MESH":
        CHAR_OBJS.append(obj)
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
        wn = obj.modifiers.new("WeightedNormal", "WEIGHTED_NORMAL")
        wn.keep_sharp = True
        wn.weight = 50
    except Exception:
        pass
    set_smooth(obj, True)


def make_mesh(name, verts, faces, mats, face_mat=None, smooth=True, bevel=0.0,
              bevel_segments=2, recalc=True, char=True):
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
    if char:
        track(obj)
    return obj


def make_box(name, center, dims, mat, bevel=0.0, rot=(0, 0, 0), segments=2,
             smooth=True, matrix=None, char=True):
    hx, hy, hz = dims[0] / 2, dims[1] / 2, dims[2] / 2
    verts = [(-hx, -hy, -hz), (hx, -hy, -hz), (hx, hy, -hz), (-hx, hy, -hz),
             (-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz)]
    faces = [(4, 5, 6, 7), (0, 3, 2, 1), (1, 2, 6, 5),
             (0, 4, 7, 3), (3, 7, 6, 2), (0, 1, 5, 4)]
    obj = make_mesh(name, verts, faces, mat, smooth=smooth, bevel=bevel,
                    bevel_segments=segments, recalc=False, char=char)
    if matrix is not None:
        obj.matrix_world = matrix
    else:
        obj.location = center
        obj.rotation_euler = rot
    return obj


def make_tube(name, p1, p2, r1, r2, mat, segments=10, char=True):
    p1, p2 = Vector(p1), Vector(p2)
    vec = p2 - p1
    length = vec.length
    if length < 1e-5:
        return None
    verts, faces = [], []
    for k, (t, r) in enumerate(((0, r1), (1, r2))):
        for i in range(segments):
            a = 2 * math.pi * i / segments
            verts.append((math.cos(a) * r, math.sin(a) * r, t * length))
    for i in range(segments):
        j = (i + 1) % segments
        faces.append((i, j, segments + j, segments + i))
    faces.append(tuple(range(segments - 1, -1, -1)))
    faces.append(tuple(range(segments, segments * 2)))
    obj = make_mesh(name, verts, faces, mat, smooth=True, char=char)
    obj.matrix_world = Matrix.Translation(p1) @ vec.to_track_quat("Z", "Y").to_matrix().to_4x4()
    return obj


def make_ellipsoid(name, center, radii, mat, segments=24, rings=14, rot=(0, 0, 0),
                   matrix=None, char=True):
    verts, faces = [], []
    for r in range(1, rings):
        phi = math.pi * r / rings
        y = math.cos(phi)
        sp = math.sin(phi)
        for s in range(segments):
            th = 2 * math.pi * s / segments
            verts.append((radii[0] * sp * math.cos(th), radii[1] * y, radii[2] * sp * math.sin(th)))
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
    obj = make_mesh(name, verts, faces, mat, smooth=True, char=char)
    if matrix is not None:
        obj.matrix_world = matrix
    else:
        obj.location = center
        obj.rotation_euler = rot
    return obj


def make_oriented_ellipsoid(name, center, radii_xyz, mat, axes, segments=20, rings=12, char=True):
    """axes = (x_axis, y_axis, z_axis) world vectors for local X/Y/Z."""
    ax, ay, az = [Vector(a).normalized() for a in axes]
    m = Matrix.Identity(4)
    for i in range(3):
        m[i][0] = ax[i]
        m[i][1] = ay[i]
        m[i][2] = az[i]
        m[i][3] = center[i]
    return make_ellipsoid(name, (0, 0, 0), radii_xyz, mat, segments, rings, matrix=m, char=char)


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
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(pts[-1])
    return out


def make_sweep(name, points, radii, mat, sides=16, samples_per_seg=5, cap=True, char=True):
    centers = catmull_chain(points, samples_per_seg)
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
    return make_mesh(name, verts, faces, mat, smooth=True, char=char)


def make_loft_z(name, sections, mat, segments=36, smooth=True, close_bottom=True,
                close_top=True, char=True):
    """sections: list of (z, rx, ry, cy)."""
    verts, faces = [], []
    for z, rx, ry, cy in sections:
        for s in range(segments):
            a = 2 * math.pi * s / segments
            verts.append((math.cos(a) * rx, cy + math.sin(a) * ry, z))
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
    return make_mesh(name, verts, faces, mat, smooth=smooth, char=char)


def make_closed_ring(name, pts, radius, mat, sides=12, scale_xy=(1.0, 1.0), char=True):
    centers = [Vector(p) for p in pts]
    n = len(centers)
    verts, faces = [], []
    zup = Vector((0, 0, 1))
    for k, c in enumerate(centers):
        tan = (centers[(k + 1) % n] - centers[(k - 1) % n]).normalized()
        ref = Vector((0, 1, 0)) if abs(tan.dot(Vector((0, 1, 0)))) < 0.9 else zup
        u = tan.cross(ref).normalized()
        v = tan.cross(u).normalized()
        for s in range(sides):
            a = 2 * math.pi * s / sides
            verts.append(c + u * (math.cos(a) * radius * scale_xy[0]) + v * (math.sin(a) * radius * scale_xy[1]))
    for k in range(n):
        a = k * sides
        b = ((k + 1) % n) * sides
        for s in range(sides):
            sn = (s + 1) % sides
            faces.append((a + s, a + sn, b + sn, b + s))
    return make_mesh(name, verts, faces, mat, smooth=True, char=char)


def make_ribbed_cuff(name, p1, p2, radius, mat, ribs=9, depth=0.0038, sides=36, char=True):
    """Ribbed elastic cuff aligned along p1 -> p2."""
    p1, p2 = Vector(p1), Vector(p2)
    axis = (p2 - p1)
    L = axis.length
    axis.normalize()
    ref = Vector((0, 0, 1)) if abs(axis.z) < 0.85 else Vector((0, 1, 0))
    u = axis.cross(ref).normalized()
    v = axis.cross(u).normalized()
    rings = ribs * 2 + 1
    verts, faces = [], []
    for ir in range(rings):
        t = ir / (rings - 1)
        radial = radius + depth * math.cos(t * ribs * 2 * math.pi)
        # slightly narrower at the opening ends
        if ir == 0 or ir == rings - 1:
            radial -= depth * 0.6
        c = p1 + axis * (L * t)
        for s in range(sides):
            a = 2 * math.pi * s / sides
            verts.append(c + u * (math.cos(a) * radial) + v * (math.sin(a) * radial))
    for ir in range(rings - 1):
        a = ir * sides
        b = (ir + 1) * sides
        for s in range(sides):
            sn = (s + 1) % sides
            faces.append((a + s, a + sn, b + sn, b + s))
    # end caps (fan)
    c0 = len(verts); verts.append(p1)
    c1 = len(verts); verts.append(p2)
    last = (rings - 1) * sides
    for s in range(sides):
        sn = (s + 1) % sides
        faces.append((c0, sn, s))
        faces.append((c1, last + s, last + sn))
    return make_mesh(name, verts, faces, mat, smooth=True, char=char)


def make_ribbed_band_z(name, z0, z1, rx, ry, cy, mat, ribs=32, depth=0.0035, sides=96,
                       rows=5, char=True):
    verts, faces = [], []
    for ir in range(rows):
        t = ir / (rows - 1)
        z = z0 + (z1 - z0) * t
        taper = 1.0 - 0.02 * (abs(t - 0.5) * 2) ** 2
        for s in range(sides):
            a = 2 * math.pi * s / sides
            rr = 1.0 + (depth / max(rx, 1e-4)) * math.cos(a * ribs) * taper
            verts.append((math.cos(a) * rx * rr, cy + math.sin(a) * ry * rr, z))
    for ir in range(rows - 1):
        a = ir * sides
        b = (ir + 1) * sides
        for s in range(sides):
            sn = (s + 1) % sides
            faces.append((a + s, a + sn, b + sn, b + s))
    return make_mesh(name, verts, faces, mat, smooth=True, char=char)


def make_remesh_union(name, parts, mat, voxel=0.0027, smooth_iters=6, char=True, matrix=None):
    """Union a list of ellipsoids via voxel remesh + smooth; parts=(center, radii, rot)."""
    objs = []
    for i, (co, rad, rot) in enumerate(parts):
        if isinstance(rot, (int, float)):
            rot = (rot, rot, rot)
        objs.append(make_ellipsoid(f"{name}_p{i}", co, rad, mat, segments=20, rings=12, rot=rot, char=False))
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    obj.data.name = name
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    try:
        bpy.ops.object.material_slot_remove_unused()
    except Exception:
        pass
    m = obj.modifiers.new("VoxelRemesh", "REMESH")
    m.mode = "VOXEL"
    m.voxel_size = voxel
    m.use_smooth_shade = True
    m.adaptivity = 0.0
    bpy.ops.object.modifier_apply(modifier=m.name)
    if smooth_iters > 0:
        m = obj.modifiers.new("BlendSmooth", "SMOOTH")
        m.factor = 0.55
        m.iterations = smooth_iters
        bpy.ops.object.modifier_apply(modifier=m.name)
    if matrix is not None:
        obj.matrix_world = matrix
    set_smooth(obj, True)
    if char:
        track(obj)
    return obj


def make_arch_panel(name, cx, front_y, z_bottom, z_spring, half_w, mat, depth=0.025,
                    bevel=0.008, seg=28, char=False):
    outline = [(-half_w, z_bottom), (half_w, z_bottom), (half_w, z_spring)]
    for k in range(1, seg):
        a = math.pi * k / seg
        outline.append((half_w * math.cos(a), z_spring + half_w * math.sin(a)))
    outline.append((-half_w, z_spring))
    n = len(outline)
    verts = [(cx + x, front_y, z) for x, z in outline] + [(cx + x, front_y + depth, z) for x, z in outline]
    faces = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, n + j, n + i))
    obj = make_mesh(name, verts, faces, mat, smooth=False, bevel=bevel, bevel_segments=2,
                    recalc=True, char=char)
    return obj


# ------------------------------------------------------------------ scene + collections

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.name = "DannyPlayerScene"
CHAR_COL = bpy.data.collections.new("DannyCharacter")
STUDIO_COL = bpy.data.collections.new("Studio")
LIGHT_COL = bpy.data.collections.new("StudioLights")
scene.collection.children.link(CHAR_COL)
scene.collection.children.link(STUDIO_COL)
scene.collection.children.link(LIGHT_COL)
ACTIVE_COL = CHAR_COL

M = {
    # skin / face
    "skin": make_mat("DannySkin", srgb(197, 143, 106), rough=0.5, subsurface=0.07,
                     subsurface_radius=(1.0, 0.35, 0.18), subsurface_scale=0.03,
                     noise=(85.0, 4.0, 0.035, 0.002, srgb(184, 130, 95))),
    "skin_dark": make_mat("DannySkinInner", srgb(146, 94, 72), rough=0.56),
    "lip": make_mat("DannyLips", srgb(172, 102, 92), rough=0.44, subsurface=0.04,
                    subsurface_radius=(1.0, 0.25, 0.18), subsurface_scale=0.02),
    "mouth": make_mat("DannyMouth", srgb(74, 40, 34), rough=0.6),
    "tooth": make_mat("DannyTeeth", srgb(226, 214, 196), rough=0.28, coat=0.12),
    "tooth_lower": make_mat("DannyTeethLower", srgb(208, 198, 182), rough=0.34),
    "tooth_gap": make_mat("DannyToothGap", srgb(150, 118, 96), rough=0.5),
    "hair": make_mat("DannyHair", srgb(14, 11, 10), rough=0.72, sheen=0.08,
                     noise=(175.0, 5.0, 0.45, 0.0025, srgb(32, 24, 19))),
    "hair_hi": make_mat("DannyHairHi", srgb(34, 24, 18), rough=0.70, sheen=0.10,
                        noise=(130.0, 5.0, 0.45, 0.0025, None)),
    "hair_fade": make_mat("DannyHairFade", srgb(40, 33, 30), rough=0.86,
                          noise=(260.0, 4.0, 0.3, 0.0015, srgb(24, 20, 18))),
    "stubble": make_mat("DannyStubble", srgb(54, 41, 34), rough=0.82),
    "eye_white": make_mat("DannyEyeWhite", srgb(222, 215, 204), rough=0.18, coat=0.4),
    "iris_outer": make_mat("DannyIrisOuter", srgb(34, 21, 13), rough=0.22, coat=0.5),
    "iris_mid": make_mat("DannyIrisMid", srgb(82, 48, 24), rough=0.22, coat=0.5),
    "iris_inner": make_mat("DannyIrisInner", srgb(106, 66, 32), rough=0.22, coat=0.5),
    "pupil": make_mat("DannyPupil", srgb(4, 4, 4), rough=0.1),
    "glint": make_mat("DannyEyeGlint", srgb(255, 255, 255), rough=0.05,
                      emission=srgb(255, 255, 255), emission_strength=1.3),
    # outfit
    "onesie": make_mat("NeonAlienFleece", srgb(134, 235, 14), rough=0.9, sheen=0.04,
                       noise=(180.0, 5.0, 0.5, 0.0035, srgb(164, 250, 40)),
                       game_color=srgb(130, 230, 18)),
    "onesie_dark": make_mat("NeonFleeceTrim", srgb(78, 172, 8), rough=0.9, sheen=0.03,
                            noise=(150.0, 4.0, 0.4, 0.0025, srgb(60, 140, 6))),
    "tee": make_mat("CharcoalTee", srgb(34, 34, 36), rough=0.9, sheen=0.2,
                    noise=(130.0, 4.0, 0.25, 0.002, srgb(46, 46, 48))),
    "tee_rib": make_mat("CharcoalTeeRib", srgb(33, 33, 35), rough=0.9),
    "zipper_tape": make_mat("CreamZipperTape", srgb(238, 232, 208), rough=0.62,
                            noise=(180.0, 3.0, 0.15, 0.0015, srgb(222, 214, 188))),
    "zipper_metal": make_mat("ZipperMetal", srgb(196, 202, 178), metallic=0.75, rough=0.30),
    "glasses_frame": make_mat("SunglassesFrame", srgb(17, 17, 19), rough=0.32),
    "glasses_lens": make_mat("SunglassesLens", srgb(13, 16, 20), rough=0.08, coat=1.0, metallic=0.25),
    "watch_band": make_mat("WatchBand", srgb(20, 20, 23), rough=0.66),
    "watch_metal": make_mat("WatchBezel", srgb(160, 160, 158), metallic=0.8, rough=0.24),
    "watch_glass": make_mat("WatchGlass", srgb(6, 8, 11), rough=0.07, coat=1.0),
    # shoes
    "shoe_upper": make_mat("SneakerUpper", srgb(28, 28, 31), rough=0.66,
                           noise=(120.0, 4.0, 0.25, 0.002, srgb(42, 42, 45))),
    "shoe_sole": make_mat("SneakerMidsole", srgb(224, 218, 202), rough=0.62,
                          noise=(90.0, 3.0, 0.2, 0.0015, srgb(202, 196, 180))),
    "shoe_tread": make_mat("SneakerOutsole", srgb(30, 29, 28), rough=0.8),
    "shoe_accent": make_mat("SneakerLimeAccent", srgb(124, 222, 20), rough=0.62),
    "lace": make_mat("SneakerLaces", srgb(226, 221, 208), rough=0.75),
    # backpack prop
    "bag_canvas": make_mat("WashedBlackCanvas", srgb(25, 26, 28), rough=0.9,
                           noise=(55.0, 5.0, 0.45, 0.003, srgb(42, 42, 42))),
    "bag_canvas_hi": make_mat("WashedCanvasPanel", srgb(39, 40, 42), rough=0.9,
                              noise=(65.0, 5.0, 0.4, 0.0025, srgb(57, 56, 54))),
    "leather": make_mat("BrownLeather", srgb(114, 72, 42), rough=0.62,
                        noise=(60.0, 5.0, 0.3, 0.002, srgb(84, 52, 32))),
    "leather_dark": make_mat("DarkLeather", srgb(66, 43, 29), rough=0.68,
                             noise=(60.0, 4.0, 0.3, 0.002, srgb(46, 30, 22))),
    "bag_metal": make_mat("BagMetal", srgb(120, 116, 106), metallic=0.8, rough=0.34),
    # studio
    "wall": make_mat("WarmPlasterWall", srgb(222, 204, 178), rough=0.93,
                     noise=(5.0, 5.0, 0.3, 0.012, srgb(203, 182, 154))),
    "wall_arch": make_mat("TerracottaArch", srgb(183, 112, 82), rough=0.86,
                          noise=(12.0, 4.0, 0.25, 0.006, srgb(158, 92, 68))),
    "wall_arch_inner": make_mat("ArchInnerOchre", srgb(228, 205, 172), rough=0.88,
                                noise=(9.0, 4.0, 0.2, 0.006, srgb(212, 186, 152))),
    "art_line": make_mat("ArchLineArt", srgb(86, 60, 45), rough=0.8),
    "art_green": make_mat("ArchLineGreen", srgb(76, 104, 66), rough=0.8),
    "floor": make_mat("WarmOakFloor", srgb(153, 120, 86), rough=0.62,
                      noise=(3.0, 4.0, 0.3, 0.012, srgb(120, 92, 64))),
    "floor_seam": make_mat("FloorSeam", srgb(128, 101, 72), rough=0.8),
    "baseboard": make_mat("CreamBaseboard", srgb(214, 198, 174), rough=0.7),
    "pot": make_mat("PlanterCeramic", srgb(212, 198, 176), rough=0.55,
                    noise=(20.0, 3.0, 0.2, 0.002, srgb(190, 174, 150))),
    "pot_dark": make_mat("PlanterShadow", srgb(142, 124, 104), rough=0.65),
    "soil": make_mat("PottingSoil", srgb(54, 42, 32), rough=0.95),
    "leaf": make_mat("PlantLeafGreen", srgb(55, 98, 49), rough=0.55,
                     noise=(12.0, 3.0, 0.25, 0.004, srgb(84, 124, 60)), sheen=0.2),
    "leaf2": make_mat("PlantLeafDeep", srgb(40, 76, 42), rough=0.6,
                      noise=(12.0, 3.0, 0.25, 0.004, srgb(62, 100, 52))),
    "stem": make_mat("PlantStem", srgb(62, 82, 42), rough=0.7),
}


def add_cloth_bump(mat, scale=17.0, strength=0.30, distance=0.014, detail=4.0):
    """Chain a coarse noise bump under the existing normal to read as soft fleece folds in close-ups."""
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    prev = bsdf.inputs["Normal"].links[0].from_socket if bsdf.inputs["Normal"].links else None
    tc = nt.nodes.new("ShaderNodeTexCoord")
    tc.location = (-720, -160)
    nn = nt.nodes.new("ShaderNodeTexNoise")
    nn.location = (-520, -160)
    nn.inputs["Scale"].default_value = scale
    nn.inputs["Detail"].default_value = detail
    nn.inputs["Roughness"].default_value = 0.55
    nn.inputs["Distortion"].default_value = 0.35
    nt.links.new(tc.outputs["Object"], nn.inputs["Vector"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.location = (-260, -140)
    bump.inputs["Strength"].default_value = strength
    bump.inputs["Distance"].default_value = distance
    nt.links.new(nn.outputs["Fac"], bump.inputs["Height"])
    if prev is not None:
        nt.links.new(prev, bump.inputs["Normal"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])


add_cloth_bump(M["onesie"], scale=15.0, strength=0.32, distance=0.016)
add_cloth_bump(M["onesie_dark"], scale=22.0, strength=0.25, distance=0.010)
add_cloth_bump(M["tee"], scale=28.0, strength=0.22, distance=0.008)

# ------------------------------------------------------------------ head + face (voxel union)

# Smooth analytic "GTA-style" head: one clean sculpted surface (no blob/voxel lumps).
# The oval skull is displaced by smooth Gaussian fields for jaw width, cheek pads, eye sockets,
# brow ridge, chin, muzzle and an integrated straight nose with a rounded tip and alae.
_HEAD_RX, _HEAD_RY, _HEAD_RZ = 0.077, 0.092, 0.112
_HEAD_CY, _HEAD_CZ = 0.010, 1.684
_NOSE_H = [(1.612, 0.0), (1.617, 0.009), (1.624, 0.018), (1.631, 0.025), (1.640, 0.021),
           (1.655, 0.014), (1.675, 0.009), (1.694, 0.005), (1.712, 0.0)]
_NOSE_W = [(1.612, 0.019), (1.622, 0.019), (1.632, 0.015), (1.648, 0.011),
           (1.668, 0.0088), (1.694, 0.0082), (1.712, 0.010)]


def _hs_clamp(v, a=0.0, b=1.0):
    return max(a, min(b, v))


def _hs_smooth(t):
    t = _hs_clamp(t)
    return t * t * (3 - 2 * t)


def _hs_g(v, c, s):
    return math.exp(-((v - c) / s) ** 2)


def _hs_keyed(z, pts):
    if z <= pts[0][0]:
        return pts[0][1]
    if z >= pts[-1][0]:
        return pts[-1][1]
    for (z0, v0), (z1, v1) in zip(pts[:-1], pts[1:]):
        if z <= z1:
            t = (z - z0) / (z1 - z0)
            t = t * t * (3 - 2 * t)
            return v0 + (v1 - v0) * t
    return pts[-1][1]


def head_surface_point(theta, phi):
    G, sm = _hs_g, _hs_smooth
    cp, sp = math.cos(phi), math.sin(phi)
    st, ct = math.sin(theta), math.cos(theta)
    pole = sm(cp / 0.10)
    x0 = _HEAD_RX * cp * st
    z0 = _HEAD_CZ + _HEAD_RZ * sp
    x = x0
    y = _HEAD_CY - _HEAD_RY * cp * ct
    z = z0
    side = 1.0 if st >= 0 else -1.0
    ax = abs(x)
    Jdir = sm((ct + 0.25) / 0.85)
    front = sm((ct - 0.05) / 0.85)
    # jaw width and forward lower-face plane
    jaw = G(z0, 1.602, 0.044)
    if cp > 0:
        x += pole * side * (abs(x) / (_HEAD_RX * max(cp, 0.08))) * 0.023 * jaw * Jdir
    y -= pole * 0.017 * jaw * Jdir * (0.55 + 0.45 * _hs_clamp(ct))
    # chin: pull down and forward from the front-lower face
    chinmask = G(x, 0.0, 0.044) * Jdir
    z -= pole * 0.015 * chinmask * G(z0, 1.588, 0.030)
    y -= pole * 0.006 * chinmask * G(z0, 1.574, 0.022)
    z -= pole * 0.012 * G(x, 0.0, 0.036) * sm((ct + 0.15) / 0.85) * G(z0, 1.578, 0.020)
    # smooth midface / cheek volume
    y -= pole * 0.007 * G(z0, 1.640, 0.040) * G(ax, 0.032, 0.036) * Jdir
    x += pole * side * 0.009 * G(z0, 1.654, 0.026) * G(ax, 0.046, 0.026) * Jdir
    y -= pole * 0.004 * G(z0, 1.648, 0.030) * G(ax, 0.044, 0.026) * Jdir
    y -= pole * 0.0045 * G(z0, 1.628, 0.028) * G(ax, 0.038, 0.022) * Jdir
    x += pole * side * 0.004 * G(z0, 1.630, 0.028) * G(ax, 0.038, 0.022) * Jdir
    # muzzle, brow ridge, forehead
    y -= pole * 0.007 * G(z0, 1.600, 0.022) * G(ax, 0.020, 0.030) * Jdir
    y -= pole * 0.006 * G(z0, 1.692, 0.010) * G(ax, 0.028, 0.030) * Jdir
    y -= pole * 0.005 * G(z0, 1.725, 0.028) * G(ax, 0.0, 0.070) * front
    # temple planes and eye socket recess
    x -= pole * side * 0.004 * G(z0, 1.702, 0.024) * G(ax, 0.060, 0.022)
    y += pole * 0.0055 * G(z0, 1.672, 0.014) * G(ax, 0.034, 0.017) * Jdir
    # integrated straight nose with rounded tip + alae
    nh = _hs_keyed(z0, _NOSE_H)
    nw = _hs_keyed(z0, _NOSE_W)
    nose = nh * math.exp(-(x0 / nw) ** 2)
    nose += 0.0055 * G(ax, 0.0155, 0.0065) * G(z0, 1.6255, 0.0075)
    nose += 0.0025 * G(x0, 0.0, 0.010) * G(z0, 1.632, 0.008)
    y -= pole * nose * front
    x += pole * side * 0.004 * G(ax, 0.0155, 0.0065) * G(z0, 1.6255, 0.0075) * front
    z -= pole * 0.0025 * G(x0, 0.0, 0.012) * G(z0, 1.629, 0.009) * front
    # lower-lip sulcus and chin pad
    y += pole * 0.0015 * G(ax, 0.0, 0.024) * G(z0, 1.580, 0.009) * front
    y -= pole * 0.011 * G(ax, 0.0, 0.026) * G(z0, 1.566, 0.018) * front
    return (x, y, z)


def build_smooth_head(name, mat, nth=144, nph=104):
    verts, faces = [], []
    for ip in range(1, nph):
        phi = -math.pi / 2 + math.pi * ip / nph
        for it in range(nth):
            verts.append(head_surface_point(2 * math.pi * it / nth, phi))
    for ip in range(nph - 2):
        a = ip * nth
        b = (ip + 1) * nth
        for it in range(nth):
            itn = (it + 1) % nth
            faces.append((a + it, a + itn, b + itn, b + it))
    bot = len(verts)
    verts.append((0.0, 0.030, _HEAD_CZ - _HEAD_RZ + 0.008))
    top = len(verts)
    verts.append((0.0, 0.020, _HEAD_CZ + _HEAD_RZ - 0.004))
    last = (nph - 2) * nth
    for it in range(nth):
        itn = (it + 1) % nth
        faces.append((bot, itn, it))
        faces.append((top, last + it, last + itn))
    return make_mesh(name, verts, faces, mat, smooth=True)


head = build_smooth_head(f"{CAP}Head", M["skin"], nth=144, nph=104)
print("SMOOTH HEAD verts/polys (pre-tri):", len(head.data.vertices), len(head.data.polygons))
HEAD_BVH = BVHTree.FromPolygons([v.co.copy() for v in head.data.vertices],
                                [tuple(p.vertices) for p in head.data.polygons])


def front_y(x, z, default=None):
    hit, nrm, idx, dist = HEAD_BVH.ray_cast(Vector((x, -1.0, z)), Vector((0, 1, 0)), 2.0)
    if hit is None:
        return default
    return hit.y


def lip_y(x, z, proj, default=-0.089):
    return front_y(x, z, default) - proj


# thick neck
make_sweep("Neck", [(0.0, 0.018, 1.405), (0.0, 0.018, 1.500), (0.0, 0.016, 1.565)],
           [0.062, 0.058, 0.057], M["skin"], sides=22, samples_per_seg=4)

# ears tucked under the fade / hood
for side in (-1, 1):
    make_ellipsoid(f"Ear{side}", (side * 0.0785, 0.012, 1.665), (0.0105, 0.019, 0.029),
                   M["skin"], segments=16, rings=10, rot=(0.08, 0.0, side * -0.16))
    make_ellipsoid(f"EarInner{side}", (side * 0.0835, 0.004, 1.662), (0.0052, 0.011, 0.018),
                   M["skin_dark"], segments=12, rings=8, rot=(0.08, 0.0, side * -0.16))
    make_ellipsoid(f"EarTragus{side}", (side * 0.0808, -0.008, 1.660), (0.0045, 0.0055, 0.007),
                   M["skin"], segments=10, rings=6)

# warm open brown almond eyes, irises aimed at the camera, smiling lower lids
for side in (-1, 1):
    ex = side * 0.0338
    ey = -0.0705
    ez = 1.6706
    make_ellipsoid(f"EyeWhite{side}", (ex, ey, ez), (0.0144, 0.0122, 0.0128),
                   M["eye_white"], segments=22, rings=13)
    ix = ex - 0.0004
    iz = ez + 0.0009
    make_ellipsoid(f"IrisOuter{side}", (ix, -0.0823, iz), (0.0064, 0.0015, 0.0064),
                   M["iris_outer"], segments=22, rings=8)
    make_ellipsoid(f"IrisMid{side}", (ix, -0.0829, iz), (0.0054, 0.0013, 0.0054),
                   M["iris_mid"], segments=18, rings=7)
    make_ellipsoid(f"IrisInner{side}", (ix, -0.0834, iz), (0.0039, 0.0011, 0.0039),
                   M["iris_inner"], segments=16, rings=6)
    make_ellipsoid(f"Pupil{side}", (ix, -0.0839, iz), (0.0027, 0.0010, 0.0027),
                   M["pupil"], segments=14, rings=6)
    make_ellipsoid(f"Glint{side}", (ix - 0.0019, -0.0846, iz + 0.0022), (0.0010, 0.0006, 0.0010),
                   M["glint"], segments=8, rings=4)
    # bright, open almond eyes with a friendly lifted outer corner
    pts_up = [(side * 0.0178, -0.0808, 1.6698), (side * 0.0248, -0.0841, 1.6762),
              (side * 0.0338, -0.0854, 1.6792), (side * 0.0438, -0.0841, 1.6782),
              (side * 0.0516, -0.0792, 1.6732)]
    make_sweep(f"UpperLid{side}", pts_up, [0.0012, 0.0025, 0.0029, 0.0026, 0.0011],
               M["skin"], sides=8, samples_per_seg=4)
    pts_lash = [(side * 0.0188, -0.0828, 1.6704), (side * 0.0256, -0.0864, 1.6750),
                (side * 0.0338, -0.0877, 1.6775), (side * 0.0439, -0.0862, 1.6765),
                (side * 0.0510, -0.0814, 1.6728)]
    make_sweep(f"LashLine{side}", pts_lash, [0.0006, 0.0009, 0.00105, 0.0009, 0.0006],
               M["hair"], sides=6, samples_per_seg=4)
    pts_low = [(side * 0.0186, -0.0808, 1.6694), (side * 0.0268, -0.0840, 1.6648),
               (side * 0.0342, -0.0847, 1.6637), (side * 0.0440, -0.0832, 1.6652),
               (side * 0.0512, -0.0794, 1.6712)]
    make_sweep(f"LowerLid{side}", pts_low, [0.0008, 0.0015, 0.0018, 0.0016, 0.0008],
               M["skin"], sides=8, samples_per_seg=4)
    # thick dark brows with a soft natural arch, set slightly above the eyes
    bx = [0.0118, 0.0240, 0.0382, 0.0524, 0.0612]
    bz = [1.6948, 1.6978, 1.6980, 1.6964, 1.6932]
    pts_brow = [(side * x, front_y(side * x, z, -0.085) - 0.0024, z) for x, z in zip(bx, bz)]
    make_sweep(f"Brow{side}", pts_brow, [0.0037, 0.0052, 0.0050, 0.0038, 0.0012],
               M["hair"], sides=10, samples_per_seg=5)
    rnd = random.Random(301 + side)
    for k in range(24):
        t = k / 23
        xx = side * (0.0125 + t * 0.0480)
        zz = 1.6958 + 0.0032 * math.sin(t * math.pi * 0.95) - t * 0.0006 + (rnd.random() - 0.5) * 0.0030
        yy = front_y(xx, zz, -0.086) - 0.0055 + rnd.random() * 0.0014
        dx = side * (0.003 + rnd.random() * 0.004)
        dz = -0.0012 + rnd.random() * 0.0036
        make_tube(f"BrowHair{side}{k}", (xx, yy, zz), (xx + dx, yy - 0.0005, zz + dz),
                  0.0010, 0.00042, M["hair"], segments=5)

# nostrils
for side in (-1, 1):
    make_ellipsoid(f"Nostril{side}", (side * 0.0090, -0.0962, 1.6192), (0.0028, 0.0021, 0.0015),
                   M["skin_dark"], segments=12, rings=7, rot=(0.25, 0.0, side * -0.35))

# ------------------------------------------------------------------ broad, warm, toothy smile

SMILE_HALF = 0.0348


def smile_z(x):
    """Curved mouth seam: gently raised at the corners for a warm closed-lip smile."""
    return 1.5994 + 0.0082 * (abs(x) / SMILE_HALF) ** 1.8


def smile_proj(x, base, center, edge=0.0022):
    return lip_y(x, smile_z(x), edge + (base - edge) * max(0.0, 1.0 - (x / SMILE_HALF) ** 2))


# upper lip: soft cupid's bow with a touch more volume in the middle
xs_u = [-SMILE_HALF, -0.0260, -0.0130, 0.0, 0.0130, 0.0260, SMILE_HALF]
zu = [smile_z(x) + 0.0026 * (1.0 - (x / SMILE_HALF) ** 2) + (0.0003 if x == 0.0 else 0.0) for x in xs_u]
yu = [smile_proj(x, 0.0092, 0.0022) for x in xs_u]
make_sweep("UpperLip", [(x, y, z) for x, y, z in zip(xs_u, yu, zu)],
           [0.0012, 0.0022, 0.0030, 0.0032, 0.0030, 0.0022, 0.0012],
           M["lip"], sides=10, samples_per_seg=5)
# lower lip: fuller and softly curved, corners melting into the smile
xs_l = [-SMILE_HALF - 0.0012, -0.0260, -0.0130, 0.0, 0.0130, 0.0260, SMILE_HALF + 0.0012]
zl = [smile_z(x) - 0.0049 * (1.0 - min(1.0, abs(x) / SMILE_HALF) ** 2) for x in xs_l]
yl = [smile_proj(min(abs(x), SMILE_HALF) * (1 if x >= 0 else -1), 0.0106, 0.0026) for x in xs_l]
make_sweep("LowerLip", [(x, y, z) for x, y, z in zip(xs_l, yl, zl)],
           [0.0012, 0.0035, 0.0047, 0.0052, 0.0047, 0.0035, 0.0012],
           M["lip"], sides=10, samples_per_seg=5)
# dark seam between the closed lips, drawn slightly in front so the smile line reads clearly
xs_m = [-SMILE_HALF - 0.0022, -0.0260, -0.0130, 0.0, 0.0130, 0.0260, SMILE_HALF + 0.0022]
zm = [smile_z(x) + 0.0003 for x in xs_m]
ym = [smile_proj(min(abs(x), SMILE_HALF) * (1 if x >= 0 else -1), 0.0116, 0.0036) + 0.0008 for x in xs_m]
make_sweep("MouthLine", [(x, y, z) for x, y, z in zip(xs_m, ym, zm)],
           [0.0007, 0.0010, 0.00115, 0.0011, 0.00115, 0.0010, 0.0007],
           M["mouth"], sides=6, samples_per_seg=5)
# tiny lifted corner dimples
for side in (-1, 1):
    make_tube(f"SmileCorner{side}", (side * 0.0358, smile_proj(0.0358, 0.0060, 0.0014), smile_z(0.0358) + 0.0005),
              (side * 0.0388, front_y(side * 0.0388, 1.6088, -0.082) - 0.0010, 1.6092),
              0.0009, 0.00035, M["mouth"], segments=5)

# thin natural mustache above the smiling lip
for side in (-1, 1):
    mxs = [0.0018, 0.0130, 0.0245, 0.0345]
    pts_m = []
    for mx in mxs:
        mz = smile_z(mx) + (0.0052 if mx < 0.03 else 0.0048)
        my = smile_proj(mx, 0.0088, 0.0030) + 0.0006
        pts_m.append((side * mx, my, mz))
    make_sweep(f"Mustache{side}", pts_m, [0.0021, 0.0030, 0.0024, 0.0008],
               M["hair"], sides=8, samples_per_seg=5)
    rnd = random.Random(90 + side)
    for k in range(42):
        t = rnd.random()
        mx = side * (0.0028 + t * 0.0290)
        mz = smile_z(mx) + 0.0052 - t * 0.0008 + (rnd.random() - 0.5) * 0.0015
        my = smile_proj(min(abs(mx), 0.0348) * (1 if mx >= 0 else -1), 0.0088, 0.0030) - 0.0012
        dx = side * (0.0024 + rnd.random() * 0.0032)
        dz = -0.0012 - rnd.random() * 0.0014
        make_tube(f"MustacheHair{side}{k}", (mx, my + 0.0008, mz), (mx + dx, my - 0.0002, mz + dz),
                  0.00075, 0.00035, M["hair"] if k % 3 else M["hair_hi"], segments=5)

# chin / soul-patch / jaw scruff: short hairs rooted into the face, no floating dots
rnd = random.Random(2025)


def hair_on_chin(name, x, z, length, dx, rad0=0.00095, rad1=0.00035, mat=None):
    y0 = front_y(x, z, None)
    if y0 is None:
        return
    x2 = x + dx
    z2 = z - length
    y2 = front_y(x2, z2, None)
    if y2 is None:
        y2 = y0
    p0 = Vector((x, y0 + 0.0008, z))
    p1 = Vector((x2, min(y2, y0) - 0.0018, z2))
    make_tube(name, p0, p1, rad0, rad1, mat or M["hair_hi"], segments=5)


for k in range(135):
    ang = rnd.random() * 2 * math.pi
    rr = math.sqrt(rnd.random())
    x = math.cos(ang) * 0.0235 * rr
    z = 1.5610 + math.sin(ang) * 0.0120 * rr
    if z < 1.5530:
        continue
    hair_on_chin(f"ChinHair{k}", x, z, 0.0022 + rnd.random() * 0.0020,
                 (rnd.random() - 0.5) * 0.0022 + rnd.choice((-1, 1)) * 0.0008,
                 mat=M["hair_hi"] if k % 4 else M["hair_fade"])
for k in range(22):
    x = (rnd.random() - 0.5) * 0.018
    hair_on_chin(f"SoulHair{k}", x, 1.5808 + rnd.random() * 0.0044,
                 0.0024 + rnd.random() * 0.0018, (rnd.random() - 0.5) * 0.0018, mat=M["hair_hi"])
for k in range(90):
    side = rnd.choice((-1, 1))
    x = side * (0.022 + rnd.random() * 0.031)
    z = 1.556 + rnd.random() * 0.023
    hair_on_chin(f"JawScruff{k}", x, z, 0.0026 + rnd.random() * 0.0020,
                 side * 0.0010 + (rnd.random() - 0.5) * 0.0016,
                 mat=M["hair_fade"] if k % 2 else M["stubble"], rad0=0.00075, rad1=0.0003)

# ------------------------------------------------------------------ thick short wavy crop, lower textured fringe, faded sides

make_ellipsoid("HairFadeCap", (0.0, 0.022, 1.708), (0.0815, 0.086, 0.066),
               M["hair_fade"], segments=28, rings=16)
make_ellipsoid("HairCrownMain", (0.0, 0.030, 1.746), (0.082, 0.087, 0.063),
               M["hair"], segments=28, rings=16)
make_ellipsoid("HairCrownA", (-0.026, 0.018, 1.766), (0.052, 0.060, 0.039),
               M["hair"], segments=24, rings=14)
make_ellipsoid("HairCrownB", (0.030, 0.026, 1.764), (0.050, 0.060, 0.038),
               M["hair"], segments=24, rings=14)
make_ellipsoid("HairCrownFront", (0.006, -0.004, 1.764), (0.066, 0.050, 0.038),
               M["hair"], segments=24, rings=14)
for side in (-1, 1):
    make_ellipsoid(f"Sideburn{side}", (side * 0.0745, -0.024, 1.684), (0.0048, 0.014, 0.027),
                   M["hair_fade"], segments=12, rings=8, rot=(0.0, 0.0, side * 0.18))
    make_ellipsoid(f"SideburnFront{side}", (side * 0.0755, -0.033, 1.702), (0.0042, 0.011, 0.021),
                   M["hair"], segments=12, rings=8, rot=(0.0, 0.0, side * 0.2))

hmat = lambda i: M["hair_hi"] if i % 3 == 0 else M["hair"]

# A. main fringe: thick wavy locks falling to just above the brows, swept slightly to his left
NF = 14
for i in range(NF):
    r = random.Random(710 + i)
    u = -1.0 + 2.0 * (i + 0.5) / NF
    x0 = 0.073 * u
    center = 1.0 - u * u
    long_lock = (i % 3 == 0) or (i == NF - 2)
    drift = (0.014 if long_lock else 0.009) * center + r.uniform(-0.006, 0.006)
    tipz = (1.722 if long_lock else 1.745) + r.uniform(-0.006, 0.006) - 0.004 * center
    xt = x0 * 1.02 + drift
    xm = x0 * 0.94 + drift * 0.55 + r.uniform(-0.005, 0.005)
    wave = r.uniform(0.007, 0.012) * (1 if i % 2 else -1)
    pts = [(x0 * 0.58 + wave * 0.2, -0.002 - 0.010 * center, 1.818 + r.uniform(-0.004, 0.008)),
           (x0 * 0.84 + drift * 0.10 + wave * 0.5, -0.040 - 0.006 * center, 1.810 + r.uniform(-0.004, 0.006)),
           (xm - wave * 0.6, -0.068 - 0.004 * center, 1.782 + r.uniform(-0.003, 0.006)),
           (xt + wave * 0.60, front_y(xt, tipz + 0.020, -0.079) - 0.021, tipz + 0.020 + r.uniform(-0.003, 0.005)),
           (xt - wave * 0.45 + drift * 0.2, front_y(xt, tipz, -0.079) - 0.0115, tipz)]
    make_sweep(f"Fringe{i}", pts, [0.0062, 0.0102, 0.0124, 0.0088, 0.0024],
               hmat(i), sides=8, samples_per_seg=5)
# deeper filler clumps between the main fringe
for i in range(11):
    r = random.Random(1150 + i)
    x0 = -0.067 + (i + 0.5) * 0.134 / 11 + r.uniform(-0.003, 0.003)
    xt = x0 + 0.007 + r.uniform(-0.004, 0.004)
    tipz = 1.748 - 0.004 * (1 - (x0 / 0.074) ** 2) + r.uniform(-0.004, 0.004)
    pts = [(x0 * 0.7, -0.004, 1.810), (x0 * 0.95, -0.042, 1.800),
           (xt, -0.061, 1.776), (xt + 0.004, front_y(xt, tipz, -0.079) - 0.010, tipz)]
    make_sweep(f"FringeFill{i}", pts, [0.007, 0.0105, 0.0095, 0.0030],
               M["hair"], sides=8, samples_per_seg=5)
# a few extra pointed tips that break the fringe into uneven locks
for j in range(7):
    r = random.Random(1230 + j)
    xt = r.uniform(-0.062, 0.062) + 0.008
    tipz = 1.718 + r.uniform(-0.002, 0.018) - 0.006 * (1 - (xt / 0.074) ** 2)
    xs = xt - 0.012 + r.uniform(-0.005, 0.005)
    pts = [(xs, front_y(xs, 1.768, -0.079) - 0.017, 1.774),
           ((xs + xt) * 0.5 + 0.004, front_y(xt, 1.752, -0.079) - 0.019, 1.752),
           (xt, front_y(xt, tipz, -0.079) - 0.010, tipz)]
    make_sweep(f"FringeTip{j}", pts, [0.0062, 0.0054, 0.0018], hmat(j + 2), sides=7, samples_per_seg=5)

# wavy overlay locks sweeping diagonally across the fringe (breaks up the vertical clumps)
for j, (xs, ys, zs, xe, ze) in enumerate([(0.050, -0.030, 1.806, -0.008, 1.742),
                                          (0.026, -0.043, 1.792, -0.036, 1.737),
                                          (-0.012, -0.046, 1.790, -0.058, 1.741),
                                          (0.060, -0.040, 1.776, 0.032, 1.736)]):
    midx = (xs + xe) * 0.5 + (0.010 if j % 2 == 0 else -0.010)
    pts = [(xs, ys, zs), (midx, ys - 0.028, (zs + ze) * 0.5 + 0.020),
           (xe + (0.004 if j % 2 == 0 else -0.004), front_y(xe, ze, -0.079) - 0.017, ze)]
    make_sweep(f"FringeWave{j}", pts, [0.0070, 0.0088, 0.0028], hmat(j), sides=8, samples_per_seg=6)

# B. top overlay locks arcing over the crown with alternating S-wave pull
NT = 22
for i in range(NT):
    r = random.Random(760 + i)
    u = (i + 0.5) / NT * 2 - 1
    xs = 0.064 * u + r.uniform(-0.005, 0.005)
    ys = 0.030 - 0.025 * abs(u) + r.uniform(-0.012, 0.012)
    peak_z = 1.850 - 0.022 * abs(u) + r.uniform(-0.004, 0.006)
    xe = xs + 0.016 + r.uniform(-0.012, 0.012)
    ye = -0.062 + 0.040 * abs(u) + r.uniform(-0.010, 0.010)
    ze = 1.780 - 0.017 * abs(u) + r.uniform(-0.008, 0.007)
    sway = r.uniform(-0.010, 0.010)
    pts = [(xs * 0.55 + sway * 0.3, ys + 0.036, 1.813 + r.uniform(-0.004, 0.004)),
           (xs * 0.85 + sway, ys + 0.014, peak_z - 0.007),
           (xs * 1.00 + 0.010 - sway * 0.4, ys - 0.020, peak_z),
           (xe * 0.99 + 0.004 + sway * 0.5, ye + 0.018, ze + 0.022),
           (xe+ 0.004, ye - 0.008, ze)]
    rad = r.uniform(0.0108, 0.0136)
    make_sweep(f"TopLock{i}", pts, [0.0055, rad, rad * 0.95, rad * 0.66, 0.0026],
               hmat(i + 1), sides=8, samples_per_seg=5)

# C. side temple waves hugging the fade
for side in (-1, 1):
    for j in range(6):
        r = random.Random(800 + j + (0 if side > 0 else 50))
        y0 = -0.042 + r.uniform(-0.012, 0.018)
        z0 = 1.790 + r.uniform(-0.008, 0.008)
        z1 = 1.734 + r.uniform(-0.012, 0.010)
        y1 = -0.028 + r.uniform(-0.015, 0.022)
        xmid = side * (0.076 + r.uniform(0.0, 0.006))
        pts = [(side * (0.052 + r.uniform(0, 0.008)), y0, z0),
               (xmid, y0 + 0.005, (z0 + z1) / 2 + 0.012),
               (side * (0.078 + r.uniform(0, 0.004)), y1, z1)]
        make_sweep(f"SideLock{side}{j}", pts, [0.007, 0.0105, 0.0036],
                   hmat(j) if j % 3 else M["hair_fade"], sides=8, samples_per_seg=5)

# D. crown / back coverage
for i in range(16):
    r = random.Random(850 + i)
    theta = math.radians(r.uniform(15, 165)) * (1 if i % 2 == 0 else -1)
    p = []
    for ph, scl in [(0.15, 0.99), (0.55, 1.06), (0.90, 1.03), (1.12, 0.97)]:
        dv = Vector((math.sin(ph) * math.sin(theta), math.sin(ph) * math.cos(theta), math.cos(ph)))
        q = Vector((0.0, 0.030, 1.750)) + Vector((dv.x * 0.084, dv.y * 0.090, dv.z * 0.078)) * scl
        p.append(q)
    make_sweep(f"BackLock{i}", p, [0.006, 0.0115, 0.0098, 0.0036], hmat(i + 2), sides=8, samples_per_seg=5)

# E. flyaway wisps and a couple of loose wavy tufts along the top silhouette
for j in range(12):
    r = random.Random(900 + j)
    x = r.uniform(-0.056, 0.056)
    y = r.uniform(-0.022, 0.040)
    z = 1.826 - r.uniform(0.0, 0.012)
    dx = r.uniform(-0.022, 0.026)
    dy = r.uniform(-0.024, 0.006)
    dz = r.uniform(0.016, 0.028)
    make_sweep(f"Wisp{j}", [(x, y, z), (x + dx * 0.45, y + dy * 0.5, z + dz * 0.75),
                            (x + dx, y + dy, z + dz)], [0.0036, 0.0024, 0.0009],
               M["hair"], sides=6, samples_per_seg=4)
for j in range(6):
    r = random.Random(940 + j)
    x0 = r.uniform(-0.052, 0.045)
    y0 = r.uniform(-0.018, 0.025)
    pts = [(x0, y0 + 0.025, 1.822), (x0 + r.uniform(0.006, 0.016), y0 + 0.004, 1.844 + r.uniform(-0.003, 0.004)),
           (x0 + r.uniform(-0.006, 0.014), y0 - 0.022, 1.828), (x0 + r.uniform(0.006, 0.022), y0 - 0.048, 1.800 + r.uniform(-0.006, 0.004))]
    make_sweep(f"TopWave{j}", pts, [0.0055, 0.0090, 0.0088, 0.0030], hmat(j + 1), sides=8, samples_per_seg=5)

# ------------------------------------------------------------------ oversized hood with alien antennae, worn up

HOOD_ZC = 1.680
HIN_RX = 0.098
HIN_RZ = 0.180
HOUT_RX = 0.134
HOUT_RZ = 0.206


def hood_inner(phi):
    s = math.sin(phi)
    c = math.cos(phi)
    low = max(0.0, -s)
    rx = HIN_RX * (1.0 - 0.11 * low)
    return Vector((rx * c, -0.091 - 0.005 * low, HOOD_ZC + HIN_RZ * s))


def hood_outer(phi):
    s = math.sin(phi)
    c = math.cos(phi)
    low = max(0.0, -s)
    rx = HOUT_RX * (1.0 + 0.25 * (low ** 1.25) - 0.10 * max(0.0, s) ** 1.4)
    return Vector((rx * c, -0.008 + 0.060 * low * low, HOOD_ZC + HOUT_RZ * s - 0.008 * low))


def build_hood():
    NPHI, NR, NB = 64, 9, 12
    verts, faces = [], []
    for ip in range(NPHI):
        phi = 2 * math.pi * ip / NPHI
        I = hood_inner(phi)
        O = hood_outer(phi)
        for ir in range(NR + 1):
            r = ir / NR
            P = I.lerp(O, r)
            P.y = I.y + (O.y - I.y) * (r ** 1.55) - 0.004 * math.sin(math.pi * r)
            verts.append(tuple(P))
    band_size = NR + 1
    for ib in range(1, NB + 1):
        t = ib / NB
        for ip in range(NPHI):
            phi = 2 * math.pi * ip / NPHI
            O = hood_outer(phi)
            cs = math.cos(t * math.pi / 2) ** 0.82
            x = O.x * cs
            y = O.y + (0.172 - O.y) * math.sin(t * math.pi / 2)
            z = HOOD_ZC + (O.z - HOOD_ZC) * cs
            verts.append((x, y, z))
    back_pole = len(verts)
    verts.append((0.0, 0.175, HOOD_ZC))

    def band_idx(ip, ir):
        return ip * band_size + ir

    def dome_idx(ib, ip):
        return NPHI * band_size + (ib - 1) * NPHI + ip

    for ip in range(NPHI):
        ipn = (ip + 1) % NPHI
        for ir in range(NR):
            faces.append((band_idx(ip, ir), band_idx(ipn, ir), band_idx(ipn, ir + 1), band_idx(ip, ir + 1)))
        faces.append((band_idx(ip, NR), band_idx(ipn, NR), dome_idx(1, ipn), dome_idx(1, ip)))
    for ib in range(1, NB):
        for ip in range(NPHI):
            ipn = (ip + 1) % NPHI
            faces.append((dome_idx(ib, ip), dome_idx(ib, ipn), dome_idx(ib + 1, ipn), dome_idx(ib + 1, ip)))
    for ip in range(NPHI):
        ipn = (ip + 1) % NPHI
        faces.append((dome_idx(NB, ip), dome_idx(NB, ipn), back_pole))
    return make_mesh("Hood", verts, faces, M["onesie"], smooth=True)


build_hood()
rim_pts = [hood_inner(2 * math.pi * k / 56) for k in range(56)]
make_closed_ring("HoodRim", rim_pts, 0.0090, M["onesie"], sides=8, scale_xy=(1.0, 0.95))
band_mid = []
for k in range(56):
    phi = 2 * math.pi * k / 56
    I = hood_inner(phi)
    O = hood_outer(phi)
    P = I.lerp(O, 0.62)
    P.y = I.y + (O.y - I.y) * (0.62 ** 1.55) - 0.004 * math.sin(math.pi * 0.62)
    band_mid.append(P)
make_closed_ring("HoodBandSeam", band_mid, 0.0022, M["onesie_dark"], sides=5)
lining = [Vector((p.x * 0.86, -0.064, HOOD_ZC + (p.z - HOOD_ZC) * 0.89)) for p in rim_pts]
make_closed_ring("HoodLining", lining, 0.0085, M["onesie_dark"], sides=6)
seam = [(0.0, -0.074, 1.861), (0.0, -0.012, 1.888), (0.0, 0.058, 1.880),
        (0.0, 0.116, 1.826), (0.0, 0.156, 1.745), (0.0, 0.162, 1.680)]
make_sweep("HoodSeam", seam, [0.0030] * 6, M["onesie_dark"], sides=7, samples_per_seg=5)

# plush alien antennae springing from the crown of the hood (rigged to head with the hood)
for s in (-1, 1):
    taller = 0.014 if s < 0 else 0.0
    bulb_c = Vector((s * (0.094 if s > 0 else 0.090), 0.028 + (0.004 if s < 0 else 0.0), 2.024 + taller))
    p0 = Vector((s * 0.040, 0.030, 1.850))
    p1 = Vector((s * 0.046, 0.031, 1.904))
    p2 = Vector((s * 0.062, 0.032, 1.956))
    p3 = Vector((s * 0.084, 0.030, 1.994 + taller * 0.5))
    p4 = bulb_c - (bulb_c - p3).normalized() * 0.012
    tag = "L" if s > 0 else "R"
    make_sweep(f"HoodAntenna{tag}Stalk", [p0, p1, p2, p3, p4],
               [0.016, 0.013, 0.011, 0.0095, 0.0085], M["onesie_dark"], sides=10,
               samples_per_seg=4)
    make_oriented_ellipsoid(f"HoodAntenna{tag}Base", (s * 0.041, 0.030, 1.860), (0.024, 0.024, 0.013),
                            M["onesie_dark"], (Vector((1, 0, 0)), Vector((0, 1, 0)),
                                               (p1 - p0).normalized()), segments=12, rings=6)
    make_ellipsoid(f"HoodAntenna{tag}Bulb", bulb_c, (0.030, 0.030, 0.032), M["onesie_dark"],
                   segments=18, rings=10)
    make_ellipsoid(f"HoodAntenna{tag}BulbCap", bulb_c + Vector((s * 0.008, -0.004, 0.010)),
                   (0.017, 0.017, 0.018), M["onesie"], segments=12, rings=6)

# ------------------------------------------------------------------ body proportions (A-pose)

SH = {"L": Vector((0.195, 0.000, 1.425)), "R": Vector((-0.195, 0.000, 1.425))}
EL = {"L": Vector((0.362, -0.012, 1.190)), "R": Vector((-0.362, -0.012, 1.190))}
WR = {"L": Vector((0.4895, -0.0477, 0.972)), "R": Vector((-0.4895, -0.0477, 0.972))}
HE = {"L": Vector((0.5495, -0.0752, 0.8658)), "R": Vector((-0.5495, -0.0752, 0.8658))}
HIP = {"L": Vector((0.095, 0.005, 0.940)), "R": Vector((-0.095, 0.005, 0.940))}
KNEE = {"L": Vector((0.115, -0.010, 0.525)), "R": Vector((-0.115, -0.010, 0.525))}
ANKLE = {"L": Vector((0.121, 0.010, 0.110)), "R": Vector((-0.121, 0.010, 0.110))}
TOE = {"L": Vector((0.150, -0.185, 0.040)), "R": Vector((-0.150, -0.185, 0.040))}

# ------------------------------------------------------------------ fleece onesie: torso + hem

TORSO_SECTIONS = [
    (0.862, 0.200, 0.146, 0.010),
    (0.900, 0.213, 0.156, 0.008),
    (0.980, 0.222, 0.164, 0.006),
    (1.080, 0.224, 0.166, 0.004),
    (1.180, 0.230, 0.170, 0.002),
    (1.280, 0.238, 0.172, 0.000),
    (1.360, 0.241, 0.166, 0.000),
    (1.415, 0.230, 0.153, 0.000),
    (1.455, 0.184, 0.130, 0.000),
    (1.490, 0.120, 0.104, 0.000),
    (1.508, 0.085, 0.085, 0.000),
]


def torso_params(z):
    if z <= TORSO_SECTIONS[0][0]:
        return TORSO_SECTIONS[0][1:]
    if z >= TORSO_SECTIONS[-1][0]:
        return TORSO_SECTIONS[-1][1:]
    for i in range(len(TORSO_SECTIONS) - 1):
        z0, rx0, ry0, c0 = TORSO_SECTIONS[i]
        z1, rx1, ry1, c1 = TORSO_SECTIONS[i + 1]
        if z <= z1:
            t = (z - z0) / (z1 - z0)
            t = t * t * (3 - 2 * t)
            return (rx0 + (rx1 - rx0) * t, ry0 + (ry1 - ry0) * t, c0 + (c1 - c0) * t)
    return TORSO_SECTIONS[-1][1:]


def torso_front_y(x, z):
    rx, ry, cy = torso_params(z)
    q = max(0.0, 1.0 - (x / rx) ** 2)
    return cy - ry * math.sqrt(q)


make_loft_z("OnesieTorso", TORSO_SECTIONS, M["onesie"], segments=44)
make_ribbed_band_z("OnesieHem", 0.856, 0.910, 0.213, 0.157, 0.009, M["onesie"],
                   ribs=18, depth=0.0052, sides=72, rows=4)

# charcoal tee showing through the open V of the zip
v_verts, v_faces = [], []
V_TOP = 1.498
V_ROWS, V_COLS = 13, 7
for ir in range(V_ROWS):
    z = 1.302 + (V_TOP - 1.302) * ir / (V_ROWS - 1)
    t = (z - 1.302) / (V_TOP - 1.302)
    w = 0.080 * (t ** 0.84) + 0.0015
    for ic in range(V_COLS):
        u = -1.0 + 2.0 * ic / (V_COLS - 1)
        x = w * u
        # slightly recess the middle, keep edges close to the fleece
        y = torso_front_y(x, z) - 0.0070 - 0.0015 * (1 - u * u)
        v_verts.append((x, y, z))
for ir in range(V_ROWS - 1):
    for ic in range(V_COLS - 1):
        a = ir * V_COLS + ic
        b = a + V_COLS
        v_faces.append((a, a + 1, b + 1, b))
make_mesh("TeeV", v_verts, v_faces, M["tee"], smooth=True)

# cream zipper: split V tracks meeting at the chest, then one center track to the hem
for side in (-1, 1):
    vpts = []
    for k in range(9):
        t = k / 8
        z = V_TOP - 0.004 + (1.301 - (V_TOP - 0.004)) * t
        w = 0.083 * ((z - 1.301) / (V_TOP - 0.004 - 1.301)) ** 0.84 + 0.0015
        x = side * w
        vpts.append((x, torso_front_y(x, z) - 0.0108, z))
    make_sweep(f"ZipperV{side}", vpts, [0.0050] * len(vpts), M["zipper_tape"],
               sides=7, samples_per_seg=3)
# center zipper track
center_pts = []
for k in range(11):
    z = 1.300 + (0.864 - 1.300) * k / 10
    center_pts.append((0.0, torso_front_y(0.0, z) - 0.0115, z))
make_sweep("ZipperCenterTape", center_pts, [0.0060] * len(center_pts), M["zipper_tape"],
           sides=6, samples_per_seg=3)
make_sweep("ZipperTeeth", [(x, y - 0.0042, z) for x, y, z in center_pts], [0.0025] * len(center_pts),
           M["zipper_metal"], sides=5, samples_per_seg=3)
# zipper slider + pull tab
sy = torso_front_y(0.0, 1.298) - 0.020
make_box("ZipperSlider", (0.0, sy, 1.296), (0.024, 0.014, 0.034), M["zipper_metal"],
         bevel=0.005, segments=2)
make_box("ZipperPull", (0.0, sy - 0.010, 1.258), (0.016, 0.008, 0.055), M["zipper_tape"],
         bevel=0.004, segments=2)

# slanted hand-warmer pocket seams on the lower torso
for side in (-1, 1):
    ppts = []
    for k in range(6):
        t = k / 5
        z = 1.080 + (0.952 - 1.080) * t
        x = side * (0.156 - 0.048 * t)
        ppts.append((x, torso_front_y(x, z) - 0.0080, z))
    make_sweep(f"PocketSeam{side}", ppts, [0.0038] * len(ppts), M["onesie_dark"],
               sides=7, samples_per_seg=4)

# ------------------------------------------------------------------ sunglasses hanging from the zip

GLASSES_ROOT = (Matrix.Translation((0.014, torso_front_y(0.014, 1.360) - 0.044, 1.362))
                @ Matrix.Rotation(math.radians(84), 4, "Y") @ Matrix.Rotation(math.radians(-7), 4, "X"))
for li, lx in enumerate((-0.0285, 0.0285)):
    lm = GLASSES_ROOT @ Matrix.Translation((lx, 0.0, 0.0))
    make_box(f"SunglassFrame{li}", (0, 0, 0), (0.053, 0.013, 0.043), M["glasses_frame"],
             bevel=0.009, segments=3, matrix=lm)
    make_box(f"SunglassLens{li}", (0, 0, 0), (0.040, 0.008, 0.030), M["glasses_lens"],
             bevel=0.007, segments=3, matrix=lm @ Matrix.Translation((0.0, -0.0055, 0.0)))
make_box("SunglassBridge", (0, 0, 0), (0.016, 0.009, 0.010), M["glasses_frame"],
         bevel=0.004, segments=2, matrix=GLASSES_ROOT @ Matrix.Translation((0.0, 0.0, 0.008)))
# folded temple arms behind the lenses
for s in (-1, 1):
    p1 = GLASSES_ROOT @ Vector((s * 0.055, 0.002, 0.018))
    p2 = GLASSES_ROOT @ Vector((s * 0.040, 0.012, -0.060))
    make_tube(f"SunglassTemple{s}", p1, p2, 0.0038, 0.0032, M["glasses_frame"], segments=6)
# slim hook/strap up to the collar
hook_y = torso_front_y(0.014, 1.44) - 0.012
make_sweep("SunglassStrap", [(0.012, torso_front_y(0.012, 1.412) - 0.035, 1.405),
                             (0.010, hook_y - 0.012, 1.440),
                             (0.004, torso_front_y(0.004, 1.46) - 0.013, 1.466)],
           [0.0032, 0.0030, 0.0022], M["glasses_frame"], sides=6, samples_per_seg=4)

# ------------------------------------------------------------------ sleeves, cuffs, watch, hands


def ring_around_axis(name, center, axis, radius, tube_r, mat, sides=28, minor_sides=10):
    axis = Vector(axis).normalized()
    ref = Vector((0, 0, 1)) if abs(axis.z) < 0.85 else Vector((0, 1, 0))
    u = axis.cross(ref).normalized()
    v = axis.cross(u).normalized()
    c = Vector(center)
    pts = [c + u * (math.cos(2 * math.pi * k / sides) * radius) + v * (math.sin(2 * math.pi * k / sides) * radius)
           for k in range(sides)]
    return make_closed_ring(name, pts, tube_r, mat, sides=minor_sides)


for tag, side in (("L", 1), ("R", -1)):
    S, E, W = SH[tag], EL[tag], WR[tag]
    make_ellipsoid(f"SleeveCap{tag}", (side * 0.200, 0.000, 1.404), (0.080, 0.099, 0.087),
                   M["onesie"], segments=24, rings=14)
    pts = [(side * 0.205, 0.000, 1.418),
           (side * 0.260, -0.004, 1.345),
           (side * 0.318, -0.008, 1.262),
           (side * 0.362, -0.012, 1.190),
           (side * 0.402, -0.023, 1.119),
           (side * 0.449, -0.036, 1.045),
           (side * 0.470, -0.044, 1.004)]
    radii = [0.089, 0.094, 0.089, 0.083, 0.085, 0.080, 0.063]
    make_sweep(f"Sleeve{tag}", pts, radii, M["onesie"], sides=22, samples_per_seg=5)
    # soft blousing fold just above the ribbed cuff
    ring_around_axis(f"SleeveBlouse{tag}", E.lerp(W, 0.82), W - E, 0.069, 0.015, M["onesie"],
                     sides=24, minor_sides=8)
    make_ribbed_cuff(f"SleeveCuff{tag}", E.lerp(W, 0.85), E + (W - E) * 1.045, 0.048,
                     M["onesie_dark"], ribs=6, depth=0.0040, sides=26)

# black square watch on the left wrist, peeking past the cuff
L_U = (HE["L"] - WR["L"]).normalized()
L_W = Vector((0.86, 0.0, 0.51))
L_W = (L_W - L_U * L_U.dot(L_W)).normalized()
L_N = L_W.cross(L_U).normalized()
watch_c = WR["L"] + L_U * 0.020
make_ribbed_cuff("WatchBand", watch_c - L_U * 0.015, watch_c + L_U * 0.015, 0.0375,
                 M["watch_band"], ribs=6, depth=0.0015, sides=28)
watch_case_m = (Matrix.Translation(watch_c + Vector((0.0, -0.039, 0.0)))
                @ Matrix.Rotation(math.radians(-22), 4, "Y"))
make_box("WatchBezel", (0, 0, 0), (0.040, 0.012, 0.044), M["watch_metal"], bevel=0.008,
         segments=3, matrix=watch_case_m)
make_box("WatchScreen", (0, 0, 0), (0.031, 0.006, 0.034), M["watch_glass"], bevel=0.006,
         segments=2, matrix=watch_case_m @ Matrix.Translation((0.0, -0.006, 0.0)))
make_box("WatchCrown", (0, 0, 0), (0.010, 0.010, 0.012), M["watch_metal"], bevel=0.003,
         segments=2, matrix=watch_case_m @ Matrix.Translation((0.024, 0.0, 0.004)))

# wrist skin stubs between cuffs and hands
for tag, side in (("L", 1), ("R", -1)):
    U = (HE[tag] - WR[tag]).normalized()
    make_sweep(f"WristSkin{tag}", [WR[tag] - U * 0.025, WR[tag] + U * 0.012, WR[tag] + U * 0.036],
               [0.037, 0.037, 0.038], M["skin"], sides=16, samples_per_seg=4)

# ---- left hand: fist wrapped around the backpack's top handle
R_U = (HE["R"] - WR["R"]).normalized()
R_N = R_U.cross(Vector((0, 1, 0))).normalized()   # palm faces inward (+X) for the right hand
R_W = R_U.cross(R_N).normalized()                 # across knuckles, roughly front-back

GRIP = WR["L"] + L_U * 0.068 + L_N * 0.027

# left palm + back of hand
make_oriented_ellipsoid("HandLPalm", WR["L"] + L_U * 0.060, (0.042, 0.026, 0.054), M["skin"],
                        (L_W, L_N, L_U), segments=18, rings=11)
# four fingers curling around the handle (stacked along L_W)
for k, off in enumerate((-0.030, -0.010, 0.010, 0.030)):
    rr = 0.0113 if k in (1, 2) else 0.0102
    pts = [GRIP + L_W * off + L_U * 0.038 - L_N * 0.027,
           GRIP + L_W * off + L_U * 0.038 + L_N * 0.004,
           GRIP + L_W * off + L_U * 0.023 + L_N * 0.031,
           GRIP + L_W * off - L_U * 0.008 + L_N * 0.039,
           GRIP + L_W * off - L_U * 0.033 + L_N * 0.024]
    make_sweep(f"HandLFinger{k}", pts, [rr, rr, rr * 0.96, rr * 0.88, rr * 0.66], M["skin"],
               sides=10, samples_per_seg=4)
# left thumb wraps over the opposite side of the grip
pts_th = [WR["L"] + L_U * 0.052 + L_N * 0.018 - L_W * 0.038,
          GRIP + L_U * 0.006 + L_N * 0.036 - L_W * 0.043,
          GRIP - L_U * 0.012 + L_N * 0.036 - L_W * 0.015]
make_sweep("HandLThumb", pts_th, [0.0145, 0.0120, 0.0078], M["skin"], sides=10, samples_per_seg=4)

# ---- right hand: relaxed, slightly curled, palm inward
make_oriented_ellipsoid("HandRPalm", WR["R"] + R_U * 0.060, (0.041, 0.025, 0.054), M["skin"],
                        (R_W, R_N, R_U), segments=18, rings=11)
for k, off in enumerate((-0.030, -0.010, 0.010, 0.030)):
    rr = 0.0110 if k in (1, 2) else 0.0098
    rootp = WR["R"] + R_U * 0.104 + R_N * 0.002 + R_W * off
    pts = [rootp,
           rootp + R_U * 0.022 + R_N * 0.011,
           rootp + R_U * 0.036 + R_N * 0.028,
           rootp + R_U * 0.032 + R_N * 0.047]
    make_sweep(f"HandRFinger{k}", pts, [rr, rr, rr * 0.88, rr * 0.64], M["skin"],
               sides=10, samples_per_seg=4)
pts_th = [WR["R"] + R_U * 0.052 + R_N * 0.016 + R_W * 0.038,
          WR["R"] + R_U * 0.074 + R_N * 0.028 + R_W * 0.053,
          WR["R"] + R_U * 0.094 + R_N * 0.030 + R_W * 0.041]
make_sweep("HandRThumb", pts_th, [0.0140, 0.0110, 0.0076], M["skin"], sides=10, samples_per_seg=4)

# ------------------------------------------------------------------ washed-black canvas backpack (handL prop)

BAG_TOP = GRIP.z - 0.058
BAG_X = GRIP.x
BAG_Y = GRIP.y - 0.004
BAG_Z = BAG_TOP - 0.178
BAG_C = Vector((BAG_X, BAG_Y, BAG_Z))
BAG_W, BAG_D, BAG_H = 0.318, 0.154, 0.356

# soft rounded main body
make_box("BagBody", BAG_C, (BAG_W, BAG_D, BAG_H), M["bag_canvas"], bevel=0.042, segments=4)
# lower front pocket and upper zippered pocket
make_box("BagPocketLower", BAG_C + Vector((0.0, -BAG_D * 0.5 - 0.019, -0.064)),
         (0.258, 0.062, 0.195), M["bag_canvas_hi"], bevel=0.028, segments=4)
make_box("BagPocketUpper", BAG_C + Vector((0.0, -BAG_D * 0.5 - 0.017, 0.098)),
         (0.228, 0.052, 0.098), M["bag_canvas_hi"], bevel=0.022, segments=4)
# side pockets
for s in (-1, 1):
    make_box(f"BagSidePocket{s}", BAG_C + Vector((s * (BAG_W * 0.5 + 0.002), 0.0, -0.080)),
             (0.052, 0.112, 0.138), M["bag_canvas"], bevel=0.024, segments=3)

# zipper lines across both front pockets
def bag_zip(name, z_local, half_w, y_local, mat=M["bag_metal"]):
    pts = []
    for k in range(7):
        u = -1.0 + 2.0 * k / 6
        x = BAG_X + half_w * u
        # gentle downward bow in the middle
        z = BAG_Z + z_local - 0.012 * (1 - u * u)
        pts.append((x, BAG_Y + y_local, z))
    make_sweep(name, pts, [0.0040] * len(pts), mat, sides=7, samples_per_seg=4)


bag_zip("BagZipLower", -0.006, 0.118, -BAG_D * 0.5 - 0.052)
bag_zip("BagZipUpper", 0.074, 0.104, -BAG_D * 0.5 - 0.044)
# leather zipper pulls
for nm, xoff, zoff, yoff, tilt in (("BagPullLower", 0.100, -0.026, -BAG_D * 0.5 - 0.058, -0.25),
                                   ("BagPullUpper", -0.075, 0.052, -BAG_D * 0.5 - 0.050, 0.15)):
    make_box(nm, BAG_C + Vector((xoff, yoff, zoff)), (0.012, 0.010, 0.045), M["leather"],
             bevel=0.004, segments=2, rot=(0.0, tilt, 0.0))

# brown leather patches + buckles on the upper pocket
for s in (-1, 1):
    xoff = s * 0.064
    make_box(f"BagLeatherPatch{s}", BAG_C + Vector((xoff, -BAG_D * 0.5 - 0.045, 0.118)),
             (0.030, 0.012, 0.078), M["leather"], bevel=0.006, segments=2, rot=(0.0, 0.0, 0.0))
    make_box(f"BagLeatherStud{s}", BAG_C + Vector((xoff, -BAG_D * 0.5 - 0.056, 0.142)),
             (0.022, 0.010, 0.022), M["bag_metal"], bevel=0.004, segments=2)
    make_box(f"BagLeatherTip{s}", BAG_C + Vector((s * 0.064, -BAG_D * 0.5 - 0.054, 0.030)),
             (0.034, 0.014, 0.042), M["leather"], bevel=0.008, segments=2)
# lower leather corner tab
make_box("BagLeatherCorner", BAG_C + Vector((0.060, -BAG_D * 0.5 - 0.054, -0.140)),
         (0.075, 0.014, 0.036), M["leather"], bevel=0.008, segments=2, rot=(0.0, 0.12, 0.0))

# top grab handle, passing through the left fist at GRIP
handle_pts = [(BAG_X - 0.058, BAG_Y + 0.004, BAG_TOP - 0.004),
              (BAG_X - 0.036, GRIP.y, GRIP.z - 0.010),
              (BAG_X, GRIP.y, GRIP.z + 0.004),
              (BAG_X + 0.036, GRIP.y, GRIP.z - 0.010),
              (BAG_X + 0.058, BAG_Y + 0.004, BAG_TOP - 0.004)]
make_sweep("BagHandle", handle_pts, [0.011, 0.012, 0.012, 0.012, 0.011], M["bag_canvas"], sides=10,
           samples_per_seg=5)
make_box("BagHandleGrip", (BAG_X, GRIP.y, GRIP.z + 0.001), (0.066, 0.031, 0.031), M["leather_dark"],
         bevel=0.012, segments=3)
# handle anchor tabs
for s in (-1, 1):
    make_box(f"BagHandleTab{s}", (BAG_X + s * 0.058, BAG_Y, BAG_TOP - 0.006),
             (0.022, 0.070, 0.030), M["leather_dark"], bevel=0.008, segments=2)

# padded shoulder straps looping on the back side
for s in (-1, 1):
    pts = [(BAG_X + s * 0.052, BAG_Y + BAG_D * 0.5 + 0.010, BAG_TOP - 0.035),
           (BAG_X + s * 0.085, BAG_Y + BAG_D * 0.5 + 0.036, BAG_Z + 0.070),
           (BAG_X + s * 0.092, BAG_Y + BAG_D * 0.5 + 0.040, BAG_Z - 0.020),
           (BAG_X + s * 0.078, BAG_Y + BAG_D * 0.5 + 0.022, BAG_Z - 0.115)]
    make_sweep(f"BagStrap{s}", pts, [0.017, 0.022, 0.022, 0.015], M["bag_canvas_hi"], sides=10,
               samples_per_seg=5)
    make_box(f"BagStrapTab{s}", (BAG_X + s * 0.078, BAG_Y + BAG_D * 0.5 + 0.032, BAG_Z - 0.132),
             (0.030, 0.016, 0.040), M["leather"], bevel=0.006, segments=2)

# ------------------------------------------------------------------ onesie legs, cuffs, sneakers

make_loft_z("OnesieHips", [(0.835, 0.194, 0.143, 0.010), (0.878, 0.204, 0.150, 0.008),
                           (0.925, 0.211, 0.155, 0.007), (0.955, 0.208, 0.153, 0.006)],
            M["onesie"], segments=38)

LEG_SPECS = {
    "L": dict(s=1, pts=[(0.098, 0.008, 0.900), (0.106, 0.004, 0.780), (0.114, -0.008, 0.630),
                        (0.118, -0.012, 0.525), (0.120, -0.004, 0.430), (0.121, 0.006, 0.310),
                        (0.121, 0.012, 0.235), (0.121, 0.010, 0.190)],
                radii=[0.126, 0.133, 0.125, 0.112, 0.117, 0.125, 0.112, 0.087]),
    "R": dict(s=-1, pts=[(-0.098, 0.008, 0.900), (-0.106, 0.004, 0.780), (-0.114, -0.008, 0.630),
                         (-0.118, -0.012, 0.525), (-0.120, -0.004, 0.430), (-0.121, 0.006, 0.310),
                         (-0.121, 0.012, 0.235), (-0.121, 0.010, 0.190)],
                radii=[0.126, 0.133, 0.125, 0.112, 0.117, 0.125, 0.112, 0.087]),
}
for tag, spec in LEG_SPECS.items():
    s = spec["s"]
    make_sweep(f"Leg{tag}", spec["pts"], spec["radii"], M["onesie"], sides=22, samples_per_seg=5)
    # piping down the outer leg seam
    seam_pts = []
    for (cx, cy, z), rr in zip(spec["pts"], spec["radii"]):
        seam_pts.append((cx + s * rr * 0.93, cy + 0.010, z))
    make_sweep(f"LegSeam{tag}", seam_pts, [0.0034] * len(seam_pts), M["onesie_dark"],
               sides=5, samples_per_seg=3)
    make_ribbed_cuff(f"LegCuff{tag}", (s * 0.121, 0.010, 0.197), (s * 0.121, 0.010, 0.128),
                     0.068, M["onesie_dark"], ribs=7, depth=0.0044, sides=26)


def make_sole_mesh(name, root, z0, z1, scales, mat, n=36, char=True):
    verts, faces = [], []
    for zi, z in enumerate((z0, (z0 + z1) * 0.5, z1)):
        sc = scales[zi]
        for k in range(n):
            a = 2 * math.pi * k / n
            c, s = math.cos(a), math.sin(a)
            x = (1 if s >= 0 else -1) * 0.057 * (abs(s) ** 0.78) * (1.0 - 0.10 * c) * sc
            y = (-0.055 - 0.145 * c) * (1.0 + (sc - 1.0) * 0.10)
            verts.append(tuple(root @ Vector((x, y, z))))
    for zi in range(2):
        a = zi * n
        b = (zi + 1) * n
        for k in range(n):
            kn = (k + 1) % n
            faces.append((a + k, a + kn, b + kn, b + k))
    faces.append(tuple(range(n - 1, -1, -1)))
    faces.append(tuple(range(2 * n, 3 * n)))
    return make_mesh(name, verts, faces, mat, smooth=True, char=char)


def build_sneaker(tag, side):
    root = (Matrix.Translation((side * 0.122, 0.014, 0.0)) @ Matrix.Rotation(math.radians(side * 7.0), 4, "Z")
            @ Matrix.Scale(1.06, 4))
    rloc = lambda p: root @ Vector(p)
    make_sole_mesh(f"ShoeTread{tag}", root, 0.000, 0.016, (0.92, 1.00, 1.00), M["shoe_tread"])
    make_sole_mesh(f"ShoeSole{tag}", root, 0.014, 0.050, (0.985, 1.025, 0.985), M["shoe_sole"])
    # one-piece organic upper (voxel union in shoe-local space)
    upper_parts = [((0.0, 0.032, 0.108), (0.050, 0.056, 0.068), 0.0),
                   ((0.0, 0.022, 0.138), (0.046, 0.052, 0.046), 0.0),
                   ((0.0, -0.028, 0.086), (0.055, 0.088, 0.058), 0.0),
                   ((0.0, -0.092, 0.077), (0.057, 0.080, 0.047), 0.0),
                   ((0.0, -0.152, 0.063), (0.050, 0.052, 0.038), 0.0)]
    make_remesh_union(f"ShoeUpper{tag}", upper_parts, M["shoe_upper"], voxel=0.0068, smooth_iters=2,
                      matrix=root)
    # padded tongue
    make_box(f"ShoeTongue{tag}", (0, 0, 0), (0.060, 0.085, 0.020), M["bag_canvas_hi"], bevel=0.010,
             segments=2, matrix=root @ Matrix.Translation((0.0, -0.032, 0.139))
             @ Matrix.Rotation(math.radians(-22), 4, "X"))
    # cream laces across the tongue
    for k in range(4):
        y = -0.010 - k * 0.022
        z = 0.151 - k * 0.0095
        make_tube(f"ShoeLace{tag}{k}", rloc((-0.029, y, z)), rloc((0.029, y, z)), 0.0040, 0.0040,
                  M["lace"], segments=6)
    # lime side stripes (two slanted bars per side)
    for s in (-1, 1):
        for j in range(2):
            m = (root @ Matrix.Translation((s * 0.057, -0.055 - j * 0.040, 0.088 + j * 0.004))
                 @ Matrix.Rotation(math.radians(-24), 4, "X") @ Matrix.Diagonal((1.0, 1.0, 1.0, 1.0)))
            make_box(f"ShoeStripe{tag}{s}{j}", (0, 0, 0), (0.006, 0.028, 0.072), M["shoe_accent"],
                     bevel=0.002, segments=1, matrix=m)
    # heel pull tab, toe bumper, sock collar
    make_box(f"ShoeHeelTab{tag}", (0, 0, 0), (0.026, 0.011, 0.046), M["shoe_accent"], bevel=0.004,
             segments=1, matrix=root @ Matrix.Translation((0.0, 0.088, 0.148))
             @ Matrix.Rotation(math.radians(-10), 4, "X"))
    make_ellipsoid(f"ShoeToeCap{tag}", rloc((0.0, -0.176, 0.058)), (0.043, 0.026, 0.026),
                   M["shoe_tread"], segments=12, rings=8)
    make_ellipsoid(f"ShoeSock{tag}", rloc((0.0, 0.022, 0.178)), (0.040, 0.045, 0.028),
                   M["tee"], segments=10, rings=6)


build_sneaker("L", 1)
build_sneaker("R", -1)

print("CHARACTER PARTS:", len(CHAR_OBJS))

# ------------------------------------------------------------------ armature: 17 bones, A-pose bind

BONE_DEFS = [
    ("hips", None, (0.0, 0.006, 0.930), (0.0, 0.006, 1.060)),
    ("spine", "hips", (0.0, 0.006, 1.060), (0.0, 0.004, 1.250)),
    ("chest", "spine", (0.0, 0.004, 1.250), (0.0, 0.004, 1.450)),
    ("neck", "chest", (0.0, 0.010, 1.450), (0.0, 0.010, 1.555)),
    ("head", "neck", (0.0, 0.010, 1.555), (0.0, 0.010, 1.840)),
    ("upperArmL", "chest", tuple(SH["L"]), tuple(EL["L"])),
    ("forearmL", "upperArmL", tuple(EL["L"]), tuple(WR["L"])),
    ("handL", "forearmL", tuple(WR["L"]), tuple(HE["L"])),
    ("upperArmR", "chest", tuple(SH["R"]), tuple(EL["R"])),
    ("forearmR", "upperArmR", tuple(EL["R"]), tuple(WR["R"])),
    ("handR", "forearmR", tuple(WR["R"]), tuple(HE["R"])),
    ("thighL", "hips", tuple(HIP["L"]), tuple(KNEE["L"])),
    ("shinL", "thighL", tuple(KNEE["L"]), tuple(ANKLE["L"])),
    ("footL", "shinL", tuple(ANKLE["L"]), tuple(TOE["L"])),
    ("thighR", "hips", tuple(HIP["R"]), tuple(KNEE["R"])),
    ("shinR", "thighR", tuple(KNEE["R"]), tuple(ANKLE["R"])),
    ("footR", "shinR", tuple(ANKLE["R"]), tuple(TOE["R"])),
]
BONE_NAMES = [b[0] for b in BONE_DEFS]


def build_rig():
    arm_data = bpy.data.armatures.new(f"{CAP}PlayerRig")
    rig = bpy.data.objects.new(f"{CAP}PlayerRig", arm_data)
    link(rig)
    rig.show_in_front = True
    arm_data.display_type = "OCTAHEDRAL"
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    eb = {}
    for name, parent, head, tail in BONE_DEFS:
        b = arm_data.edit_bones.new(name)
        b.head = Vector(head)
        b.tail = Vector(tail)
        if parent:
            b.parent = eb[parent]
            b.use_connect = False
        eb[name] = b
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()
    rig["character"] = CAP
    rig["rest_pose"] = "A-pose (arms ~35 deg from body)"
    rig["bone_count"] = 17
    return rig


RIG = build_rig()

HEAD_PREFIXES = (
    "DannyHead", "Ear", "EyeWhite", "IrisOuter", "IrisMid", "IrisInner", "Pupil", "Glint",
    "UpperLid", "UpperHood", "LashLine", "LidCrease", "LowerLid", "Brow", "Nostril",
    "UpperLip", "LowerLip", "MouthLine", "MouthCavity", "SmileCorner", "Tooth", "Mustache",
    "ChinHair", "SoulHair", "JawScruff", "HairFadeCap", "HairCrown", "Sideburn", "Fringe",
    "TopLock", "SideLock", "BackLock", "Wisp", "TopWave", "Hood",
)
TORSO_PREFIXES = ("OnesieTorso", "OnesieHem", "TeeV", "TeeCollarRib", "Zipper", "PocketSeam", "Sunglass")


# broaden the whole head/hood group a touch so the face reads as Danny's wider oval, not a long narrow mask
bpy.context.view_layer.update()
_pivot_head = Vector((0.0, 0.0, 1.600))
_head_scale = (Matrix.Translation(_pivot_head) @ Matrix.Diagonal((1.060, 1.015, 0.972, 1.0))
               @ Matrix.Translation(-_pivot_head))
for _o in CHAR_OBJS:
    if _o.name.startswith(HEAD_PREFIXES):
        _o.matrix_world = _head_scale @ _o.matrix_world.copy()
bpy.context.view_layer.update()


def clamp01(v):
    return max(0.0, min(1.0, v))


def smoothstep(t):
    t = clamp01(t)
    return t * t * (3 - 2 * t)


def torso_weights(z):
    if z <= 1.02:
        return {"hips": 1.0}
    if z < 1.14:
        t = smoothstep((z - 1.02) / 0.12)
        return {"hips": 1 - t, "spine": t}
    if z < 1.24:
        return {"spine": 1.0}
    if z < 1.36:
        t = smoothstep((z - 1.24) / 0.12)
        return {"spine": 1 - t, "chest": t}
    return {"chest": 1.0}


def arm_param(p, tag):
    S, E, W = SH[tag], EL[tag], WR[tag]
    d1 = E - S
    L1 = d1.length
    u1 = d1 / L1
    t1 = clamp01((p - S).dot(u1) / L1)
    c1 = S + u1 * (L1 * t1)
    d2 = W - E
    L2 = d2.length
    u2 = d2 / L2
    t2 = clamp01((p - E).dot(u2) / L2)
    c2 = E + u2 * (L2 * t2)
    if (p - c1).length <= (p - c2).length:
        s = (t1 * L1) / (L1 + L2)
    else:
        s = (L1 + t2 * L2) / (L1 + L2)
    return s, L1 / (L1 + L2)


def sleeve_weights(p, tag):
    s, ef = arm_param(p, tag)
    up, fo = f"upperArm{tag}", f"forearm{tag}"
    if s < 0.045:
        return {"chest": 0.42, up: 0.58}
    if s < 0.150:
        t = smoothstep((s - 0.045) / 0.105)
        return {"chest": 0.42 * (1 - t), up: 1 - 0.42 * (1 - t)}
    if s < ef - 0.055:
        return {up: 1.0}
    if s < ef + 0.065:
        t = smoothstep((s - (ef - 0.055)) / 0.12)
        return {up: 1 - t, fo: t}
    return {fo: 1.0}


def leg_weights(z, tag, is_cuff=False):
    thigh, shin, foot = f"thigh{tag}", f"shin{tag}", f"foot{tag}"
    if z >= 0.605:
        return {thigh: 1.0}
    if z >= 0.455:
        t = smoothstep((0.605 - z) / 0.150)
        return {thigh: 1 - t, shin: t}
    if is_cuff:
        if z >= 0.165:
            return {shin: 1.0}
        t = smoothstep((0.165 - z) / 0.045)
        return {shin: 1 - 0.55 * t, foot: 0.55 * t}
    if z >= 0.165:
        return {shin: 1.0}
    t = smoothstep((0.165 - z) / 0.065)
    return {shin: 1 - t, foot: t}


def weights_for(name, p):
    if name.startswith(HEAD_PREFIXES):
        return {"head": 1.0}
    if name == "Neck":
        return {"neck": 1.0}
    if name == "Cowl":
        return {"chest": 0.75, "neck": 0.25}
    if name.startswith(TORSO_PREFIXES):
        return torso_weights(p.z)
    for tag in ("L", "R"):
        if name.startswith((f"SleeveCap{tag}", f"Sleeve{tag}", f"SleeveBlouse{tag}")):
            return sleeve_weights(p, tag)
        if name == f"SleeveCuff{tag}":
            return {f"forearm{tag}": 1.0}
        if name == f"WristSkin{tag}":
            return {f"forearm{tag}": 0.55, f"hand{tag}": 0.45}
        if name.startswith(f"Hand{tag}"):
            return {f"hand{tag}": 1.0}
        if name.startswith((f"Leg{tag}", f"LegSeam{tag}")):
            return leg_weights(p.z, tag, is_cuff=False)
        if name.startswith(f"LegCuff{tag}"):
            return leg_weights(p.z, tag, is_cuff=True)
    if name.startswith("Watch"):
        return {"forearmL": 1.0}
    if name.startswith("Bag"):
        return {"handL": 1.0}
    if name == "OnesieHips":
        return {"hips": 1.0}
    if name.startswith("Shoe"):
        return {"footL": 1.0} if p.x > 0 else {"footR": 1.0}
    return None


def bind_character(rig):
    bpy.context.view_layer.update()
    unbound = []
    for obj in list(CHAR_OBJS):
        if obj.name not in bpy.data.objects:
            continue
        world = obj.matrix_world.copy()
        assignments = set()
        per_vertex = {}
        for v in obj.data.vertices:
            pb = world @ v.co
            w = weights_for(obj.name, pb)
            if w is None:
                unbound.append(obj.name)
                w = {"chest": 1.0}
            total = sum(w.values()) or 1.0
            entries = [(b, wt / total) for b, wt in w.items() if wt / total > 1e-4]
            per_vertex[v.index] = entries
            for b, _ in entries:
                assignments.add(b)
        for b in sorted(assignments):
            obj.vertex_groups.new(name=b)
        by_bone = {b: {} for b in assignments}
        for idx, entries in per_vertex.items():
            for b, wt in entries:
                by_bone[b].setdefault(round(wt, 5), []).append(idx)
        for b, groups in by_bone.items():
            vg = obj.vertex_groups[b]
            for wt, idxs in groups.items():
                vg.add(idxs, wt, "REPLACE")
        for mod in list(obj.modifiers):
            if mod.type == "ARMATURE":
                obj.modifiers.remove(mod)
        mod = obj.modifiers.new("DannyArmature", "ARMATURE")
        mod.object = rig
        mod.use_vertex_groups = True
        obj.parent = rig
        obj.matrix_parent_inverse = Matrix.Identity(4)
    bpy.context.view_layer.update()
    if unbound:
        print("UNBOUND OBJECTS:", sorted(set(unbound)))
        raise RuntimeError(f"Unbound character parts: {sorted(set(unbound))}")
    print("RIGGED:", len(CHAR_OBJS), "character meshes, all bound to", rig.name)
    RIG_OBJS["rig"] = rig
    RIG_OBJS["meshes"] = list(CHAR_OBJS)


bind_character(RIG)


# ------------------------------------------------------------------ posing helpers

def clear_pose(rig=None):
    rig = rig or RIG
    for pb in rig.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()


def rotate_bone_world(rig, bone, axis, deg):
    """Rotate a pose bone around its current head in armature/world space."""
    bpy.context.view_layer.update()
    pb = rig.pose.bones[bone]
    head = pb.head.copy()
    m = pb.matrix.copy()
    r = Matrix.Rotation(math.radians(deg), 4, Vector(axis).normalized())
    pb.matrix = Matrix.Translation(head) @ r @ Matrix.Translation(-head) @ m
    bpy.context.view_layer.update()


def apply_hero_pose(rig=None, full=True):
    """Relaxed editorial hero stance: left hand carries the backpack in front, right arm loose."""
    rig = rig or RIG
    clear_pose(rig)
    # gentle weight shift / head turn toward the camera
    rotate_bone_world(rig, "chest", (0, 0, 1), -3.0)
    rotate_bone_world(rig, "head", (0, 0, 1), -5.0)
    rotate_bone_world(rig, "head", (0, 1, 0), -1.5)
    # right arm hangs relaxed
    rotate_bone_world(rig, "upperArmR", (0, 1, 0), -25.0)
    rotate_bone_world(rig, "upperArmR", (1, 0, 0), -5.0)
    rotate_bone_world(rig, "forearmR", (1, 0, 0), -12.0)
    # left arm bends forward to present the backpack
    rotate_bone_world(rig, "upperArmL", (0, 1, 0), 20.0)
    rotate_bone_world(rig, "upperArmL", (1, 0, 0), -14.0)
    rotate_bone_world(rig, "forearmL", (1, 0, 0), -58.0)
    # forearm roll + wrist tweak so the bag hangs plumb, face toward the lens
    rotate_bone_world(rig, "forearmL", (0.48, -0.22, -0.85), 14.0)
    rotate_bone_world(rig, "handL", (0, 0, 1), 10.0)
    bpy.context.view_layer.update()


def bone_pose_report(rig=None):
    rig = rig or RIG
    rep = {}
    for n in ("handL", "handR", "head"):
        pb = rig.pose.bones[n]
        rep[n] = [round(v, 3) for v in pb.tail]
    return rep


def rig_deform_test(rig=None):
    rig = rig or RIG
    clear_pose(rig)

    def sample(obj_name):
        bpy.context.view_layer.update()
        deps = bpy.context.evaluated_depsgraph_get()
        ev = bpy.data.objects[obj_name].evaluated_get(deps)
        me = ev.to_mesh()
        step = max(1, len(me.vertices) // 12)
        pts = [ev.matrix_world @ me.vertices[i].co for i in range(0, len(me.vertices), step)]
        ev.to_mesh_clear()
        return pts

    before_hand = sample("HandLPalm")
    before_bag = sample("BagBody")
    before_leg = sample("LegL")
    rotate_bone_world(rig, "forearmL", (1, 0, 0), 35.0)
    after_hand = sample("HandLPalm")
    after_bag = sample("BagBody")
    hand_move = max((a - b).length for a, b in zip(before_hand, after_hand))
    bag_move = max((a - b).length for a, b in zip(before_bag, after_bag))
    clear_pose(rig)
    rotate_bone_world(rig, "thighL", (1, 0, 0), -25.0)
    after_leg = sample("LegL")
    leg_move = max((a - b).length for a, b in zip(before_leg, after_leg))
    clear_pose(rig)
    print(f"DEFORM TEST: handL moved {hand_move:.3f} m, bag moved {bag_move:.3f} m, legL moved {leg_move:.3f} m")
    assert hand_move > 0.05 and bag_move > 0.05 and leg_move > 0.05
    return {"hand_move_m": round(hand_move, 3), "bag_move_m": round(bag_move, 3), "leg_move_m": round(leg_move, 3)}

# ------------------------------------------------------------------ editorial studio set

ACTIVE_COL = STUDIO_COL
WALL_Y = 1.300

make_box("BackWall", (0.0, WALL_Y + 0.060, 1.65), (8.0, 0.12, 3.5), M["wall"], char=False)
make_box("Floor", (0.0, -1.55, -0.060), (9.0, 8.0, 0.12), M["floor"], char=False)
make_box("Baseboard", (0.0, WALL_Y - 0.025, 0.070), (8.0, 0.050, 0.140), M["baseboard"],
         bevel=0.010, segments=2, char=False)
# plank seams, subtle warm-brown grooves running toward camera
for sx in (-2.4, -1.8, -1.2, -0.6, 0.0, 0.6, 1.2, 1.8, 2.4):
    make_box(f"FloorSeam{sx}", (sx, -1.55, 0.0015), (0.005, 8.0, 0.0015), M["floor_seam"], char=False)

# terracotta arch panel with cream inner arch and botanical line art
ARCH_CX = -0.58
make_arch_panel("ArchOuter", ARCH_CX, WALL_Y - 0.038, 0.40, 1.12, 0.290, M["wall_arch"],
                depth=0.038, bevel=0.012, seg=32)
make_arch_panel("ArchInner", ARCH_CX, WALL_Y - 0.056, 0.49, 1.10, 0.228, M["wall_arch_inner"],
                depth=0.020, bevel=0.009, seg=32)
ART_Y = WALL_Y - 0.064
# big inset arch outline
arch_line = [(-0.172, 0.64), (-0.172, 0.985)]
for k in range(1, 14):
    a = math.pi * k / 14
    arch_line.append((0.172 * math.cos(a), 0.985 + 0.172 * math.sin(a)))
arch_line += [(0.172, 0.985), (0.172, 0.64)]
make_sweep("ArchArtLine", [(ARCH_CX + x, ART_Y, z) for x, z in arch_line],
           [0.0055] * len(arch_line), M["art_green"], sides=8, samples_per_seg=4, char=False)
# wavy central stem
stem_art = [(ARCH_CX, ART_Y, 0.60), (ARCH_CX - 0.018, ART_Y, 0.78), (ARCH_CX + 0.018, ART_Y, 0.96),
            (ARCH_CX - 0.014, ART_Y, 1.14), (ARCH_CX + 0.002, ART_Y, 1.29)]
make_sweep("ArchArtStem", stem_art, [0.005, 0.006, 0.006, 0.005, 0.004], M["art_line"],
           sides=8, samples_per_seg=8, char=False)


def art_leaf(idx, bx, bz, side, w, h, mat):
    y = ART_Y - 0.002
    pts = [(ARCH_CX + bx, y, bz), (ARCH_CX + bx + side * w * 0.55, y, bz + h * 0.30),
           (ARCH_CX + bx + side * w, y, bz + h)]
    make_sweep(f"ArchArtLeaf{idx}", pts, [0.0035, 0.016, 0.0025], mat, sides=8,
               samples_per_seg=6, char=False)


art_leaf(0, 0.000, 0.69, -1, 0.105, 0.105, M["art_green"])
art_leaf(1, -0.008, 0.75, 1, 0.115, 0.115, M["art_line"])
art_leaf(2, 0.008, 0.84, -1, 0.100, 0.095, M["art_line"])
art_leaf(3, 0.016, 0.90, 1, 0.120, 0.105, M["art_green"])
art_leaf(4, -0.006, 1.00, -1, 0.100, 0.090, M["art_green"])
art_leaf(5, 0.000, 1.06, 1, 0.108, 0.090, M["art_line"])
art_leaf(6, -0.010, 1.14, -1, 0.078, 0.078, M["art_green"])
art_leaf(7, 0.002, 1.20, 1, 0.070, 0.072, M["art_line"])
# little sun / seed-head at the top of the stem
sun_pts = [Vector((ARCH_CX + 0.036 * math.cos(2 * math.pi * k / 24), ART_Y - 0.003,
                   1.285 + 0.036 * math.sin(2 * math.pi * k / 24))) for k in range(24)]
make_closed_ring("ArchArtSun", sun_pts, 0.0042, M["art_line"], sides=6, char=False)
make_ellipsoid("ArchArtSeed", (ARCH_CX, ART_Y - 0.002, 1.285), (0.012, 0.005, 0.012),
               M["art_line"], segments=14, rings=8, char=False)

# potted plant on the right
PLANT_X, PLANT_Y = 0.93, 0.72
pot = make_loft_z("PlantPot", [(0.000, 0.208, 0.208, 0.0), (0.030, 0.226, 0.226, 0.0),
                               (0.400, 0.252, 0.252, 0.0), (0.438, 0.268, 0.268, 0.0),
                               (0.462, 0.268, 0.268, 0.0)], M["pot"], segments=32, char=False)
pot.location.x = PLANT_X
pot.location.y = PLANT_Y
pot_band = make_closed_ring("PlantPotBand", [Vector((PLANT_X + 0.252 * math.cos(2 * math.pi * k / 36),
                                                     PLANT_Y + 0.252 * math.sin(2 * math.pi * k / 36), 0.405))
                                             for k in range(36)], 0.012, M["pot_dark"], sides=8, char=False)
make_ellipsoid("PlantSoil", (PLANT_X, PLANT_Y, 0.454), (0.240, 0.240, 0.018), M["soil"],
               segments=24, rings=8, char=False)
rnd_plant = random.Random(88)
for k in range(10):
    ang = -0.4 + k * (2.4 / 9) + rnd_plant.uniform(-0.14, 0.14)   # fan mostly to the front/right
    reach = rnd_plant.uniform(0.20, 0.42)
    top_z = rnd_plant.uniform(1.06, 1.60)
    bx = PLANT_X + math.cos(ang) * 0.075
    by = PLANT_Y + math.sin(ang) * 0.060
    tip = Vector((PLANT_X + math.cos(ang) * reach, PLANT_Y + math.sin(ang) * reach * 0.55, top_z))
    mid = Vector((bx + (tip.x - bx) * 0.45 + 0.03 * math.cos(ang), by + (tip.y - by) * 0.45, 0.46 + (top_z - 0.46) * 0.62))
    make_sweep(f"PlantStem{k}", [(bx, by, 0.455), mid, tip],
               [0.017, 0.012, 0.005], M["stem"], sides=8, samples_per_seg=5, char=False)
    for j in range(3):
        lc = tip + Vector((rnd_plant.uniform(-0.12, 0.12), rnd_plant.uniform(-0.07, 0.04),
                           rnd_plant.uniform(-0.16, 0.06)))
        if j == 1:
            lc = mid + Vector((math.cos(ang) * rnd_plant.uniform(0.06, 0.16), -0.03, 0.06))
        yaw = ang + rnd_plant.uniform(-0.9, 0.9)
        tilt_x = rnd_plant.uniform(-0.55, 0.55)
        tilt_y = rnd_plant.uniform(-0.65, 0.65)
        make_ellipsoid(f"PlantLeaf{k}_{j}", lc, (rnd_plant.uniform(0.082, 0.115),
                                                rnd_plant.uniform(0.014, 0.022),
                                                rnd_plant.uniform(0.128, 0.168)),
                       M["leaf"] if (k + j) % 3 else M["leaf2"], segments=18, rings=10,
                       rot=(tilt_x, tilt_y, yaw), char=False)

# ------------------------------------------------------------------ lighting, world, camera, render

LIGHT_COL = bpy.data.collections.get("StudioLights")
ACTIVE_COL = LIGHT_COL
world = bpy.data.worlds.new("DannyStudioWorld")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
bg.inputs["Color"].default_value = srgb(216, 202, 182)
bg.inputs["Strength"].default_value = 0.26


def add_area(name, loc, target, size, energy, color=(1, 1, 1), shape="DISK"):
    data = bpy.data.lights.new(name, "AREA")
    data.energy = energy
    data.shape = shape
    data.size = size
    data.color = color
    obj = bpy.data.objects.new(name, data)
    link(obj, LIGHT_COL)
    obj.location = loc
    obj.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return obj


add_area("KeyLight", (-1.9, -2.75, 2.65), (0.0, -0.10, 1.38), 2.2, 135, (1.0, 0.93, 0.84))
add_area("FillLight", (1.9, -2.45, 1.95), (0.0, 0.0, 1.32), 2.5, 46, (0.80, 0.88, 1.0))
add_area("RimLight", (0.65, 0.95, 2.75), (0.0, 0.05, 1.55), 1.3, 95, (1.0, 0.86, 0.68))
add_area("WallWash", (-0.75, 0.72, 2.75), (-0.70, 1.29, 1.25), 2.1, 48, (1.0, 0.88, 0.72))

cam_data = bpy.data.cameras.new("DannyCamera")
cam = bpy.data.objects.new("DannyCamera", cam_data)
link(cam, STUDIO_COL)
scene.camera = cam
cam_data.sensor_width = 36.0

scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.use_denoising = True
try:
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
except Exception:
    pass
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.05
scene.cycles.adaptive_min_samples = 4
scene.cycles.max_bounces = 4
scene.cycles.diffuse_bounces = 2
scene.cycles.glossy_bounces = 3
scene.cycles.transmission_bounces = 2
scene.cycles.transparent_max_bounces = 4
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.render.film_transparent = False
scene.render.use_persistent_data = True
scene.view_settings.view_transform = "AgX"
try:
    scene.view_settings.look = "AgX - Punchy"
except Exception as exc:
    print("look fallback:", exc)
scene.view_settings.exposure = -0.05
scene.view_settings.gamma = 1.0

VIEWS = {
    "portrait": {
        "loc": (-0.35, -1.585, 1.770), "target": (0.0, -0.020, 1.726), "lens": 82.5, "fstop": 3.2,
        "name": f"{NAME}_portrait.png", "preview": "preview_portrait.png",
    },
    "full": {
        "loc": (-1.00, -3.64, 1.44), "target": (0.070, -0.155, 1.060), "lens": 56.5, "fstop": 4.2,
        "name": f"{NAME}_fullbody.png", "preview": "preview_full.png",
    },
}


def aim_camera(loc, target, lens=70.0, fstop=3.2, res=(760, 950), samples=18):
    cam.location = loc
    direction = Vector(target) - Vector(loc)
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = lens
    cam.data.dof.use_dof = True
    cam.data.dof.focus_distance = direction.length
    cam.data.dof.aperture_fstop = fstop
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.cycles.samples = samples


def render_view(view_key, preview=False):
    v = VIEWS[view_key]
    res = (520, 650) if preview else (760, 950)
    samples = 8 if preview else 18
    aim_camera(v["loc"], v["target"], v["lens"], v["fstop"], res, samples)
    fname = v["preview"] if preview else v["name"]
    scene.render.filepath = os.path.join(OUT_DIR, fname)
    t0 = time.time()
    bpy.ops.render.render(write_still=True)
    print(f"RENDERED {fname} {res[0]}x{res[1]} @ {samples} spp in {time.time() - t0:.1f}s")

# ------------------------------------------------------------------ compact rigged game export (2 skinned meshes, vertex colors)

def activate(obj, selected=None):
    for o in list(bpy.context.view_layer.objects):
        try:
            o.select_set(False)
        except Exception:
            pass
    if selected:
        for o in selected:
            try:
                o.select_set(True)
            except Exception:
                pass
    try:
        obj.select_set(True)
    except Exception:
        pass
    bpy.context.view_layer.objects.active = obj


def tri_count(me):
    me.calc_loop_triangles()
    return len(me.loop_triangles)


def decimate_obj(obj, target_tris):
    cur = tri_count(obj.data)
    if cur <= target_tris:
        return cur
    ratio = max(0.02, min(1.0, target_tris / float(cur)))
    activate(obj)
    dec = obj.modifiers.new("GameDecimate", "DECIMATE")
    dec.decimate_type = "COLLAPSE"
    dec.ratio = ratio
    dec.use_collapse_triangulate = True
    try:
        bpy.ops.object.modifier_apply(modifier=dec.name)
    except Exception as exc:
        print("decimate failed", obj.name, exc)
        try:
            obj.modifiers.remove(dec)
        except Exception:
            pass
    return tri_count(obj.data)


def make_vc_material():
    name = f"{CAP}_VertexColor"
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    for l in list(bsdf.inputs["Base Color"].links):
        nt.links.remove(l)
    attr = nt.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    attr.location = (-320, 180)
    nt.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.62
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.35
    mat.use_backface_culling = False
    GAME_COLORS[name] = (1.0, 1.0, 1.0, 1.0)
    return mat


def bake_vertex_color(obj, vc_mat):
    me = obj.data
    mat_names = [m.name if m else "" for m in me.materials]
    cols = [(1.0, 1.0, 1.0, 1.0)] * len(me.loops)
    fallback = (0.5, 0.5, 0.5, 1.0)
    if len(mat_names) == 1:
        c = GAME_COLORS.get(mat_names[0], fallback)
        cols = [c] * len(me.loops)
    else:
        for poly in me.polygons:
            mi = poly.material_index
            mname = mat_names[mi] if mi < len(mat_names) else ""
            c = GAME_COLORS.get(mname, fallback)
            for li in poly.loop_indices:
                cols[li] = c
    old = me.color_attributes.get("Col")
    if old is not None:
        me.color_attributes.remove(old)
    ca = me.color_attributes.new(name="Col", type="FLOAT_COLOR", domain="CORNER")
    flat = []
    for c in cols:
        flat.extend((c[0], c[1], c[2], c[3] if len(c) > 3 else 1.0))
    ca.data.foreach_set("color", flat)
    me.color_attributes.active_color = ca
    me.color_attributes.active_color_index = 0
    me.color_attributes.render_color_index = 0
    me.materials.clear()
    me.materials.append(vc_mat)
    for poly in me.polygons:
        poly.material_index = 0
    me.update()


def classify_group(name):
    if name.startswith("Bag"):
        return "Prop"
    if name.startswith(("Hair", "Sideburn", "Fringe", "TopLock", "SideLock", "BackLock", "Wisp",
                        "TopWave", "Brow", "Mustache", "ChinHair", "SoulHair", "JawScruff")):
        return "Hair"
    if name.startswith(("DannyHead", "Ear", "EyeWhite", "Iris", "Pupil", "Glint", "UpperLid",
                        "UpperHood", "LashLine", "LidCrease", "LowerLid", "Nostril", "UpperLip",
                        "LowerLip", "MouthLine", "MouthCavity", "SmileCorner", "Tooth", "Neck",
                        "WristSkin", "Hand", "Watch")):
        return "Body"
    return "Clothes"


def verify_weights(obj, bone_names):
    allowed = set(bone_names)
    bad_groups = [vg.name for vg in obj.vertex_groups if vg.name not in allowed]
    unweighted = 0
    non_normal = 0
    for v in obj.data.vertices:
        total = 0.0
        for g in v.groups:
            if g.weight > 1e-5:
                total += g.weight
        if total < 0.01:
            unweighted += 1
        elif abs(total - 1.0) > 0.03:
            non_normal += 1
    return {"verts": len(obj.data.vertices), "bad_groups": bad_groups, "unweighted": unweighted, "non_normalized": non_normal}


def validate_glb(path, expected_bones, expected_meshes=("Danny_Character", "Danny_Pistol")):
    data = open(path, "rb").read()
    magic, version, total = struct.unpack("<4sII", data[:12])
    assert magic == b"glTF" and version == 2, "not a GLB v2"
    jlen, jtype = struct.unpack("<II", data[12:20])
    j = json.loads(data[20:20 + jlen].decode("utf-8"))
    nodes = j.get("nodes", [])
    meshes = j.get("meshes", [])
    skins = j.get("skins", [])
    mats = j.get("materials", [])
    accessors = j.get("accessors", [])
    prim_info = []
    total_tris = 0
    for m in meshes:
        prims = m.get("primitives", [])
        for pr in prims:
            attrs = sorted(pr.get("attributes", {}).keys())
            if "indices" in pr:
                cnt = accessors[pr["indices"]]["count"]
            else:
                cnt = accessors[pr["attributes"]["POSITION"]]["count"]
            tris = cnt // 3
            total_tris += tris
            prim_info.append({"mesh": m.get("name"), "attributes": attrs, "material": pr.get("material"),
                              "tris": tris, "has_color0": "COLOR_0" in attrs})
    joints = len(skins[0].get("joints", [])) if skins else 0
    joint_names = []
    if skins:
        joint_names = [nodes[i].get("name") for i in skins[0].get("joints", [])]
    info = {
        "file_bytes": len(data),
        "bytes_mb": round(len(data) / (1024 * 1024), 3),
        "nodes": len(nodes),
        "node_names": [n.get("name") for n in nodes],
        "meshes": len(meshes),
        "mesh_names": [m.get("name") for m in meshes],
        "skins": len(skins),
        "joints": joints,
        "joint_names": joint_names,
        "materials": len(mats),
        "material_names": [m.get("name") for m in mats],
        "primitives": prim_info,
        "animations": len(j.get("animations", [])),
        "total_tris": total_tris,
    }
    assert info["meshes"] == 2, info
    assert info["skins"] == 1, info
    assert info["joints"] == 17, info
    assert sorted(joint_names) == sorted(expected_bones), (joint_names, expected_bones)
    assert len(meshes) == 2 and all(len(m.get("primitives", [])) == 1 for m in meshes), "expected 1 primitive per mesh"
    assert all(p["has_color0"] for p in prim_info), "COLOR_0 missing"
    assert all({"JOINTS_0", "WEIGHTS_0"}.issubset(set(p["attributes"])) for p in prim_info), "skinning attrs missing"
    assert info["materials"] == 1, "expected one shared vertex-color material"
    assert info["animations"] == 0, "animations should be off"
    assert info["total_tris"] < 30000, info["total_tris"]
    assert info["file_bytes"] < 2_000_000, info["file_bytes"]
    assert set(expected_meshes).issubset(set(info["mesh_names"])), info["mesh_names"]
    return info


def render_gamecheck():
    """Quick A-pose check render from the consolidated game scene (after game blend is saved)."""
    global ACTIVE_COL
    check_col = bpy.context.scene.collection
    ACTIVE_COL = check_col
    # neutral gray world + floor + 3 lights, all temporary (never saved into the game blend)
    w = bpy.data.worlds.new("GameCheckWorld")
    w.use_nodes = True
    bgn = w.node_tree.nodes.get("Background")
    bgn.inputs["Color"].default_value = (0.30, 0.31, 0.33, 1.0)
    bgn.inputs["Strength"].default_value = 0.55
    scene.world = w
    gm = bpy.data.materials.new("GameCheckFloorMat")
    gm.use_nodes = True
    gb = gm.node_tree.nodes.get("Principled BSDF")
    gb.inputs["Base Color"].default_value = (0.22, 0.21, 0.20, 1.0)
    gb.inputs["Roughness"].default_value = 0.8
    floor = make_mesh("GameCheckFloor", [(-5, -5, 0), (5, -5, 0), (5, 5, 0), (-5, 5, 0)],
                      [(0, 1, 2, 3)], gm, smooth=False, recalc=False, char=False)
    lcol = check_col
    ACTIVE_COL = lcol
    for nm, loc, tgt, size, energy, color in (
            ("CheckKey", (-2.0, -2.8, 2.6), (0, -0.1, 1.2), 2.2, 180, (1.0, 0.95, 0.9)),
            ("CheckFill", (2.0, -2.4, 1.8), (0, 0, 1.15), 2.4, 65, (0.82, 0.88, 1.0)),
            ("CheckRim", (0.6, 1.0, 2.6), (0, 0, 1.3), 1.4, 120, (1.0, 0.92, 0.8))):
        ld = bpy.data.lights.new(nm, "AREA")
        ld.energy = energy
        ld.shape = "DISK"
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(nm, ld)
        lcol.objects.link(lo)
        lo.location = loc
        lo.rotation_euler = (Vector(tgt) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    cdata = bpy.data.cameras.new("GameCheckCamera")
    cobj = bpy.data.objects.new("GameCheckCamera", cdata)
    lcol.objects.link(cobj)
    scene.camera = cobj
    loc = Vector((-1.15, -4.05, 1.36))
    tgt = Vector((0.08, -0.10, 0.985))
    cobj.location = loc
    cobj.rotation_euler = (tgt - loc).to_track_quat("-Z", "Y").to_euler()
    cdata.lens = 55.0
    scene.render.resolution_x, scene.render.resolution_y = 600, 750
    scene.render.resolution_percentage = 100
    scene.cycles.samples = 12
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = 0.35
    scene.render.filepath = os.path.join(OUT_DIR, f"{NAME}_gamecheck.png")
    t0 = time.time()
    bpy.ops.render.render(write_still=True)
    print(f"RENDERED gamecheck in {time.time() - t0:.1f}s")


def export_character_glb():
    clear_pose(RIG)
    os.makedirs(MODELS_DIR, exist_ok=True)
    vc_mat = make_vc_material()
    groups = {"Body": [], "Clothes": [], "Hair": [], "Prop": []}
    for obj in list(CHAR_OBJS):
        if obj.name in bpy.data.objects and obj.type == "MESH":
            groups[classify_group(obj.name)].append(obj)
    print("EXPORT GROUPS:", {k: len(v) for k, v in groups.items()})
    if "--stats" in sys.argv:
        rows = []
        for gname, objs in groups.items():
            for o in objs:
                rows.append((classify_group(o.name), tri_count(o.data), o.name))
        rows.sort(key=lambda t: -t[1])
        print("TOP SOURCE TRIS:")
        for g, t, n in rows[:70]:
            print(f"  {g:8s} {t:6d}  {n}")
        return

    deform = rig_deform_test(RIG)
    # apply non-armature modifiers, detach from the rig, bake transforms, then decimate/join
    source_tris = {}
    for gname, objs in groups.items():
        source_tris[gname] = 0
        for obj in objs:
            activate(obj)
            for mod in list(obj.modifiers):
                if mod.type == "ARMATURE":
                    obj.modifiers.remove(mod)
            for mod in list(obj.modifiers):
                try:
                    bpy.ops.object.modifier_apply(modifier=mod.name)
                except Exception as exc:
                    print("modifier apply failed:", obj.name, mod.name, exc)
                    try:
                        obj.modifiers.remove(mod)
                    except Exception:
                        pass
            if obj.parent is not None:
                bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
            activate(obj)
            bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
            source_tris[gname] += tri_count(obj.data)

    # use vertex color as the *only* material on every part
    for objs in groups.values():
        for obj in objs:
            bake_vertex_color(obj, vc_mat)

    targets = {"Body": 7900, "Clothes": 8500, "Hair": 9500, "Prop": 1080}
    RULES = {
        "Body": [
            ("DannyHead", 0.0, 3100), ("Glint", 1.0, 0), ("EyeWhite", 0.42, 80), ("Iris", 0.40, 60),
            ("Pupil", 0.40, 50), ("UpperLip", 0.52, 60), ("LowerLip", 0.52, 80),
            ("MouthLine", 0.50, 50), ("SmileCorner", 1.0, 0), ("MouthCavity", 1.0, 0),
            ("UpperLid", 0.45, 40), ("LashLine", 0.50, 40), ("LowerLid", 0.45, 40),
            ("Hand", 0.32, 40), ("Wrist", 0.35, 40), ("Watch", 0.32, 40),
            ("Ear", 0.42, 50), ("Neck", 0.45, 50),
        ],
        "Clothes": [
            ("HoodAntenna", 1.0, 0), ("HoodBandSeam", 0.25, 100), ("HoodLining", 0.25, 100),
            ("HoodRim", 0.28, 200), ("HoodSeam", 0.25, 60), ("Hood", 0.30, 600),
            ("OnesieHem", 1.0, 0), ("OnesieTorso", 0.55, 300), ("TeeV", 1.0, 0),
            ("ZipperV", 0.75, 80), ("ZipperCenterTape", 0.60, 100), ("ZipperTeeth", 0.55, 80),
            ("ZipperSlider", 0.70, 30), ("ZipperPull", 0.70, 30), ("PocketSeam", 0.70, 40),
            ("Sunglass", 0.75, 30), ("SleeveCap", 0.40, 120), ("SleeveBlouse", 0.40, 120),
            ("SleeveCuff", 0.35, 180), ("Sleeve", 0.40, 350), ("LegCuff", 0.35, 180),
            ("LegSeam", 0.45, 50), ("Leg", 0.40, 380), ("OnesieHips", 0.45, 140),
            ("ShoeUpper", 0.12, 300), ("ShoeSole", 0.45, 80), ("ShoeTread", 0.45, 80),
            ("Shoe", 0.60, 30),
        ],
        "Hair": [
            ("HairFadeCap", 0.35, 150), ("HairCrown", 0.35, 120), ("Brow", 0.45, 60),
            ("Mustache", 0.45, 50), ("Sideburn", 0.50, 30),
        ],
        "Prop": [
            ("BagBody", 0.30, 300), ("BagStrap", 0.35, 60), ("BagPocket", 0.35, 150),
            ("BagHandleGrip", 0.60, 50), ("BagHandle", 0.50, 120), ("Bag", 0.45, 20),
        ],
    }
    DEFAULT_RULE = {"Body": (0.35, 50), "Clothes": (0.30, 40), "Hair": (0.30, 35), "Prop": (0.40, 20)}

    def floor_for(gname, name, cur):
        if cur <= 60:
            return cur
        for pref, pct, absf in RULES.get(gname, []):
            if name.startswith(pref):
                if pct >= 1.0:
                    return cur
                return min(cur, max(absf, int(round(cur * pct))))
        pct, absf = DEFAULT_RULE[gname]
        return min(cur, max(absf, int(round(cur * pct))))

    results = {}
    merged = {}
    TRI_ATTR = "Col"

    for gname, objs in groups.items():
        if not objs:
            continue
        target = targets[gname]
        tris_now = {o.name: tri_count(o.data) for o in objs}
        total_now = sum(tris_now.values())
        floors = {o.name: floor_for(gname, o.name, tris_now[o.name]) for o in objs}
        reserved = sum(floors.values())
        if total_now <= target:
            ratio = 1.0
        elif reserved >= target:
            ratio = 0.0
        else:
            ratio = (target - reserved) / float(total_now - reserved)
        print(f"BUDGET {gname}: source={total_now} target={target} floors={reserved} rest_ratio={ratio:.3f}")
        for o in objs:
            cur = tris_now[o.name]
            want = floors[o.name] + int(round((cur - floors[o.name]) * ratio))
            if want < cur:
                decimate_obj(o, max(8, want))
        # join the group (vertex groups merge by name; single material already set)
        activate(objs[0], objs)
        bpy.ops.object.join()
        g = bpy.context.view_layer.objects.active
        g.name = f"_G_{gname}"
        g.data.name = f"_G_{gname}"
        cur = tri_count(g.data)
        # only trim if floors pushed the group well past its budget; never crush protected shells
        if cur > target * 1.12:
            decimate_obj(g, target)
        g.data.materials.clear()
        g.data.materials.append(vc_mat)
        ca = g.data.color_attributes.get(TRI_ATTR)
        if ca is None:
            raise RuntimeError(f"vertex color attribute lost during decimation of {gname}")
        g.data.color_attributes.active_color = ca
        g.data.color_attributes.active_color_index = 0
        g.data.color_attributes.render_color_index = 0
        set_smooth(g, True)
        results[gname] = {"tris_before": source_tris[gname], "tris_after": tri_count(g.data),
                          "materials": 1, "objects_merged": len(objs), "floors_reserved": reserved,
                          "rest_ratio": round(ratio, 3)}
        merged[gname] = g
        print("MERGED GROUP", gname, source_tris[gname], "->", tri_count(g.data), "tris")

    # final 2 skinned meshes sharing one 17-bone armature
    char_objs = [merged["Body"], merged["Clothes"], merged["Hair"]]
    activate(char_objs[0], char_objs)
    bpy.ops.object.join()
    character = bpy.context.view_layer.objects.active
    character.name = f"{CAP}_Character"
    character.data.name = f"{CAP}_Character"
    prop = merged["Prop"]
    prop.name = f"{CAP}_Pistol"
    prop.data.name = f"{CAP}_Pistol"
    final_meshes = [character, prop]
    for obj in final_meshes:
        obj.data.materials.clear()
        obj.data.materials.append(vc_mat)
        ca = obj.data.color_attributes.get(TRI_ATTR)
        obj.data.color_attributes.active_color = ca
        obj.data.color_attributes.active_color_index = 0
        obj.data.color_attributes.render_color_index = 0
        obj.data.name = obj.name
        set_smooth(obj, True)
        obj.parent = RIG
        obj.matrix_parent_inverse = Matrix.Identity(4)
        for mod in list(obj.modifiers):
            if mod.type == "ARMATURE":
                obj.modifiers.remove(mod)
        mod = obj.modifiers.new("DannyArmature", "ARMATURE")
        mod.object = RIG
        mod.use_vertex_groups = True
        obj["skinned_to"] = RIG.name
    bpy.context.view_layer.update()

    char_ok = True
    weight_stats = {}
    for obj in final_meshes:
        weight_stats[obj.name] = verify_weights(obj, BONE_NAMES)
        if weight_stats[obj.name]["bad_groups"] or weight_stats[obj.name]["unweighted"]:
            char_ok = False
        print("WEIGHT CHECK", obj.name, weight_stats[obj.name])
    assert char_ok, weight_stats
    remaining_char_meshes = [o.name for o in bpy.data.objects if o.type == "MESH" and o.parent == RIG and o not in final_meshes]
    assert not remaining_char_meshes, remaining_char_meshes

    tris_character = tri_count(character.data)
    tris_prop = tri_count(prop.data)
    total_tris = tris_character + tris_prop
    results_final = {
        f"{CAP}_Character": {"tris_before": sum(results[k]["tris_before"] for k in ("Body", "Clothes", "Hair")),
                             "tris_after": tris_character,
                             "materials": 1,
                             "groups": {k: {"tris_before": results[k]["tris_before"], "tris_after": results[k]["tris_after"]}
                                        for k in ("Body", "Clothes", "Hair")}},
        f"{CAP}_Pistol": {"tris_before": results["Prop"]["tris_before"], "tris_after": tris_prop,
                          "materials": 1, "prop": "black canvas backpack (handL hideable slot)"},
    }

    # strip the editorial studio so the game blend is compact: rig + 2 skinned meshes only
    for col in (STUDIO_COL, LIGHT_COL):
        for o in list(col.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.collections.remove(col)
    scene.camera = None
    game_world = bpy.data.worlds.new("DannyGameWorld")
    game_world.use_nodes = True
    game_world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.045, 0.05, 0.055, 1.0)
    game_world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.6
    scene.world = game_world
    try:
        bpy.data.orphans_purge(do_recursive=True)
    except Exception as exc:
        print("orphan purge skipped:", exc)
    bpy.context.view_layer.update()
    clear_pose(RIG)
    activate(RIG, final_meshes)
    bpy.ops.wm.save_as_mainfile(filepath=GAME_BLEND)
    print("SAVED", GAME_BLEND)

    # export selection: rig + the two consolidated skinned meshes
    activate(RIG, final_meshes)
    bpy.context.view_layer.update()
    kwargs = dict(
        filepath=GLB_PATH,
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
        export_normals=True,
        export_tangents=False,
        export_vertex_color="ACTIVE",
        export_all_vertex_colors=False,
        export_active_vertex_color_when_no_material=True,
        export_influence_nb=4,
        export_all_influences=False,
        export_extras=False,
    )
    try:
        bpy.ops.export_scene.gltf(**kwargs)
    except TypeError as exc:
        print("glTF export fallback (kwarg):", exc)
        for k in ("export_all_vertex_colors", "export_texcoords", "export_tangents", "export_extras"):
            kwargs.pop(k, None)
        bpy.ops.export_scene.gltf(**kwargs)

    info = validate_glb(GLB_PATH, BONE_NAMES)
    print("GLB VALIDATED:", json.dumps(info, indent=2))
    meta = {
        "character": "Danny",
        "source": "pc487/blender/danny_player.py",
        "reference_outfit": "neon lime-green alien onesie (hood up), cream zip, charcoal tee, chest sunglasses, black watch, washed-black backpack, black/lime sneakers",
        "rest_pose": "A-pose (arms ~35 deg from body), facing -Y in Blender, Y-up in glTF",
        "height_m": 2.07,
        "meshes": results_final,
        "total_tris": total_tris,
        "bones": BONE_NAMES,
        "bone_count": 17,
        "skeleton": RIG.name,
        "vertex_color_attribute": "Col (CORNER, FLOAT_COLOR, linear RGBA)",
        "game_material": vc_mat.name,
        "prop_slot": {
            "node": f"{CAP}_Pistol", "hand_bone": "handL",
            "contents": "washed-black canvas backpack with brown leather patches/pulls (the photo prop; no firearm appears in the reference photos)",
            "hideable": True,
        },
        "weight_stats": weight_stats,
        "deform_test": deform,
        "glb": info,
        "notes": [
            "Named *_Pistol to match the PC487 two-mesh export convention; it is the hideable handL prop slot and contains Danny's backpack.",
            "High-res source scene keeps the rich procedural materials; the game export bakes material base colors into vertex colors and uses one material per mesh.",
        ],
    }
    with open(META_PATH, "w", encoding="utf-8") as fh:
        json.dump(meta, fh, indent=2)
    print("WROTE", META_PATH)

    # fresh quick A-pose check render from the consolidated scene
    if "--no-gamecheck" not in sys.argv:
        render_gamecheck()
    print("GAME EXPORT COMPLETE:", GLB_PATH)


# ------------------------------------------------------------------ entry point

def save_highres_blend():
    clear_pose(RIG)
    v = VIEWS["portrait"]
    aim_camera(v["loc"], v["target"], v["lens"], v["fstop"], (760, 950), 18)
    scene.render.filepath = os.path.join(OUT_DIR, v["name"])
    bpy.ops.wm.save_as_mainfile(filepath=HIGH_BLEND)
    print("SAVED", HIGH_BLEND)


args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if not args:
    args = ["--preview"]
do_preview = "--preview" in args
preview_portrait_only = "--preview-portrait" in args
preview_full_only = "--preview-full" in args
do_all = "--all" in args
do_portrait = "--portrait" in args or do_all
do_full = "--full" in args or do_all
do_save = "--save" in args or "--save-highres" in args or do_all
do_export = "--export-glb" in args or do_all

if "--check-rig" in args:
    print("RIG CHECK:", RIG.name, len(RIG.data.bones), "bones:", [b.name for b in RIG.data.bones])
    print("DEFORM:", rig_deform_test(RIG))

if do_preview or preview_portrait_only or preview_full_only:
    apply_hero_pose(RIG)
    print("HERO POSE:", bone_pose_report(RIG))
    if do_preview or preview_portrait_only:
        render_view("portrait", preview=True)
    if do_preview or preview_full_only:
        render_view("full", preview=True)
    clear_pose(RIG)

if do_portrait or do_full:
    apply_hero_pose(RIG)
    print("HERO POSE:", bone_pose_report(RIG))
    if do_portrait:
        render_view("portrait", preview=False)
    if do_full:
        render_view("full", preview=False)
    clear_pose(RIG)

if do_save:
    save_highres_blend()

if do_export:
    export_character_glb()

print("DONE")
