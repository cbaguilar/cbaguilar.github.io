"""Christian — stylized PC487 player character built from code (Blender 5.3).

Likeness cues read from the reference photos:
  * warm light-medium olive/tan skin, oval face with a strong, friendly square-ish jaw,
    full smiling cheeks, a rounded medium nose, hazel-green almond eyes and thick dark brows
  * dark brown/black hair: short tapered sides/sideburns, thick swept-up volume on top
  * black browline "Clubmaster" glasses with thin silver lower rims, bridge and temples
  * broad, warm, clean-shaven closed-lip smile (friendly, never toothy/uncanny)
  * relaxed, confident, athletic-medium build and posture
  * signature frog bucket hat requested by the user: leaf-green cotton twill, two frog-eye
    bumps with white felt discs and black star pupils, black stitched smile + star end stitches

Iconic casual outfit (photo 4, with the frog hat from the request):
  * oversized golden-tan graphic hoodie (retro stacked concentric sun rings + small words),
    kangaroo pocket, drawstrings, ribbed cuffs/hem and hood down behind the neck
  * slate-blue over-ear headphones resting around the neck
  * baggy olive-grey cargo trousers, chunky grey/cream sneakers
  * thin silver chain, small coral-red bead bracelet on the left wrist

The character is authored directly in a relaxed A-pose (no pose-rebinding step): Z up,
facing -Y in Blender (so +Z forward in glTF/Babylon), left side = +X, right hand = handR.
Nominal height is ~1.89 m to the frog-eye tips; the runtime wraps the GLB at 1.06x so the
in-game character is ~2.00 m, with soles on y=0.

Run headless:
  ~/.local/bin/blender -b --python pc487/blender/christian_player.py -- --preview
  ~/.local/bin/blender -b --python pc487/blender/christian_player.py -- --portrait --full
  ~/.local/bin/blender -b --python pc487/blender/christian_player.py -- --all
  ~/.local/bin/blender -b --python pc487/blender/christian_player.py -- --export-glb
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
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

NAME = "christian"
CAP = "Christian"
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(SCRIPT_DIR, "renders", NAME)
MODELS_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "assets", "models"))
HIGH_BLEND = os.path.join(SCRIPT_DIR, f"{NAME}_player.blend")
GAME_BLEND = os.path.join(SCRIPT_DIR, f"{NAME}_player_game.blend")
GLB_PATH = os.path.join(MODELS_DIR, f"{NAME}_player.glb")
META_PATH = os.path.join(MODELS_DIR, f"{NAME}_player.meta.json")
FONT_SCRIPT = "/usr/share/fonts/opentype/urw-base35/Z003-MediumItalic.otf"
FONT_SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
os.makedirs(OUT_DIR, exist_ok=True)

GAME_COLORS = {}      # material name -> linear RGBA baked into COLOR_0
CHAR_OBJS = []        # every skinned character mesh part (pre-consolidation)
PROP_OBJS = []        # hideable handR prop parts -> <Cap>_Pistol
RIG_OBJS = {}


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
             noise=None, sheen=0.0, game_color=None):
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
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if noise:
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
    if obj is not None and obj.type == "MESH":
        if character:
            CHAR_OBJS.append(obj)
        else:
            PROP_OBJS.append(obj)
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
    """axes = (x_axis, y_axis, z_axis) world directions for local X/Y/Z."""
    ax, ay, az = [Vector(a).normalized() for a in axes]
    m = Matrix.Identity(4)
    for i in range(3):
        m[i][0] = ax[i]
        m[i][1] = ay[i]
        m[i][2] = az[i]
        m[i][3] = Vector(center)[i]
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


def make_torus(name, center, axis, major_r, tube_r, mat, major_seg=28, minor_seg=10,
               scale_u=1.0, scale_v=1.0, char=True):
    center = Vector(center)
    n = Vector(axis).normalized()
    ref = Vector((0, 0, 1)) if abs(n.z) < 0.9 else Vector((0, 1, 0))
    u = n.cross(ref).normalized()
    v = n.cross(u).normalized()
    verts, faces = [], []
    for i in range(major_seg):
        a = 2 * math.pi * i / major_seg
        c = center + u * (math.cos(a) * major_r * scale_u) + v * (math.sin(a) * major_r * scale_v)
        radial = (u * (math.cos(a) / max(scale_u, 1e-4)) + v * (math.sin(a) / max(scale_v, 1e-4))).normalized()
        for j in range(minor_seg):
            b = 2 * math.pi * j / minor_seg
            verts.append(c + radial * (math.cos(b) * tube_r) + n * (math.sin(b) * tube_r))
    for i in range(major_seg):
        a = i * minor_seg
        b = ((i + 1) % major_seg) * minor_seg
        for j in range(minor_seg):
            jn = (j + 1) % minor_seg
            faces.append((a + j, a + jn, b + jn, b + j))
    return make_mesh(name, verts, faces, mat, smooth=True, char=char)


def make_ribbed_cuff(name, p1, p2, radius, mat, ribs=10, depth=0.0032, sides=28, char=True):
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
        if ir == 0 or ir == rings - 1:
            radial -= depth * 0.55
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
    c0 = len(verts); verts.append(p1)
    c1 = len(verts); verts.append(p2)
    last = (rings - 1) * sides
    for s in range(sides):
        sn = (s + 1) % sides
        faces.append((c0, sn, s))
        faces.append((c1, last + s, last + sn))
    return make_mesh(name, verts, faces, mat, smooth=True, char=char)


def make_ribbed_band_z(name, z0, z1, rx, ry, cy, mat, ribs=34, depth=0.0028, sides=96,
                       rows=5, char=True):
    verts, faces = [], []
    for ir in range(rows):
        t = ir / (rows - 1)
        z = z0 + (z1 - z0) * t
        taper = 1.0 - 0.015 * (abs(t - 0.5) * 2) ** 2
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
    c0 = len(verts); verts.append((0, cy, z0))
    c1 = len(verts); verts.append((0, cy, z1))
    last = (rows - 1) * sides
    for s in range(sides):
        sn = (s + 1) % sides
        faces.append((c0, sn, s))
        faces.append((c1, last + s, last + sn))
    return make_mesh(name, verts, faces, mat, smooth=True, char=char)


def make_text_mesh(name, body, font_path, size, mat, align="CENTER", char=True):
    curve = bpy.data.curves.new(name + "_curve", "FONT")
    curve.body = body
    curve.size = size
    curve.align_x = align
    curve.align_y = "CENTER"
    curve.extrude = 0.0
    curve.resolution_u = 3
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
    return make_mesh(name, [tuple(v) for v in verts], faces, mat, smooth=False, recalc=False, char=char)


def make_flat_disc(name, center, axes, radius, thickness, mat, segs=28, char=True):
    """Closed solid disc/coin (axes = u, v in-plane, n normal)."""
    c = Vector(center)
    u, v, n = [Vector(a).normalized() for a in axes]
    verts, faces = [], []
    for side, off in ((0, -thickness * 0.5), (1, thickness * 0.5)):
        for ring_r, zoff in ((radius, 0.0),):
            for s in range(segs):
                a = 2 * math.pi * s / segs
                verts.append(c + u * (math.cos(a) * ring_r) + v * (math.sin(a) * ring_r) + n * (off + zoff))
    # centre fan vertices
    for off in (-thickness * 0.5, thickness * 0.5):
        verts.append(c + n * off)
    front_c = 2 * segs
    back_c = 2 * segs + 1
    for s in range(segs):
        sn = (s + 1) % segs
        faces.append((front_c, s, sn))
        faces.append((back_c, segs + sn, segs + s))
        faces.append((s, segs + s, segs + sn, sn))
    return make_mesh(name, verts, faces, mat, smooth=True, char=char)


def make_star_disc(name, center, axes, r_outer, r_inner, points, thickness, mat, char=True):
    """Closed extruded n-point star in the plane (u, v), extruded along n."""
    c = Vector(center)
    u, v, n = [Vector(a).normalized() for a in axes]
    count = points * 2
    verts, faces = [], []
    for off in (-thickness * 0.5, thickness * 0.5):
        for k in range(count):
            a = 2 * math.pi * k / count + math.pi / 2
            rr = r_outer if k % 2 == 0 else r_inner
            verts.append(c + u * (math.cos(a) * rr) + v * (math.sin(a) * rr) + n * off)
        verts.append(c + n * off)
    cf, cb = 2 * count, 2 * count + 1
    for k in range(count):
        kn = (k + 1) % count
        faces.append((cf, k, kn))
        faces.append((cb, count + kn, count + k))
        faces.append((k, count + k, count + kn, kn))
    return make_mesh(name, verts, faces, mat, smooth=False, char=char)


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
    return make_mesh(name, verts, faces, mat, smooth=False, bevel=bevel, bevel_segments=2,
                     recalc=True, char=char)


def build_shoe_surface(name, rings, mat, segments=24, samples=5, sides_sign=1, char=True):
    """Loft closed rings along an arbitrary centreline; rings = list of (center, rx, ry)."""
    centers = [Vector(r[0]) for r in rings]
    samples = catmull_chain(centers, samples)
    # interpolate radii along samples
    rx, ry = [], []
    n = len(rings) - 1
    for i in range(len(samples)):
        u = i / (len(samples) - 1) * n
        i0 = min(n - 1, int(u))
        t = u - i0
        t = t * t * (3 - 2 * t)
        rx.append(rings[i0][1] * (1 - t) + rings[i0 + 1][1] * t)
        ry.append(rings[i0][2] * (1 - t) + rings[i0 + 1][2] * t)
    verts, faces = [], []
    prev_u = None
    for k, c in enumerate(samples):
        if k == 0:
            tan = (samples[1] - samples[0]).normalized()
        elif k == len(samples) - 1:
            tan = (samples[-1] - samples[-2]).normalized()
        else:
            tan = (samples[k + 1] - samples[k - 1]).normalized()
        ref = Vector((0, 1, 0)) if abs(tan.y) < 0.85 else Vector((1, 0, 0))
        u = tan.cross(ref).normalized()
        if prev_u is not None and u.dot(prev_u) < 0:
            u = -u
        prev_u = u
        v = tan.cross(u).normalized()
        for s in range(segments):
            a = 2 * math.pi * s / segments
            verts.append(c + u * (math.cos(a) * rx[k]) + v * (math.sin(a) * ry[k]))
    for k in range(len(samples) - 1):
        a = k * segments
        b = (k + 1) * segments
        for s in range(segments):
            sn = (s + 1) % segments
            faces.append((a + s, b + s, b + sn, a + sn))
    c0 = len(verts); verts.append(samples[0])
    c1 = len(verts); verts.append(samples[-1])
    last = (len(samples) - 1) * segments
    for s in range(segments):
        sn = (s + 1) % segments
        faces.append((c0, sn, s))
        faces.append((c1, last + s, last + sn))
    return make_mesh(name, verts, faces, mat, smooth=True, char=char)


# ------------------------------------------------------------------ scene + materials

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.name = "ChristianPlayerScene"
CHAR_COL = bpy.data.collections.new("ChristianCharacter")
PROP_COL = bpy.data.collections.new("ChristianProp")
STUDIO_COL = bpy.data.collections.new("Studio")
LIGHT_COL = bpy.data.collections.new("StudioLights")
scene.collection.children.link(CHAR_COL)
scene.collection.children.link(PROP_COL)
scene.collection.children.link(STUDIO_COL)
scene.collection.children.link(LIGHT_COL)
ACTIVE_COL = CHAR_COL

SKIN = srgb(207, 155, 119)
M = {
    # skin / face
    "skin": make_mat("ChristianSkin", SKIN, rough=0.52, subsurface=0.075,
                     subsurface_radius=(1.0, 0.34, 0.18), subsurface_scale=0.035,
                     noise=(95.0, 4.0, 0.035, 0.0018, srgb(194, 142, 106)),
                     game_color=SKIN),
    "skin_dark": make_mat("ChristianSkinInner", srgb(150, 100, 76), rough=0.58,
                          game_color=srgb(150, 100, 76)),
    "skin_lid": make_mat("ChristianEyelid", srgb(190, 137, 103), rough=0.55,
                         game_color=srgb(190, 137, 103)),
    "lip": make_mat("ChristianLips", srgb(170, 102, 92), rough=0.44, subsurface=0.04,
                    subsurface_radius=(1.0, 0.25, 0.18), subsurface_scale=0.02,
                    game_color=srgb(170, 102, 92)),
    "mouth": make_mat("ChristianMouthLine", srgb(78, 42, 36), rough=0.6,
                      game_color=srgb(78, 42, 36)),
    "eye_white": make_mat("ChristianEyeWhite", srgb(233, 226, 216), rough=0.16, coat=0.45,
                          game_color=srgb(233, 226, 216)),
    "iris_outer": make_mat("ChristianIrisOuter", srgb(38, 42, 25), rough=0.20, coat=0.5,
                           game_color=srgb(38, 42, 25)),
    "iris_mid": make_mat("ChristianIrisMid", srgb(92, 106, 61), rough=0.20, coat=0.5,
                         game_color=srgb(92, 106, 61)),
    "iris_inner": make_mat("ChristianIrisInner", srgb(129, 134, 77), rough=0.20, coat=0.5,
                           game_color=srgb(129, 134, 77)),
    "pupil": make_mat("ChristianPupil", srgb(6, 6, 6), rough=0.10,
                      game_color=srgb(6, 6, 6)),
    "glint": make_mat("ChristianEyeGlint", srgb(255, 255, 255), rough=0.05,
                      emission=srgb(255, 255, 255), emission_strength=1.2,
                      game_color=srgb(250, 250, 250)),
    "hair": make_mat("ChristianHair", srgb(23, 18, 15), rough=0.72, sheen=0.08,
                     noise=(165.0, 5.0, 0.40, 0.0022, srgb(40, 30, 23)),
                     game_color=srgb(27, 21, 17)),
    "hair_hi": make_mat("ChristianHairHi", srgb(43, 32, 25), rough=0.70, sheen=0.10,
                        noise=(140.0, 4.0, 0.35, 0.0022, None),
                        game_color=srgb(43, 32, 25)),
    "hair_fade": make_mat("ChristianHairFade", srgb(51, 42, 36), rough=0.86,
                          noise=(240.0, 4.0, 0.25, 0.0014, srgb(34, 27, 23)),
                          game_color=srgb(48, 40, 34)),
    # glasses
    "gl_black": make_mat("GlassesBrowlineBlack", srgb(20, 20, 22), rough=0.27, coat=0.35,
                         game_color=srgb(20, 20, 22)),
    "gl_silver": make_mat("GlassesSilver", srgb(188, 190, 188), metallic=0.82, rough=0.24,
                          game_color=srgb(188, 190, 188)),
    "gl_pad": make_mat("GlassesNosePads", srgb(214, 202, 184), rough=0.42,
                       game_color=srgb(214, 202, 184)),
    # frog bucket hat
    "hat_green": make_mat("FrogHatGreen", srgb(76, 155, 77), rough=0.86, sheen=0.05,
                          noise=(165.0, 4.0, 0.35, 0.0022, srgb(92, 170, 86)),
                          game_color=srgb(80, 157, 78)),
    "hat_green_dark": make_mat("FrogHatSeamGreen", srgb(54, 124, 58), rough=0.88,
                               game_color=srgb(54, 124, 58)),
    "hat_inside": make_mat("FrogHatBrimUnder", srgb(55, 121, 58), rough=0.9,
                           game_color=srgb(55, 121, 58)),
    "hat_white": make_mat("FrogEyeWhiteFelt", srgb(237, 233, 221), rough=0.92,
                          game_color=srgb(237, 233, 221)),
    "hat_black": make_mat("FrogEyeStitchBlack", srgb(22, 25, 21), rough=0.78,
                          game_color=srgb(22, 25, 21)),
    # hoodie
    "hoodie": make_mat("HoodieGoldenTan", srgb(199, 151, 94), rough=0.91, sheen=0.09,
                       noise=(175.0, 5.0, 0.45, 0.0030, srgb(214, 168, 108)),
                       game_color=srgb(199, 151, 94)),
    "hoodie_rib": make_mat("HoodieRibbing", srgb(178, 131, 79), rough=0.93, sheen=0.08,
                           noise=(210.0, 4.0, 0.35, 0.0022, srgb(192, 144, 90)),
                           game_color=srgb(178, 131, 79)),
    "hoodie_pocket": make_mat("HoodiePocketPanel", srgb(189, 142, 87), rough=0.92, sheen=0.08,
                              noise=(190.0, 5.0, 0.40, 0.0028, srgb(202, 156, 99)),
                              game_color=srgb(190, 143, 88)),
    "hoodie_dark": make_mat("HoodieInsideShade", srgb(143, 101, 61), rough=0.92,
                            game_color=srgb(143, 101, 61)),
    "cord": make_mat("HoodieDrawstring", srgb(232, 211, 172), rough=0.80,
                     game_color=srgb(232, 211, 172)),
    "print_yellow": make_mat("PrintSunYellow", srgb(243, 196, 62), rough=0.76,
                             game_color=srgb(243, 196, 62)),
    "print_orange": make_mat("PrintSunOrange", srgb(235, 123, 52), rough=0.76,
                             game_color=srgb(235, 123, 52)),
    "print_pink": make_mat("PrintSunMagenta", srgb(221, 85, 111), rough=0.76,
                           game_color=srgb(221, 85, 111)),
    "print_purple": make_mat("PrintSunPurple", srgb(149, 95, 161), rough=0.76,
                             game_color=srgb(149, 95, 161)),
    "print_teal": make_mat("PrintSunTeal", srgb(53, 154, 160), rough=0.76,
                           game_color=srgb(53, 154, 160)),
    "print_dark": make_mat("PrintInk", srgb(49, 43, 44), rough=0.78,
                           game_color=srgb(49, 43, 44)),
    # headphones
    "hp_blue": make_mat("HeadphonesSlateBlue", srgb(89, 128, 162), rough=0.56, coat=0.12,
                        noise=(120.0, 4.0, 0.25, 0.0018, srgb(104, 142, 176)),
                        game_color=srgb(89, 128, 162)),
    "hp_dark": make_mat("HeadphonesCushionNavy", srgb(49, 73, 98), rough=0.68,
                        game_color=srgb(49, 73, 98)),
    "hp_light": make_mat("HeadphonesTrimBlue", srgb(122, 157, 187), rough=0.46, coat=0.15,
                         game_color=srgb(122, 157, 187)),
    "hp_metal": make_mat("HeadphonesSliderMetal", srgb(61, 66, 74), metallic=0.55, rough=0.35,
                         game_color=srgb(61, 66, 74)),
    # pants
    "pants": make_mat("CargoPantsOliveGrey", srgb(95, 101, 79), rough=0.92, sheen=0.07,
                      noise=(130.0, 5.0, 0.40, 0.0030, srgb(110, 115, 91)),
                      game_color=srgb(95, 101, 79)),
    "pants_dark": make_mat("CargoPantsPocket", srgb(82, 88, 68), rough=0.93, sheen=0.06,
                           noise=(140.0, 4.0, 0.35, 0.0026, srgb(96, 101, 80)),
                           game_color=srgb(82, 88, 68)),
    "pants_seam": make_mat("CargoPantsSeam", srgb(70, 75, 58), rough=0.9,
                           game_color=srgb(70, 75, 58)),
    # sneakers
    "shoe_suede": make_mat("SneakerSuedeGrey", srgb(157, 154, 145), rough=0.86,
                           noise=(180.0, 5.0, 0.35, 0.0024, srgb(173, 170, 160)),
                           game_color=srgb(157, 154, 145)),
    "shoe_mesh": make_mat("SneakerMeshLight", srgb(209, 204, 191), rough=0.88,
                          noise=(210.0, 4.0, 0.25, 0.0018, srgb(220, 216, 204)),
                          game_color=srgb(209, 204, 191)),
    "shoe_midsole": make_mat("SneakerMidsoleCream", srgb(232, 224, 206), rough=0.72,
                             noise=(95.0, 3.0, 0.20, 0.0016, srgb(218, 209, 190)),
                             game_color=srgb(232, 224, 206)),
    "shoe_outsole": make_mat("SneakerOutsoleGum", srgb(118, 104, 88), rough=0.82,
                             game_color=srgb(118, 104, 88)),
    "shoe_lace": make_mat("SneakerLaces", srgb(238, 233, 220), rough=0.82,
                          game_color=srgb(238, 233, 220)),
    "shoe_accent": make_mat("SneakerBlueGreyAccent", srgb(121, 136, 147), rough=0.82,
                            game_color=srgb(121, 136, 147)),
    # small accessories
    "silver": make_mat("ChainSilver", srgb(194, 194, 192), metallic=0.82, rough=0.28,
                       game_color=srgb(194, 194, 192)),
    "bracelet": make_mat("BraceletCoralRed", srgb(190, 72, 58), rough=0.58,
                         game_color=srgb(190, 72, 58)),
    "bracelet_gold": make_mat("BraceletGoldBead", srgb(204, 167, 95), metallic=0.65, rough=0.34,
                              game_color=srgb(204, 167, 95)),
    # prop
    "gun_metal": make_mat("PistolGunmetal", srgb(62, 65, 71), metallic=0.65, rough=0.34,
                          game_color=srgb(62, 65, 71)),
    "gun_grip": make_mat("PistolGrip", srgb(38, 36, 36), rough=0.72,
                         game_color=srgb(38, 36, 36)),
    "gun_accent": make_mat("PistolBrass", srgb(164, 126, 74), metallic=0.45, rough=0.42,
                           game_color=srgb(164, 126, 74)),
    # studio
    "wall": make_mat("StudioWarmPlaster", srgb(235, 225, 210), rough=0.92,
                     noise=(5.0, 5.0, 0.22, 0.008, srgb(220, 207, 188))),
    "arch": make_mat("StudioSageArch", srgb(117, 145, 120), rough=0.86,
                     noise=(9.0, 4.0, 0.22, 0.005, srgb(101, 129, 105))),
    "arch_inner": make_mat("StudioArchCream", srgb(241, 232, 216), rough=0.88,
                           noise=(7.0, 4.0, 0.18, 0.005, srgb(230, 218, 198))),
    "arch_line": make_mat("StudioArchLineArt", srgb(70, 96, 75), rough=0.8),
    "arch_ochre": make_mat("StudioArchOchre", srgb(195, 144, 78), rough=0.8),
    "floor": make_mat("StudioWarmOakFloor", srgb(172, 140, 104), rough=0.62,
                      noise=(3.0, 4.0, 0.30, 0.012, srgb(136, 105, 75))),
    "floor_seam": make_mat("StudioFloorSeam", srgb(124, 96, 68), rough=0.82),
    "baseboard": make_mat("StudioBaseboard", srgb(231, 220, 204), rough=0.72),
    "rug": make_mat("StudioWovenRug", srgb(210, 191, 160), rough=0.94,
                    noise=(60.0, 4.0, 0.35, 0.004, srgb(190, 166, 132))),
    "rug_trim": make_mat("StudioRugTrim", srgb(168, 124, 86), rough=0.92),
    "pot": make_mat("StudioPlanter", srgb(213, 190, 160), rough=0.58,
                    noise=(16.0, 3.0, 0.2, 0.002, srgb(190, 162, 130))),
    "pot_dark": make_mat("StudioPlanterBand", srgb(139, 107, 79), rough=0.65),
    "soil": make_mat("StudioSoil", srgb(57, 44, 34), rough=0.95),
    "leaf": make_mat("StudioLeafGreen", srgb(55, 98, 55), rough=0.55,
                     noise=(12.0, 3.0, 0.25, 0.004, srgb(82, 123, 67)), sheen=0.18),
    "leaf2": make_mat("StudioLeafDeep", srgb(41, 78, 46), rough=0.6,
                      noise=(12.0, 3.0, 0.25, 0.004, srgb(63, 102, 59))),
    "stem": make_mat("StudioPlantStem", srgb(64, 86, 46), rough=0.72),
    "stool": make_mat("StudioStoolOak", srgb(170, 125, 80), rough=0.62,
                      noise=(18.0, 4.0, 0.25, 0.005, srgb(142, 101, 63))),
    "book_red": make_mat("StudioBookRed", srgb(166, 81, 68), rough=0.76),
    "book_cream": make_mat("StudioBookCream", srgb(232, 220, 195), rough=0.8),
    "book_teal": make_mat("StudioBookTeal", srgb(86, 130, 129), rough=0.76),
    "frog_ceramic": make_mat("StudioCeramicFrog", srgb(84, 154, 88), rough=0.32, coat=0.35),
}


def add_cloth_bump(mat, scale=17.0, strength=0.30, distance=0.012, detail=4.0):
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


add_cloth_bump(M["hoodie"], scale=16.0, strength=0.34, distance=0.014)
add_cloth_bump(M["hoodie_rib"], scale=30.0, strength=0.25, distance=0.008)
add_cloth_bump(M["hoodie_pocket"], scale=19.0, strength=0.28, distance=0.010)
add_cloth_bump(M["pants"], scale=24.0, strength=0.28, distance=0.011)
add_cloth_bump(M["pants_dark"], scale=28.0, strength=0.24, distance=0.009)
add_cloth_bump(M["hat_green"], scale=55.0, strength=0.26, distance=0.006)
add_cloth_bump(M["shoe_suede"], scale=65.0, strength=0.25, distance=0.004)
add_cloth_bump(M["shoe_mesh"], scale=85.0, strength=0.22, distance=0.003)


# ------------------------------------------------------------------ proportions + rig landmarks

# Nominal (pre-runtime-scale) landmarks. Runtime scales the whole GLB by 1.06x.
HIP_L = Vector((0.092, 0.004, 0.900))
KNEE_L = Vector((0.096, -0.020, 0.515))
ANKLE_L = Vector((0.094, 0.004, 0.112))
TOE_L = Vector((0.094, -0.165, 0.035))
HIP_R = Vector((-HIP_L.x, HIP_L.y, HIP_L.z))
KNEE_R = Vector((-KNEE_L.x, KNEE_L.y, KNEE_L.z))
ANKLE_R = Vector((-ANKLE_L.x, ANKLE_L.y, ANKLE_L.z))
TOE_R = Vector((-TOE_L.x, TOE_L.y, TOE_L.z))

# A-pose arm chain (left side +X; right is mirrored)
SH_L = Vector((0.205, 0.004, 1.418))
EL_L = Vector((0.358, 0.002, 1.205))
WR_L = Vector((0.482, -0.018, 1.000))
HAND_END_L = Vector((0.525, -0.034, 0.885))
SH_R = Vector((-SH_L.x, SH_L.y, SH_L.z))
EL_R = Vector((-EL_L.x, EL_L.y, EL_L.z))
WR_R = Vector((-WR_L.x, WR_L.y, WR_L.z))
HAND_END_R = Vector((-HAND_END_L.x, HAND_END_L.y, HAND_END_L.z))
SH = {"L": SH_L, "R": SH_R}
EL = {"L": EL_L, "R": EL_R}
WR = {"L": WR_L, "R": WR_R}
HAND_END = {"L": HAND_END_L, "R": HAND_END_R}

HEAD_CZ = 1.658
ZOFF = -0.026
HEAD_TOP = 1.800          # top of the hair cap under the hat
HAT_TOP = 1.880          # crown top + button
FROG_TOP = 1.918         # top of frog eye bumps (nominal; ~2.03 m at runtime 1.06x)


# ------------------------------------------------------------------ smooth analytic head + face

_HEAD_CZ = HEAD_CZ
_HEAD_RX, _HEAD_RY, _HEAD_RZ = 0.0795, 0.0935, 0.113
_HEAD_CY = 0.010
# Soft base displacement under the separate sculpted nose pieces (keeps the cheek/nose
# transition smooth without flattening the nose itself).
_NOSE_H = [(1.612, 0.0), (1.617, 0.004), (1.624, 0.010), (1.631, 0.016), (1.638, 0.014),
           (1.648, 0.010), (1.665, 0.006), (1.685, 0.003), (1.705, 0.001), (1.722, 0.0)]
_NOSE_W = [(1.612, 0.0220), (1.622, 0.0222), (1.632, 0.0190), (1.642, 0.0150),
           (1.652, 0.0120), (1.668, 0.0098), (1.694, 0.0092), (1.722, 0.0110)]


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
    """One clean sculpted head surface: oval skull + smooth Gaussian fields.

    The field centres are expressed in the reference head frame (zr = world z - ZOFF),
    then shifted down by ZOFF so the entire face block sits at Christian's proportions.
    """
    G, sm = _hs_g, _hs_smooth
    cp, sp = math.cos(phi), math.sin(phi)
    st, ct = math.sin(theta), math.cos(theta)
    pole = sm(cp / 0.10)
    x0 = _HEAD_RX * cp * st
    z0 = _HEAD_CZ + _HEAD_RZ * sp
    zr = z0 - ZOFF
    x = x0
    y = _HEAD_CY - _HEAD_RY * cp * ct
    z = z0
    side = 1.0 if st >= 0 else -1.0
    ax = abs(x)
    Jdir = sm((ct + 0.25) / 0.85)
    front = sm((ct - 0.05) / 0.85)
    # defined but friendly jaw and forward lower-face plane (less round than the first pass)
    jaw = G(zr, 1.602, 0.043)
    if cp > 0:
        x += pole * side * (abs(x0) / (_HEAD_RX * max(cp, 0.08))) * 0.0235 * jaw * Jdir
    y -= pole * 0.017 * jaw * Jdir * (0.55 + 0.45 * _hs_clamp(ct))
    # chin: strong rounded chin with a subtle cleft; dropped a little for a longer oval face
    chinmask = G(x, 0.0, 0.045) * Jdir
    z -= pole * 0.0195 * chinmask * G(zr, 1.588, 0.030)
    y -= pole * 0.0075 * chinmask * G(zr, 1.574, 0.022)
    z -= pole * 0.0135 * G(x, 0.0, 0.035) * sm((ct + 0.15) / 0.85) * G(zr, 1.578, 0.020)
    y += pole * 0.0017 * G(x0, 0.0, 0.0055) * G(zr, 1.581, 0.009) * front
    # smooth midface + defined cheekbones, with friendly cheek pads kept controlled
    y -= pole * 0.0070 * G(zr, 1.640, 0.040) * G(ax, 0.033, 0.035) * Jdir
    x += pole * side * 0.0085 * G(zr, 1.654, 0.025) * G(ax, 0.045, 0.024) * Jdir
    y -= pole * 0.0045 * G(zr, 1.648, 0.030) * G(ax, 0.044, 0.026) * Jdir
    y -= pole * 0.0048 * G(zr, 1.628, 0.027) * G(ax, 0.037, 0.022) * Jdir
    x += pole * side * 0.0038 * G(zr, 1.630, 0.027) * G(ax, 0.037, 0.022) * Jdir
    # muzzle, brow ridge, forehead
    y -= pole * 0.0075 * G(zr, 1.600, 0.022) * G(ax, 0.020, 0.030) * Jdir
    y -= pole * 0.0048 * G(zr, 1.692, 0.010) * G(ax, 0.028, 0.030) * Jdir
    y -= pole * 0.0050 * G(zr, 1.725, 0.028) * G(ax, 0.0, 0.070) * front
    # temple planes and soft eye socket recess
    x -= pole * side * 0.004 * G(zr, 1.702, 0.024) * G(ax, 0.060, 0.022)
    y += pole * 0.0048 * G(zr, 1.672, 0.014) * G(ax, 0.034, 0.017) * Jdir
    # integrated straight nose with a soft rounded tip + moderately broad alae
    nh = _hs_keyed(zr, _NOSE_H)
    nw = _hs_keyed(zr, _NOSE_W)
    nose = nh * math.exp(-(x0 / nw) ** 2)
    nose += 0.0018 * G(x0, 0.0, 0.010) * G(zr, 1.632, 0.009)
    nose += 0.0022 * G(ax, 0.0180, 0.0068) * G(zr, 1.6240, 0.0080)
    y -= pole * nose * front
    # philtrum, lower-lip sulcus, chin pad
    y += pole * 0.0006 * G(ax, 0.0, 0.005) * G(zr, 1.608, 0.006) * front
    y += pole * 0.0015 * G(ax, 0.0, 0.024) * G(zr, 1.580, 0.009) * front
    y -= pole * 0.011 * G(ax, 0.0, 0.027) * G(zr, 1.566, 0.018) * front
    return (x, y, z)


def build_smooth_head(name, mat, nth=128, nph=96):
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
    verts.append((0.0, 0.030, _HEAD_CZ - _HEAD_RZ + 0.006))
    top = len(verts)
    verts.append((0.0, 0.020, _HEAD_CZ + _HEAD_RZ - 0.004))
    last = (nph - 2) * nth
    for it in range(nth):
        itn = (it + 1) % nth
        faces.append((bot, itn, it))
        faces.append((top, last + it, last + itn))
    return make_mesh(name, verts, faces, mat, smooth=True)


head = build_smooth_head(f"{CAP}Head", M["skin"], nth=128, nph=96)
print("SMOOTH HEAD verts/polys (pre-tri):", len(head.data.vertices), len(head.data.polygons))
HEAD_BVH = BVHTree.FromPolygons([v.co.copy() for v in head.data.vertices],
                                [tuple(p.vertices) for p in head.data.polygons])


def front_y(x, z, default=None):
    hit, nrm, idx, dist = HEAD_BVH.ray_cast(Vector((x, -1.0, z)), Vector((0, 1, 0)), 2.0)
    if hit is None:
        return default
    return hit.y


def lip_y(x, z, proj, default=-0.090):
    return front_y(x, z, default) - proj


# separate sculpted nose so the bridge/tip/alae have real planes, projection and shadow
NOSE_SECTIONS = [
    (1.692, 0.0064, 0.020, -0.066),
    (1.682, 0.0068, 0.026, -0.069),
    (1.672, 0.0072, 0.030, -0.071),
    (1.662, 0.0076, 0.034, -0.072),
    (1.652, 0.0082, 0.038, -0.073),
    (1.643, 0.0092, 0.043, -0.073),
    (1.635, 0.0108, 0.049, -0.074),
    (1.628, 0.0132, 0.055, -0.075),
    (1.622, 0.0162, 0.059, -0.076),
    (1.616, 0.0192, 0.060, -0.076),
    (1.610, 0.0212, 0.056, -0.076),
    (1.604, 0.0216, 0.049, -0.076),
    (1.598, 0.0194, 0.038, -0.078),
    (1.593, 0.0154, 0.027, -0.080),
    (1.589, 0.0088, 0.016, -0.083),
]
make_loft_z("NoseBridge", NOSE_SECTIONS, M["skin"], segments=36)
for side in (-1, 1):
    nx, nz = side * 0.0114, 1.5986
    make_ellipsoid(f"Nostril{side}", (nx, -0.1088, nz), (0.0030, 0.0017, 0.0015),
                   M["skin_dark"], segments=14, rings=8, rot=(0.55, 0.0, side * -0.38))


# strong neck
make_sweep("Neck", [(0.0, 0.018, 1.375), (0.0, 0.015, 1.465), (0.0, 0.011, 1.555)],
           [0.064, 0.060, 0.058], M["skin"], sides=24, samples_per_seg=4)

# ears (partly tucked under the hat / hair)
for side in (-1, 1):
    make_ellipsoid(f"Ear{side}", (side * 0.0792, 0.012, 1.635), (0.0118, 0.019, 0.029),
                   M["skin"], segments=18, rings=11, rot=(0.08, 0.0, side * -0.16))
    make_ellipsoid(f"EarInner{side}", (side * 0.0845, 0.004, 1.633), (0.0056, 0.011, 0.018),
                   M["skin_dark"], segments=12, rings=8, rot=(0.08, 0.0, side * -0.16))
    make_ellipsoid(f"EarTragus{side}", (side * 0.0815, -0.008, 1.632), (0.0048, 0.0058, 0.0072),
                   M["skin"], segments=10, rings=6)

# warm hazel-green open almond eyes
EYE_Z = 1.6706 + ZOFF
EYE_X = 0.0336
for side in (-1, 1):
    ex = side * EYE_X
    ey = front_y(ex, EYE_Z, -0.071) + 0.0068
    make_ellipsoid(f"EyeWhite{side}", (ex, ey, EYE_Z), (0.0143, 0.0116, 0.0122),
                   M["eye_white"], segments=24, rings=14)
    ix = ex - side * 0.0003
    iz = EYE_Z + 0.0006
    make_ellipsoid(f"IrisOuter{side}", (ix, ey - 0.0105, iz), (0.0065, 0.0015, 0.0065),
                   M["iris_outer"], segments=24, rings=8)
    make_ellipsoid(f"IrisMid{side}", (ix, ey - 0.0111, iz), (0.0054, 0.0013, 0.0054),
                   M["iris_mid"], segments=20, rings=7)
    make_ellipsoid(f"IrisInner{side}", (ix, ey - 0.0116, iz), (0.0039, 0.0011, 0.0039),
                   M["iris_inner"], segments=18, rings=6)
    make_ellipsoid(f"Pupil{side}", (ix, ey - 0.0121, iz), (0.0027, 0.0010, 0.0027),
                   M["pupil"], segments=14, rings=6)
    make_ellipsoid(f"Glint{side}", (ix - 0.0020, ey - 0.0127, iz + 0.0022), (0.0010, 0.0006, 0.0010),
                   M["glint"], segments=8, rings=4)
    # relaxed upper lid + fine lash line, friendly lifted outer corner
    pts_up = [(side * 0.0182, ey - 0.0098, EYE_Z + 0.0038),
              (side * 0.0252, ey - 0.0128, EYE_Z + 0.0078),
              (side * 0.0338, ey - 0.0138, EYE_Z + 0.0090),
              (side * 0.0438, ey - 0.0128, EYE_Z + 0.0082),
              (side * 0.0518, ey - 0.0098, EYE_Z + 0.0048)]
    make_sweep(f"UpperLid{side}", pts_up, [0.0013, 0.0025, 0.0029, 0.0026, 0.0011],
               M["skin_lid"], sides=8, samples_per_seg=4)
    pts_lash = [(side * 0.0190, ey - 0.0121, EYE_Z + 0.0045),
                (side * 0.0258, ey - 0.0152, EYE_Z + 0.0073),
                (side * 0.0338, ey - 0.0162, EYE_Z + 0.0081),
                (side * 0.0439, ey - 0.0151, EYE_Z + 0.0073),
                (side * 0.0512, ey - 0.0121, EYE_Z + 0.0048)]
    make_sweep(f"LashLine{side}", pts_lash, [0.00055, 0.00085, 0.00100, 0.00085, 0.00055],
               M["hair"], sides=6, samples_per_seg=4)
    pts_low = [(side * 0.0188, ey - 0.0096, EYE_Z - 0.0036),
               (side * 0.0268, ey - 0.0122, EYE_Z - 0.0062),
               (side * 0.0342, ey - 0.0130, EYE_Z - 0.0066),
               (side * 0.0440, ey - 0.0118, EYE_Z - 0.0052),
               (side * 0.0512, ey - 0.0090, EYE_Z - 0.0012)]
    make_sweep(f"LowerLid{side}", pts_low, [0.0008, 0.0015, 0.0018, 0.0016, 0.0008],
               M["skin_lid"], sides=8, samples_per_seg=4)
    # thick, neatly arched dark brows sitting clearly above the browline frame
    bx = [0.0118, 0.0242, 0.0384, 0.0526, 0.0612]
    bz = [EYE_Z + 0.0318, EYE_Z + 0.0352, EYE_Z + 0.0362, EYE_Z + 0.0346, EYE_Z + 0.0306]
    pts_brow = [(side * x, front_y(side * x, z, -0.085) - 0.0030, z) for x, z in zip(bx, bz)]
    make_sweep(f"Brow{side}", pts_brow, [0.0036, 0.0052, 0.0050, 0.0038, 0.0012],
               M["hair"], sides=10, samples_per_seg=5)




# ------------------------------------------------------------------ friendly closed-lip smile

SMILE_HALF = 0.0372


def smile_z(x):
    return (1.5994 + ZOFF) + 0.0092 * (abs(x) / SMILE_HALF) ** 1.75


def smile_proj(x, base, center, edge=0.0022):
    return lip_y(x, smile_z(x), edge + (base - edge) * max(0.0, 1.0 - (x / SMILE_HALF) ** 2))


xs_u = [-SMILE_HALF, -0.0272, -0.0136, 0.0, 0.0136, 0.0272, SMILE_HALF]
zu = [smile_z(x) + 0.0027 * (1.0 - (x / SMILE_HALF) ** 2) + (0.0003 if x == 0.0 else 0.0) for x in xs_u]
yu = [smile_proj(x, 0.0096, 0.0022) for x in xs_u]
make_sweep("UpperLip", [(x, y, z) for x, y, z in zip(xs_u, yu, zu)],
           [0.0012, 0.0022, 0.0030, 0.0032, 0.0030, 0.0022, 0.0012],
           M["lip"], sides=10, samples_per_seg=5)
xs_l = [-SMILE_HALF - 0.0012, -0.0272, -0.0136, 0.0, 0.0136, 0.0272, SMILE_HALF + 0.0012]
zl = [smile_z(x) - 0.0052 * (1.0 - min(1.0, abs(x) / SMILE_HALF) ** 2) for x in xs_l]
yl = [smile_proj(min(abs(x), SMILE_HALF) * (1 if x >= 0 else -1), 0.0112, 0.0026) for x in xs_l]
make_sweep("LowerLip", [(x, y, z) for x, y, z in zip(xs_l, yl, zl)],
           [0.0012, 0.0036, 0.0049, 0.0055, 0.0049, 0.0036, 0.0012],
           M["lip"], sides=10, samples_per_seg=5)
xs_m = [-SMILE_HALF - 0.0020, -0.0272, -0.0136, 0.0, 0.0136, 0.0272, SMILE_HALF + 0.0020]
zm = [smile_z(x) + 0.0002 for x in xs_m]
ym = [smile_proj(min(abs(x), SMILE_HALF) * (1 if x >= 0 else -1), 0.0122, 0.0037) + 0.0007 for x in xs_m]
make_sweep("MouthLine", [(x, y, z) for x, y, z in zip(xs_m, ym, zm)],
           [0.00065, 0.00095, 0.00110, 0.00105, 0.00110, 0.00095, 0.00065],
           M["mouth"], sides=6, samples_per_seg=5)
for side in (-1, 1):
    make_tube(f"SmileCorner{side}",
              (side * 0.0382, smile_proj(0.0382, 0.0062, 0.0014), smile_z(0.0382) + 0.0005),
              (side * 0.0412, front_y(side * 0.0412, 1.6092 + ZOFF, -0.083) - 0.0010, 1.6098 + ZOFF),
              0.00085, 0.00032, M["mouth"], segments=5)


# ------------------------------------------------------------------ dark upswept hair under the hat

make_ellipsoid("HairCap", (0.0, 0.024, 1.712), (0.0830, 0.0890, 0.0700),
               M["hair"], segments=28, rings=16)
make_ellipsoid("HairCapBack", (0.0, 0.060, 1.700), (0.0760, 0.0530, 0.0600),
               M["hair"], segments=24, rings=14)
make_ellipsoid("HairNape", (0.0, 0.083, 1.652), (0.0620, 0.0260, 0.0340),
               M["hair_fade"], segments=22, rings=12)
for side in (-1, 1):
    make_ellipsoid(f"HairSide{side}", (side * 0.0735, 0.014, 1.682), (0.0165, 0.0400, 0.0500),
                   M["hair_fade"], segments=22, rings=12)
    make_ellipsoid(f"HairTemple{side}", (side * 0.0700, -0.034, 1.716), (0.0180, 0.0300, 0.0340),
                   M["hair"], segments=20, rings=12)
    make_ellipsoid(f"Sideburn{side}", (side * 0.0788, -0.0235, 1.660), (0.0058, 0.0125, 0.0265),
                   M["hair"], segments=14, rings=9, rot=(0.0, 0.0, side * 0.18))

# thick swept fringe peeking out under the brim, swept gently to his left (+X)
for i in range(9):
    r = random.Random(710 + i)
    u = -1.0 + 2.0 * (i + 0.5) / 9.0
    x0 = 0.067 * u
    tip_z = 1.6995 + 0.0065 * (abs(u) ** 1.6) + r.uniform(-0.0022, 0.0028)
    drift = 0.008 + 0.008 * (1.0 - u * u) + r.uniform(-0.0025, 0.0025)
    pts = [(x0 * 0.70, front_y(x0 * 0.70, 1.734, -0.076) - 0.0060, 1.7465),
           (x0 * 0.94 + drift * 0.30 + r.uniform(-0.002, 0.002),
            front_y(x0 * 0.94, 1.716, -0.080) - 0.0130, 1.7175 + r.uniform(-0.002, 0.002)),
           (x0 + drift, front_y(x0 + drift, tip_z + 0.004, -0.080) - 0.0068, tip_z)]
    make_sweep(f"HairFringe{i}", pts, [0.0086, 0.0118, 0.0044],
               M["hair_hi"] if i % 3 == 0 else M["hair"], sides=9, samples_per_seg=5)
for i in range(6):
    r = random.Random(1140 + i)
    x0 = -0.056 + (i + 0.5) * 0.112 / 6.0 + r.uniform(-0.002, 0.002)
    tip_z = 1.6955 + 0.005 * (1.0 - (abs(x0) / 0.064) ** 2) + r.uniform(-0.002, 0.002)
    pts = [(x0 * 0.82 + 0.004, front_y(x0, 1.734, -0.076) - 0.0110, 1.7405),
           (x0 + 0.005, front_y(x0, 1.711, -0.080) - 0.0125, 1.7135),
           (x0 + 0.012, front_y(x0 + 0.012, tip_z + 0.004, -0.080) - 0.0050, tip_z)]
    make_sweep(f"HairFringeFill{i}", pts, [0.0068, 0.0082, 0.0032],
               M["hair"], sides=8, samples_per_seg=5)
# soft temple locks in front of the ears, no camera-blocking spikes
for side in (-1, 1):
    for j in range(2):
        r = random.Random(920 + j + (0 if side > 0 else 20))
        pts = [(side * (0.073 + 0.004 * j), -0.040 - 0.004 * j, 1.736),
               (side * (0.078 + 0.003 * j), -0.045 + 0.003 * j, 1.713 + 0.004 * j),
               (side * (0.080 + 0.002 * j), -0.036 + 0.006 * j, 1.694 + 0.006 * j + r.uniform(-0.002, 0.002))]
        make_sweep(f"HairTempleLock{side}{j}", pts, [0.0072, 0.0064, 0.0028],
                   M["hair"], sides=8, samples_per_seg=5)


# ------------------------------------------------------------------ browline "Clubmaster" glasses

def gl_y(x, z):
    """Gentle wrap of the frame front; clears the nose and sweeps back toward the temples."""
    return -0.1150 + 0.025 * (abs(x) / 0.065) ** 2 + 0.0008 * (abs(z - (EYE_Z - 0.001)) / 0.030)


def lens_outline(side, n=40):
    """Rounded square/browline outline in the X-Z plane, returned clockwise for one eye."""
    cx, cz = side * 0.0342, EYE_Z + 0.0002
    hw, hh = 0.0294, 0.0252
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        ca, sa = math.cos(a), math.sin(a)
        # superellipse exponent 3.2 gives a browline-ish rounded rectangle
        px = math.copysign(abs(ca) ** (2 / 3.2), ca)
        pz = math.copysign(abs(sa) ** (2 / 3.2), sa)
        # taper slightly toward the bottom (wayfarer/browline look)
        taper = 0.91 + 0.09 * (pz * 0.5 + 0.5)
        x = cx + side * px * hw * taper
        z = cz + pz * hh
        # top edge slightly arched, bottom gently curved
        z += 0.0018 * (pz * 0.5 + 0.5) * (1.0 - px * px * 0.4)
        pts.append((x, z))
    return pts


GL_CX, GL_CZ, GL_HW, GL_HH, GL_PWR = 0.0382, EYE_Z - 0.0010, 0.0272, 0.0247, 3.4


def glasses_outline_at(side, deg):
    a = math.radians(deg)
    ca, sa = math.cos(a), math.sin(a)
    px = math.copysign(abs(ca) ** (2 / GL_PWR), ca)
    pz = math.copysign(abs(sa) ** (2 / GL_PWR), sa)
    taper = 0.92 + 0.08 * (pz * 0.5 + 0.5)
    x = side * GL_CX + side * px * GL_HW * taper
    z = GL_CZ + pz * GL_HH + 0.0012 * (pz * 0.5 + 0.5) * (1.0 - px * px * 0.4)
    return x, z


for side in (-1, 1):
    # slimmer black browline: from inner-lower corner up and over the top to outer-lower corner
    top_ds = (200, 170, 145, 120, 95, 70, 45, 20, -16)
    pts_top = []
    for d in top_ds:
        x, z = glasses_outline_at(side, d)
        pts_top.append((x, gl_y(x, z) - 0.0004, z))
    make_sweep(f"GlassesBrow{side}", pts_top,
               [0.0026, 0.0030, 0.0033, 0.0034, 0.0034, 0.0034, 0.0033, 0.0030, 0.0026],
               M["gl_black"], sides=10, samples_per_seg=4)
    # refined thin silver lower rim
    low_ds = (200, 216, 233, 250, 270, 290, 307, 324, 340)
    pts_low = []
    for d in low_ds:
        x, z = glasses_outline_at(side, d)
        pts_low.append((x, gl_y(x, z) + 0.0002, z))
    make_sweep(f"GlassesLowerRim{side}", pts_low,
               [0.0018, 0.0019, 0.0020, 0.0021, 0.0021, 0.0021, 0.0020, 0.0019, 0.0018],
               M["gl_silver"], sides=8, samples_per_seg=4)
    # silver rivet + compact end-piece at the outer upper corner
    ox, oz = glasses_outline_at(side, -16)
    make_ellipsoid(f"GlassesRivet{side}", (ox + side * 0.0010, gl_y(ox, oz) - 0.0040, oz + 0.0012),
                   (0.0022, 0.0014, 0.0022), M["gl_silver"], segments=12, rings=6)
    make_box(f"GlassesEndPiece{side}", (ox + side * 0.0042, gl_y(ox, oz) + 0.0012, oz + 0.0008),
             (0.0062, 0.0046, 0.0056), M["gl_black"], bevel=0.0016, segments=2,
             matrix=Matrix.Translation((ox + side * 0.0042, gl_y(ox, oz) + 0.0010, oz + 0.0006))
             @ Matrix.Rotation(math.radians(side * -6), 4, "Z"))
    # silver temple arm sweeping back to the ear, then a black acetate tip
    p_hinge = Vector((ox + side * 0.0070, gl_y(ox, oz) + 0.0036, oz + 0.0010))
    p_mid = Vector((side * 0.0798, -0.020, oz - 0.0015))
    p_ear = Vector((side * 0.0822, 0.012, oz - 0.0055))
    p_tip = Vector((side * 0.0820, 0.030, oz - 0.0115))
    make_sweep(f"GlassesTemple{side}", [p_hinge, p_mid, p_ear], [0.0018, 0.0017, 0.0016],
               M["gl_silver"], sides=7, samples_per_seg=4)
    make_sweep(f"GlassesTempleTip{side}", [p_ear, (p_ear + p_tip) * 0.5, p_tip],
               [0.0024, 0.0022, 0.0015], M["gl_black"], sides=8, samples_per_seg=4)
    # silicone nose pad + tiny wire arm
    make_ellipsoid(f"GlassesNosePad{side}", (side * 0.0108, -0.1075, EYE_Z + 0.0002),
                   (0.0024, 0.0022, 0.0058), M["gl_pad"], segments=12, rings=7,
                   rot=(0.0, side * 0.18, 0.0))
    make_tube(f"GlassesPadArm{side}", (side * 0.0148, -0.1135, EYE_Z + 0.0110),
              (side * 0.0114, -0.1085, EYE_Z + 0.0032), 0.0008, 0.0008, M["gl_silver"], segments=5)

# keyhole silver bridge across the nose (wider, meeting the shifted inner rims)
bridge_pts = [(-0.0140, gl_y(0.0140, EYE_Z + 0.0168) - 0.0002, EYE_Z + 0.0166),
              (-0.0078, gl_y(0.0078, EYE_Z + 0.0196) - 0.0002, EYE_Z + 0.0197),
              (0.0, gl_y(0.0, EYE_Z + 0.0204) - 0.0002, EYE_Z + 0.0206),
              (0.0078, gl_y(0.0078, EYE_Z + 0.0196) - 0.0002, EYE_Z + 0.0197),
              (0.0140, gl_y(0.0140, EYE_Z + 0.0168) - 0.0002, EYE_Z + 0.0166)]
make_sweep("GlassesBridge", bridge_pts, [0.0018, 0.0020, 0.0021, 0.0020, 0.0018],
           M["gl_silver"], sides=8, samples_per_seg=5)


# ------------------------------------------------------------------ frog bucket hat (signature piece)

HAT_SECTIONS = [
    (1.748, 0.1030, 0.1050, 0.012),
    (1.764, 0.1120, 0.1120, 0.014),
    (1.790, 0.1110, 0.1110, 0.015),
    (1.818, 0.1010, 0.1010, 0.016),
    (1.844, 0.0800, 0.0810, 0.016),
    (1.862, 0.0490, 0.0510, 0.016),
    (1.872, 0.0180, 0.0190, 0.016),
]


def hat_crown_ry_ry(z):
    for i in range(len(HAT_SECTIONS) - 1):
        z0, rx0, ry0, c0 = HAT_SECTIONS[i]
        z1, rx1, ry1, c1 = HAT_SECTIONS[i + 1]
        if z <= z1 or i == len(HAT_SECTIONS) - 2:
            t = max(0.0, min(1.0, (z - z0) / (z1 - z0)))
            t = t * t * (3 - 2 * t)
            return rx0 + (rx1 - rx0) * t, ry0 + (ry1 - ry0) * t, c0 + (c1 - c0) * t
    return HAT_SECTIONS[-1][1], HAT_SECTIONS[-1][2], HAT_SECTIONS[-1][3]


def hat_front_y(x, z, default=-0.095):
    rx, ry, cy = hat_crown_ry_ry(z)
    q = 1.0 - (x / rx) ** 2
    if q <= 0.0:
        return default
    return cy - ry * math.sqrt(q)


hat_crown = make_loft_z("HatCrown", HAT_SECTIONS, M["hat_green"], segments=56)
# top button
make_ellipsoid("HatTopButton", (0.0, 0.016, 1.8740), (0.0135, 0.0140, 0.0060),
               M["hat_green_dark"], segments=20, rings=10)

# brim: closed solid annular loft with a soft downward slope and slight organic wave
def make_hat_brim():
    n_ang, n_rad = 64, 7
    thick = 0.0080
    rxi, ryi, cyi = 0.1025, 0.1040, 0.012
    rxo, ryo, cyo = 0.1520, 0.1460, 0.010
    zi = 1.7500
    top, bot = [], []
    for ir in range(n_rad):
        t = ir / (n_rad - 1)
        ts = t * t * (3 - 2 * t)
        for ia in range(n_ang):
            a = 2 * math.pi * ia / n_ang
            ca, sa = math.cos(a), math.sin(a)
            x = (rxi * (1 - t) + rxo * t) * ca
            y = (cyi * (1 - t) + cyo * t) + (ryi * (1 - t) + ryo * t) * sa
            z_outer = 1.7235 - 0.0035 * sa
            z = zi * (1 - ts) + z_outer * ts
            z += 0.0022 * math.sin(a * 3.0 + 0.5) * (t ** 1.6)
            top.append((x, y, z))
            bot.append((x, y, z - thick))
    verts = top + bot
    faces = []
    off = n_rad * n_ang
    for ir in range(n_rad - 1):
        a = ir * n_ang
        b = (ir + 1) * n_ang
        for ia in range(n_ang):
            ian = (ia + 1) % n_ang
            faces.append((a + ia, b + ia, b + ian, a + ian))
            faces.append((off + a + ia, off + a + ian, off + b + ian, off + b + ia))
    # outer rim wall + inner wall
    outer = (n_rad - 1) * n_ang
    for ia in range(n_ang):
        ian = (ia + 1) % n_ang
        faces.append((outer + ia, outer + ian, off + outer + ian, off + outer + ia))
        faces.append((ia, off + ia, off + ian, ian))
    return make_mesh("HatBrim", verts, faces, M["hat_green"], smooth=True)


make_hat_brim()
# darker underside disc/skirt so the brim reads solid from below
make_torus("HatBrimUndersideRim", (0.0, 0.011, 1.7190), (0, 0, 1), 0.150, 0.0040,
           M["hat_inside"], major_seg=56, minor_seg=8, scale_u=1.0, scale_v=0.945)

# topstitch rings on the brim (two concentric raised seams)
for k, t in enumerate((0.42, 0.76)):
    pts = []
    for ia in range(64):
        a = 2 * math.pi * ia / 64
        ca, sa = math.cos(a), math.sin(a)
        r = t
        x = (0.1025 * (1 - r) + 0.1520 * r) * ca
        y = (0.012 * (1 - r) + 0.010 * r) + (0.1040 * (1 - r) + 0.1460 * r) * sa
        ts = t * t * (3 - 2 * t)
        z = 1.7500 * (1 - ts) + (1.7235 - 0.0035 * sa) * ts + 0.0022 * math.sin(a * 3.0 + 0.5) * (t ** 1.6)
        pts.append((x, y, z + 0.0012))
    make_closed_ring(f"HatBrimStitch{k}", pts, 0.0017, M["hat_green_dark"], sides=6)

# crown panel seams (four curved meridian tubes)
for k, alpha in enumerate((-math.pi / 2 - 0.54, -math.pi / 2 + 0.54, math.pi / 2 - 0.52, math.pi / 2 + 0.52)):
    pts = []
    for z, rx, ry, cy in HAT_SECTIONS:
        pts.append((math.cos(alpha) * rx * 1.004, cy + math.sin(alpha) * ry * 1.004, z))
    make_sweep(f"HatSeam{k}", pts, [0.0018] * len(pts), M["hat_green_dark"], sides=6, samples_per_seg=4)

# frog smile: clean black stitched curve + little star end stitches on the front crown
smile_x = [-0.061, -0.043, -0.022, 0.0, 0.022, 0.043, 0.061]
smile_zz = [1.8035, 1.7945, 1.7880, 1.7862, 1.7880, 1.7945, 1.8035]
smile_pts = [(x, hat_front_y(x, z, -0.102) - 0.0032, z) for x, z in zip(smile_x, smile_zz)]
make_sweep("HatSmile", smile_pts, [0.0038, 0.0036, 0.0034, 0.0033, 0.0034, 0.0036, 0.0038],
           M["hat_black"], sides=8, samples_per_seg=6)
for side in (-1, 1):
    cx0 = side * 0.0660
    cz0 = 1.8025
    y0 = hat_front_y(cx0, cz0, -0.100) - 0.0032
    # two crossing short stitches + a little upright petal, like the reference embroidery
    for j, (dx, dz) in enumerate(((0.0085, 0.0048), (0.0085, -0.0048), (0.0, 0.0090), (0.0, -0.0070))):
        x1, z1 = cx0, cz0
        x2, z2 = cx0 + side * dx, cz0 + dz
        p1 = (x1, hat_front_y(x1, z1, -0.100) - 0.0034, z1)
        p2 = (x2, hat_front_y(x2, z2, -0.100) - 0.0034, z2)
        make_sweep(f"HatSmileStar{side}{j}", [p1, ((p1[0] + p2[0]) * 0.5, (p1[1] + p2[1]) * 0.5 - 0.0008, (p1[2] + p2[2]) * 0.5), p2],
                   [0.0022, 0.0020, 0.0015], M["hat_black"], sides=6, samples_per_seg=4)

# frog eye bumps: green cup + white felt disc + black multi-point star pupil
for side in (-1, 1):
    C = Vector((side * 0.0640, -0.0035, 1.8800))
    N = Vector((side * 0.25, -0.94, 0.24)).normalized()
    U = N.cross(Vector((0, 0, 1))).normalized()
    V = U.cross(N).normalized()
    make_oriented_ellipsoid(f"FrogEyeCup{side}", C, (0.0330, 0.0345, 0.0290),
                            M["hat_green"], (U, V, N), segments=24, rings=14)
    # short padded base/neck that joins the bump to the crown
    make_tube(f"FrogEyeBase{side}", C - N * 0.030 - V * 0.010, C - N * 0.010,
              0.0240, 0.0280, M["hat_green"], segments=18)
    make_flat_disc(f"FrogEyeWhite{side}", C + N * 0.0272, (U, V, N), 0.0252, 0.0060,
                   M["hat_white"], segs=30)
    make_torus(f"FrogEyeStitchRim{side}", C + N * 0.0300, N, 0.0252, 0.0018,
               M["hat_black"], major_seg=32, minor_seg=6)
    make_star_disc(f"FrogEyeStar{side}", C + N * 0.0328, (U, V, N), 0.0158, 0.0075, 11, 0.0050,
                   M["hat_black"])


# ------------------------------------------------------------------ golden-tan graphic hoodie

TORSO_SECTIONS = [
    (0.985, 0.184, 0.125, 0.003),
    (1.015, 0.197, 0.133, 0.000),
    (1.060, 0.193, 0.131, 0.000),
    (1.130, 0.197, 0.135, 0.000),
    (1.220, 0.201, 0.138, 0.000),
    (1.310, 0.204, 0.140, 0.002),
    (1.380, 0.206, 0.137, 0.004),
    (1.430, 0.192, 0.121, 0.006),
    (1.462, 0.150, 0.098, 0.008),
    (1.485, 0.092, 0.076, 0.010),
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


def hoodie_front_y(x, z):
    rx, ry, cy = torso_rx_ry(z)
    q = max(0.0, 1.0 - (x / rx) ** 2)
    return cy - ry * math.sqrt(q)


def make_surface_disc(name, cx, cz, radius, mat, offset, thickness=0.0022,
                      yfn=hoodie_front_y, segs=40, rings=4, char=True):
    """Closed thin printed patch that follows a curved front surface."""
    verts, faces = [], []
    for layer, sign in ((0, -1.0), (1, 1.0)):
        # centre
        yc = yfn(cx, cz) - offset - (thickness if layer == 1 else 0.0)
        verts.append((cx, yc, cz))
        for ir in range(1, rings + 1):
            rr = radius * ir / rings
            for ia in range(segs):
                a = 2 * math.pi * ia / segs
                x = cx + math.cos(a) * rr
                z = cz + math.sin(a) * rr
                y = yfn(x, z) - offset - (thickness if layer == 1 else 0.0)
                verts.append((x, y, z))
    layer_size = 1 + rings * segs
    off = layer_size
    for layer in (0, 1):
        base = layer * layer_size
        fc = (layer == 0)
        for ia in range(segs):
            ian = (ia + 1) % segs
            a = base + 1 + ia
            b = base + 1 + ian
            faces.append((base, a, b) if fc else (base, b, a))
        for ir in range(rings - 1):
            a0 = base + 1 + ir * segs
            b0 = base + 1 + (ir + 1) * segs
            for ia in range(segs):
                ian = (ia + 1) % segs
                f = (a0 + ia, b0 + ia, b0 + ian, a0 + ian)
                faces.append(f if fc else tuple(reversed(f)))
    # outer rim wall
    outer0 = 1 + (rings - 1) * segs
    outer1 = off + outer0
    for ia in range(segs):
        ian = (ia + 1) % segs
        faces.append((outer0 + ia, outer1 + ia, outer1 + ian, outer0 + ian))
    return make_mesh(name, verts, faces, mat, smooth=True, char=char)


def make_surface_patch(name, cx, cz, hw, hh, mat, offset=0.0040, thickness=0.0050,
                       nx=14, nz=9, power=0.40, yfn=hoodie_front_y, char=True):
    """Rounded-rectangle cloth panel wrapped onto a curved front surface (closed thin solid)."""
    verts, faces = [], []
    grid = nx * nz
    def pos(iu, iv):
        u = -1.0 + 2.0 * iu / (nx - 1)
        v = -1.0 + 2.0 * iv / (nz - 1)
        uu = math.copysign(abs(u) ** power, u)
        vv = math.copysign(abs(v) ** power, v)
        x = cx + hw * uu
        z = cz + hh * vv
        return x, z
    for layer in (0, 1):
        for iz in range(nz):
            for ix in range(nx):
                x, z = pos(ix, iz)
                y = yfn(x, z) - offset - (thickness if layer == 1 else 0.0)
                verts.append((x, y, z))
    off = grid
    for layer in (0, 1):
        base = layer * grid
        fc = (layer == 0)
        for iz in range(nz - 1):
            for ix in range(nx - 1):
                a = base + iz * nx + ix
                b = a + 1
                c = a + nx + 1
                d = a + nx
                f = (a, b, c, d) if fc else (a, d, c, b)
                faces.append(f)
    # stitched perimeter wall
    perimeter = []
    for ix in range(nx):
        perimeter.append((ix, 0))
    for iz in range(1, nz):
        perimeter.append((nx - 1, iz))
    for ix in range(nx - 2, -1, -1):
        perimeter.append((ix, nz - 1))
    for iz in range(nz - 2, 0, -1):
        perimeter.append((0, iz))
    for k in range(len(perimeter)):
        a = perimeter[k]
        b = perimeter[(k + 1) % len(perimeter)]
        ia = a[1] * nx + a[0]
        ib = b[1] * nx + b[0]
        faces.append((ia, off + ia, off + ib, ib))
    return make_mesh(name, verts, faces, mat, smooth=True, char=char)


def wrap_text_on_hoodie(obj, xc, zc, offset=0.0118, yfn=hoodie_front_y):
    for v in obj.data.vertices:
        vx, vz = v.co.x, v.co.y
        x = xc + vx
        z = zc + vz
        v.co = (x, yfn(x, z) - offset, z)
    obj.data.update()


make_loft_z("HoodieTorso", TORSO_SECTIONS, M["hoodie"], segments=48)
make_ribbed_band_z("HoodieHem", 0.968, 1.018, 0.191, 0.131, 0.002, M["hoodie_rib"],
                   ribs=36, depth=0.0028, sides=100, rows=5)

# kangaroo pocket + angled hand-opening welts
make_surface_patch("HoodiePocket", 0.0, 1.104, 0.128, 0.083, M["hoodie_pocket"],
                   offset=0.0040, thickness=0.0052, nx=15, nz=9, power=0.36)
for side in (-1, 1):
    p_hi = (side * 0.134, hoodie_front_y(side * 0.134, 1.170) - 0.0102, 1.170)
    p_mid = (side * 0.124, hoodie_front_y(side * 0.124, 1.133) - 0.0106, 1.133)
    p_lo = (side * 0.108, hoodie_front_y(side * 0.108, 1.092) - 0.0102, 1.092)
    make_sweep(f"HoodiePocketWelt{side}", [p_hi, p_mid, p_lo], [0.0032, 0.0036, 0.0030],
               M["hoodie_rib"], sides=8, samples_per_seg=5)

# retro stacked concentric "sun rings" chest graphic + small wrapped words
for nm, rr, mat, off in (("HoodiePrintMainPurple", 0.0735, M["print_purple"], 0.0042),
                         ("HoodiePrintMainPink", 0.0605, M["print_pink"], 0.0058),
                         ("HoodiePrintMainOrange", 0.0475, M["print_orange"], 0.0074),
                         ("HoodiePrintMainYellow", 0.0355, M["print_yellow"], 0.0090),
                         ("HoodiePrintMainTeal", 0.0180, M["print_teal"], 0.0106)):
    make_surface_disc(nm, 0.0, 1.300, rr, mat, off, thickness=0.0020, segs=44, rings=4)
for nm, rr, mat, off in (("HoodiePrintTopPink", 0.0325, M["print_pink"], 0.0042),
                         ("HoodiePrintTopOrange", 0.0245, M["print_orange"], 0.0058),
                         ("HoodiePrintTopYellow", 0.0165, M["print_yellow"], 0.0074),
                         ("HoodiePrintTopTeal", 0.0080, M["print_teal"], 0.0090)):
    make_surface_disc(nm, 0.0, 1.409, rr, mat, off, thickness=0.0020, segs=32, rings=3)

for word, xc, zc, size in (("tune in", 0.0, 1.409, 0.0165),
                           ("make", 0.0, 1.320, 0.0265),
                           ("whole", 0.0, 1.288, 0.0235),
                           ("times", 0.0, 1.251, 0.0265)):
    t_obj = make_text_mesh(f"HoodiePrintWord_{word.replace(' ', '_')}", word, FONT_SCRIPT, size,
                           M["print_dark"])
    wrap_text_on_hoodie(t_obj, xc, zc, offset=0.0146)

# neckline ribbed collar + drawstrings
make_torus("HoodieCollar", (0.0, 0.010, 1.478), (0, 0, 1), 0.081, 0.0125,
           M["hoodie_rib"], major_seg=44, minor_seg=12, scale_u=1.0, scale_v=0.92)
for side, x_top, x_bot, z_bot in ((-1, -0.034, -0.047, 1.338), (1, 0.034, 0.047, 1.326)):
    pts = [(x_top, hoodie_front_y(x_top, 1.462) - 0.014, 1.463),
           (x_top * 1.06 + side * 0.002, hoodie_front_y(x_top * 1.06, 1.425) - 0.017, 1.426),
           (x_bot * 0.95, hoodie_front_y(x_bot * 0.95, 1.380) - 0.018, 1.382),
           (x_bot, hoodie_front_y(x_bot, z_bot) - 0.018, z_bot)]
    make_sweep(f"HoodieDrawstring{side}", pts, [0.0038, 0.0042, 0.0042, 0.0038],
               M["cord"], sides=8, samples_per_seg=5)
    make_tube(f"HoodieDrawstringTip{side}",
              (x_bot, hoodie_front_y(x_bot, z_bot) - 0.018, z_bot),
              (x_bot + side * 0.002, hoodie_front_y(x_bot, z_bot - 0.030) - 0.017, z_bot - 0.030),
              0.0042, 0.0032, M["hoodie_rib"], segments=10)

# hood down: rolled collar around the back of the neck + soft hanging point on the upper back
make_sweep("HoodieHoodRoll",
           [(-0.148, 0.010, 1.456), (-0.136, 0.056, 1.490), (-0.078, 0.105, 1.513),
            (0.0, 0.121, 1.518), (0.078, 0.105, 1.513), (0.136, 0.056, 1.490),
            (0.148, 0.010, 1.456)],
           [0.028, 0.043, 0.050, 0.053, 0.050, 0.043, 0.028],
           M["hoodie"], sides=18, samples_per_seg=6)
# single smooth leaf-shaped hood pouch hanging flat on the upper back (no stacked blobs)
make_loft_z("HoodieHoodBack", [
    (1.502, 0.066, 0.018, 0.126),
    (1.486, 0.110, 0.029, 0.131),
    (1.460, 0.139, 0.038, 0.136),
    (1.420, 0.144, 0.042, 0.139),
    (1.376, 0.124, 0.040, 0.141),
    (1.332, 0.090, 0.035, 0.142),
    (1.298, 0.052, 0.028, 0.140),
    (1.276, 0.018, 0.016, 0.138),
], M["hoodie"], segments=40, close_bottom=True, close_top=True)
# dark crescent fold at the hood opening, just under the rolled collar
make_ellipsoid("HoodieHoodFold", (0.0, 0.170, 1.482), (0.088, 0.012, 0.014),
               M["hoodie_dark"], segments=22, rings=10, rot=(-0.10, 0.0, 0.0))
# soft center seam ridge down the pouch
make_sweep("HoodieHoodSeam", [(0.0, 0.176, 1.458), (0.0, 0.183, 1.420),
                              (0.0, 0.178, 1.370), (0.0, 0.166, 1.320),
                              (0.0, 0.150, 1.288)],
           [0.0040, 0.0048, 0.0044, 0.0038, 0.0026], M["hoodie_rib"], sides=8, samples_per_seg=5)


# ------------------------------------------------------------------ A-pose hoodie sleeves, cuffs, wrists + hands

def hand_frame(tag):
    side = 1.0 if tag == "L" else -1.0
    D = (WR[tag] - EL[tag]).normalized()
    N = Vector((-side, 0.0, 0.0))
    N = (N - D * N.dot(D)).normalized()
    T = N.cross(D).normalized()
    return D, T, N


for tag in ("L", "R"):
    side = 1.0 if tag == "L" else -1.0
    S, E, W = SH[tag], EL[tag], WR[tag]
    d_low = (W - E).normalized()
    pts = [S + Vector((-side * 0.050, 0.000, -0.004)),
           S + Vector((-side * 0.002, 0.000, -0.020)),
           S.lerp(E, 0.48) + Vector((side * 0.004, 0.000, -0.004)),
           E + Vector((0.0, -0.005, 0.000)),
           E.lerp(W, 0.46) + Vector((0.0, -0.006, 0.002)),
           W - d_low * 0.062 + Vector((0.0, -0.002, 0.0))]
    make_sweep(f"Sleeve{tag}", pts, [0.074, 0.081, 0.083, 0.083, 0.077, 0.061],
               M["hoodie"], sides=26, samples_per_seg=5)
    # soft gathered blouse ring just above the ribbed cuff
    make_torus(f"SleeveGather{tag}", W - d_low * 0.060, d_low, 0.0610, 0.0078,
               M["hoodie"], major_seg=26, minor_seg=8)
    make_ribbed_cuff(f"SleeveCuff{tag}", W - d_low * 0.064, W + d_low * 0.010, 0.0535,
                     M["hoodie_rib"], ribs=10, depth=0.0030, sides=28)
    # exposed wrist + hand
    make_sweep(f"WristSkin{tag}", [W - d_low * 0.004, W + d_low * 0.022, W + d_low * 0.050],
               [0.041, 0.0405, 0.0385], M["skin"], sides=20, samples_per_seg=4)
    D, T, N = hand_frame(tag)
    # palm (oriented ellipsoid continues the arm line)
    make_oriented_ellipsoid(f"Hand{tag}Palm", W + D * 0.072, (0.0430, 0.0215, 0.0580),
                            M["skin"], (T, N, D), segments=22, rings=14)
    # heel of thumb / thenar pad
    make_oriented_ellipsoid(f"Hand{tag}Thenar", W + D * 0.052 + T * 0.029 + N * 0.006,
                            (0.0230, 0.0195, 0.0320), M["skin"], (T, N, D),
                            segments=18, rings=10)
    # four relaxed, slightly curled fingers
    for k, (t_off, length, rad) in enumerate(((0.0290, 0.064, 0.0105),
                                              (0.0098, 0.073, 0.0110),
                                              (-0.0098, 0.068, 0.0106),
                                              (-0.0285, 0.054, 0.0095))):
        base = W + D * 0.113 + T * t_off + N * 0.001
        mid = base + D * (length * 0.56) + N * 0.010 + T * (t_off * -0.06)
        tip = base + D * (length * 0.95) + N * 0.026 + T * (t_off * -0.14)
        make_sweep(f"Hand{tag}Finger{k}", [base - D * 0.011, base, mid, tip],
                   [rad * 1.06, rad, rad * 0.94, rad * 0.68], M["skin"], sides=10, samples_per_seg=4)
    # thumb (points toward the body front / -Y side, relaxed)
    b0 = W + D * 0.040 + T * 0.029 + N * 0.007
    b1 = b0 + T * 0.031 + D * 0.020 + N * 0.021
    b2 = b1 + T * 0.012 + D * 0.036 + N * 0.028
    make_sweep(f"Hand{tag}Thumb", [b0 - T * 0.010, b0, b1, b2],
               [0.0160, 0.0155, 0.0135, 0.0088], M["skin"], sides=10, samples_per_seg=4)

# small coral-red bead bracelet on the left wrist (just below the cuff)
D_L, T_L, N_L = hand_frame("L")
bc = WR_L + D_L * 0.020
make_torus("BraceletBand", bc, D_L, 0.0430, 0.0048, M["bracelet"], major_seg=28, minor_seg=9)
for j in range(4):
    ang = 1.1 + j * 1.35
    u_b = D_L.cross(Vector((0, 1, 0))).normalized()
    v_b = D_L.cross(u_b).normalized()
    cbead = bc + u_b * (math.cos(ang) * 0.045) + v_b * (math.sin(ang) * 0.045)
    make_ellipsoid(f"BraceletBead{j}", cbead, (0.0062, 0.0062, 0.0062), M["bracelet_gold"],
                   segments=10, rings=6)


# ------------------------------------------------------------------ slate-blue headphones around the neck

for tag, side in (("L", 1.0), ("R", -1.0)):
    N_hp = Vector((side * 0.36, -0.90, 0.24)).normalized()
    U_hp = N_hp.cross(Vector((0, 0, 1))).normalized()
    V_hp = U_hp.cross(N_hp).normalized()
    C_hp = Vector((side * 0.122, -0.121, 1.410))
    # padded ear cushion against the hoodie / collarbone
    make_torus(f"HeadphoneCushion{tag}", C_hp - N_hp * 0.0160, N_hp, 0.0310, 0.0105,
               M["hp_dark"], major_seg=28, minor_seg=10)
    # main cup shell
    make_oriented_ellipsoid(f"HeadphoneCup{tag}", C_hp, (0.0405, 0.0430, 0.0180),
                            M["hp_blue"], (U_hp, V_hp, N_hp), segments=26, rings=14)
    # outer shell cap + subtle ring + small center badge (reads as a headphone cup, not a speaker)
    make_flat_disc(f"HeadphonePlate{tag}", C_hp + N_hp * 0.0180, (U_hp, V_hp, N_hp),
                   0.0300, 0.0065, M["hp_blue"], segs=30)
    make_torus(f"HeadphoneRing{tag}", C_hp + N_hp * 0.0218, N_hp, 0.0212, 0.0014,
               M["hp_light"], major_seg=28, minor_seg=6)
    make_flat_disc(f"HeadphoneDot{tag}", C_hp + N_hp * 0.0228, (U_hp, V_hp, N_hp),
                   0.0052, 0.0036, M["hp_dark"], segs=18)
    # yoke + slider arm
    top_cup = C_hp + V_hp * 0.036 + N_hp * 0.004
    make_tube(f"HeadphoneYoke{tag}", top_cup, top_cup - N_hp * 0.004 + V_hp * 0.030,
              0.0065, 0.0052, M["hp_metal"], segments=10)
    # headband side arc joining behind the neck
    pts_band = [top_cup + V_hp * 0.028 - N_hp * 0.001,
                (side * 0.130, -0.072, 1.488), (side * 0.114, -0.008, 1.516),
                (side * 0.082, 0.046, 1.536)]
    make_sweep(f"HeadphoneBandSide{tag}", pts_band, [0.0135, 0.0145, 0.0145, 0.0150],
               M["hp_blue"], sides=14, samples_per_seg=5)

# headband arc behind the neck
make_sweep("HeadphoneBandBack",
           [(-0.084, 0.046, 1.536), (-0.046, 0.074, 1.545), (0.0, 0.082, 1.548),
            (0.046, 0.074, 1.545), (0.084, 0.046, 1.536)],
           [0.0150, 0.0155, 0.0155, 0.0155, 0.0150], M["hp_blue"], sides=14, samples_per_seg=5)
make_sweep("HeadphoneBandPad",
           [(-0.056, 0.066, 1.542), (-0.028, 0.079, 1.547), (0.0, 0.084, 1.549),
            (0.028, 0.079, 1.547), (0.056, 0.066, 1.542)],
           [0.0180, 0.0190, 0.0190, 0.0190, 0.0180], M["hp_dark"], sides=14, samples_per_seg=5)

# thin silver chain resting on the neckline / upper chest
# explicit necklace loop: around neck sides -> small V at the front
chain_pts = [(-0.066, 0.030, 1.503), (-0.058, -0.020, 1.494), (-0.045, -0.060, 1.472),
             (-0.024, -0.087, 1.449), (0.0, -0.096, 1.440), (0.024, -0.087, 1.449),
             (0.045, -0.060, 1.472), (0.058, -0.020, 1.494), (0.066, 0.030, 1.503),
             (0.045, 0.068, 1.512), (0.0, 0.080, 1.515), (-0.045, 0.068, 1.512)]
make_closed_ring("NecklaceChain", [Vector(p) for p in chain_pts], 0.0030, M["silver"], sides=8)


# ------------------------------------------------------------------ baggy olive-grey cargo trousers

make_loft_z("PantsPelvis", [
    (0.835, 0.149, 0.109, 0.002),
    (0.865, 0.161, 0.117, 0.002),
    (0.900, 0.168, 0.121, 0.002),
    (0.950, 0.171, 0.122, 0.001),
    (1.000, 0.170, 0.120, 0.000),
    (1.026, 0.167, 0.117, 0.000),
], M["pants"], segments=44)
make_ribbed_band_z("PantsWaistband", 0.988, 1.024, 0.174, 0.122, 0.000, M["pants_dark"],
                   ribs=30, depth=0.0022, sides=84, rows=4)
make_tube("PantsFlySeam", (0.0, -0.119, 0.992), (0.0, -0.114, 0.900), 0.0024, 0.0020,
          M["pants_seam"], segments=7)
make_tube("PantsFlySeamB", (0.0, -0.114, 0.900), (0.022, -0.108, 0.862), 0.0020, 0.0016,
          M["pants_seam"], segments=7)

for tag, side in (("L", 1.0), ("R", -1.0)):
    leg_pts = [(side * 0.091, 0.002, 0.902),
               (side * 0.097, -0.010, 0.770),
               (side * 0.093, -0.020, 0.612),
               (side * 0.093, -0.024, 0.515),
               (side * 0.096, -0.010, 0.405),
               (side * 0.094, 0.003, 0.260),
               (side * 0.092, 0.007, 0.158),
               (side * 0.093, 0.005, 0.118)]
    leg_rad = [0.094, 0.100, 0.097, 0.094, 0.094, 0.089, 0.084, 0.077]
    make_sweep(f"PantsLeg{tag}", leg_pts, leg_rad, M["pants"], sides=26, samples_per_seg=5)
    cuff = make_ribbed_band_z(f"PantsCuff{tag}", 0.098, 0.138, 0.0785, 0.0770, 0.004,
                              M["pants_dark"], ribs=26, depth=0.0024, sides=76, rows=4)
    cuff.location.x = side * 0.093
    # subtle outer side seam
    seam_pts = [(side * 0.183, 0.002, 0.842), (side * 0.188, -0.010, 0.720),
                (side * 0.182, -0.022, 0.590), (side * 0.183, -0.010, 0.420),
                (side * 0.176, 0.003, 0.228), (side * 0.168, 0.004, 0.144)]
    make_sweep(f"LegSeam{tag}", seam_pts, [0.0024, 0.0026, 0.0026, 0.0024, 0.0022, 0.0018],
               M["pants_seam"], sides=6, samples_per_seg=5)
    # soft back-of-knee fold
    make_sweep(f"LegKneeFold{tag}",
               [(side * 0.136, 0.050, 0.535), (side * 0.093, 0.066, 0.522),
                (side * 0.050, 0.050, 0.532)],
               [0.0022, 0.0030, 0.0020], M["pants_seam"], sides=6, samples_per_seg=5)
    # low-profile cargo pocket on the outer-front thigh, with flap and snap
    make_box(f"CargoPocket{tag}", (side * 0.186, -0.020, 0.655), (0.016, 0.090, 0.122),
             M["pants_dark"], bevel=0.012, segments=3)
    make_box(f"CargoFlap{tag}", (side * 0.188, -0.020, 0.715), (0.018, 0.096, 0.024),
             M["pants"], bevel=0.007, segments=2)
    make_ellipsoid(f"CargoSnap{tag}", (side * 0.1970, -0.044, 0.712), (0.0034, 0.0058, 0.0058),
                   M["pants_seam"], segments=10, rings=6)
    make_sweep(f"CargoPocketBellows{tag}",
               [(side * 0.195, -0.058, 0.702), (side * 0.196, -0.060, 0.655),
                (side * 0.194, -0.058, 0.602)],
               [0.0018, 0.0022, 0.0016], M["pants_seam"], sides=6, samples_per_seg=4)


# ------------------------------------------------------------------ chunky grey / cream sneakers

def shoe_local_matrix(root, local_center=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    m = root @ Matrix.Translation(local_center)
    if any(abs(r) > 1e-8 for r in rot):
        m = m @ Euler(rot, "XYZ").to_matrix().to_4x4()
    if scale != (1, 1, 1):
        m = m @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
    return m


def build_sneaker(tag, side):
    root = Matrix.Translation((side * 0.094, 0.004, 0.0)) @ Matrix.Rotation(math.radians(side * 5.0), 4, "Z")

    def _shoe_ell(root_m, nm, c, radii, mat, rot, seg, rings):
        obj = make_ellipsoid(nm, (0, 0, 0), radii, mat, segments=seg, rings=rings,
                             matrix=shoe_local_matrix(root_m, c, rot))
        return obj

    def box(nm, c, dims, mat, bevel=0.0, rot=(0, 0, 0), seg=2):
        return make_box(f"Shoe{tag}{nm}", (0, 0, 0), dims, mat, bevel=bevel, segments=seg,
                        matrix=shoe_local_matrix(root, c, rot))

    # outsole (bottom exactly at z=0) + cream midsole
    box("Outsole", (0.0, -0.064, 0.0175), (0.114, 0.300, 0.035), M["shoe_outsole"], bevel=0.016, seg=3)
    box("Midsole", (0.0, -0.065, 0.0450), (0.121, 0.303, 0.030), M["shoe_midsole"], bevel=0.014, seg=3)
    box("MidsoleHeel", (0.0, 0.058, 0.0530), (0.110, 0.090, 0.040), M["shoe_midsole"], bevel=0.014, seg=3)
    # upper forms
    _shoe_ell(root, f"Shoe{tag}UpperHeel", (0.0, 0.026, 0.093), (0.0515, 0.066, 0.063), M["shoe_suede"], (0.0, 0.0, 0.0), 26, 14)
    _shoe_ell(root, f"Shoe{tag}UpperMid", (0.0, -0.045, 0.088), (0.0550, 0.104, 0.055), M["shoe_mesh"], (0.0, 0.0, 0.0), 26, 14)
    _shoe_ell(root, f"Shoe{tag}UpperToe", (0.0, -0.148, 0.073), (0.0540, 0.066, 0.038), M["shoe_suede"], (0.0, 0.0, 0.0), 24, 12)
    _shoe_ell(root, f"Shoe{tag}ToeBumper", (0.0, -0.189, 0.063), (0.0435, 0.035, 0.023), M["shoe_midsole"], (0.0, 0.0, 0.0), 20, 10)
    _shoe_ell(root, f"Shoe{tag}Tongue", (0.0, -0.010, 0.120), (0.0360, 0.062, 0.029), M["shoe_mesh"], (0.10, 0.0, 0.0), 22, 12)
    _shoe_ell(root, f"Shoe{tag}Collar", (0.0, 0.023, 0.128), (0.0500, 0.054, 0.026), M["shoe_suede"], (0.0, 0.0, 0.0), 24, 12)
    # layered side panels (light mesh + muted blue-grey accent)
    for s in (-1, 1):
        _shoe_ell(root, f"Shoe{tag}SidePanel{s}", (s * 0.0545, -0.042, 0.093), (0.0075, 0.082, 0.032),
                  M["shoe_mesh"], (0.0, 0.0, 0.0), 20, 10)
        _shoe_ell(root, f"Shoe{tag}SideAccent{s}", (s * 0.0570, -0.100, 0.084), (0.0060, 0.046, 0.021),
                  M["shoe_accent"], (0.0, 0.0, 0.0), 18, 9)
    # heel tab + pull loop
    box("HeelTab", (0.0, 0.089, 0.114), (0.036, 0.014, 0.052), M["shoe_accent"], bevel=0.006, rot=(math.radians(-7), 0, 0))
    box("HeelStrip", (0.0, 0.098, 0.102), (0.022, 0.010, 0.040), M["shoe_mesh"], bevel=0.004, rot=(math.radians(-7), 0, 0))
    # laces: five crisp bars across the instep
    for k in range(5):
        y = 0.008 - k * 0.0235
        z = 0.1505 - k * 0.0028
        p1 = root @ Vector((-0.033, y, z))
        p2 = root @ Vector((0.033, y, z - 0.003))
        make_tube(f"Shoe{tag}Lace{k}", p1, p2, 0.0038, 0.0038, M["shoe_lace"], segments=8)
        if k < 4:
            make_tube(f"Shoe{tag}LaceKnot{k}", p1 + (p2 - p1) * 0.08 + Vector((0, 0, -0.003)),
                      p2 - (p2 - p1) * 0.08 + Vector((0, 0, -0.004)), 0.0026, 0.0026,
                      M["shoe_lace"], segments=6)
    # toe mudguard lip
    _shoe_ell(root, f"Shoe{tag}Mudguard", (0.0, -0.165, 0.057), (0.0570, 0.055, 0.016), M["shoe_midsole"],
              (0.0, 0.0, 0.0), 22, 10)
    return root


build_sneaker("L", 1.0)
build_sneaker("R", -1.0)


# ------------------------------------------------------------------ hideable handR pistol prop (source: hidden in renders)

ACTIVE_COL = PROP_COL
D_R, T_R, N_R = hand_frame("R")
PALM_R = WR_R + D_R * 0.072
GUN_ORIGIN = Vector((PALM_R.x, PALM_R.y - 0.006, PALM_R.z + 0.012))


def prop_track(obj):
    PROP_OBJS.append(obj)
    obj.hide_render = True
    return obj


def gun_box(name, center_local, dims, mat, bevel=0.005, rot=(0, 0, 0), segments=2):
    m = Matrix.Translation(GUN_ORIGIN) @ Matrix.Translation(center_local)
    if any(abs(r) > 1e-8 for r in rot):
        m = m @ Euler(rot, "XYZ").to_matrix().to_4x4()
    obj = make_box("Pistol" + name, (0, 0, 0), dims, mat, bevel=bevel, segments=segments,
                   matrix=m, char=False)
    return prop_track(obj)


gun_box("Slide", (0.0, -0.076, 0.034), (0.032, 0.186, 0.040), M["gun_metal"], bevel=0.006)
gun_box("SlideSerrationA", (0.0, 0.005, 0.036), (0.034, 0.010, 0.032), M["gun_grip"], bevel=0.003)
gun_box("SlideSerrationB", (0.0, -0.009, 0.036), (0.034, 0.010, 0.032), M["gun_grip"], bevel=0.003)
gun_box("Barrel", (0.0, -0.170, 0.030), (0.024, 0.038, 0.022), M["gun_metal"], bevel=0.005)
gun_box("Muzzle", (0.0, -0.190, 0.030), (0.014, 0.010, 0.014), M["gun_grip"], bevel=0.003)
gun_box("Frame", (0.0, -0.060, 0.008), (0.030, 0.126, 0.022), M["gun_metal"], bevel=0.005)
gun_box("Grip", (0.0, 0.010, -0.048), (0.032, 0.052, 0.112), M["gun_grip"], bevel=0.008, rot=(math.radians(12), 0, 0))
gun_box("GripAccent", (0.0, 0.012, -0.070), (0.034, 0.036, 0.046), M["gun_accent"], bevel=0.005, rot=(math.radians(12), 0, 0))
gun_box("MagBase", (0.0, 0.022, -0.110), (0.036, 0.058, 0.014), M["gun_metal"], bevel=0.004, rot=(math.radians(12), 0, 0))
gun_box("FrontSight", (0.0, -0.158, 0.059), (0.008, 0.012, 0.012), M["gun_metal"], bevel=0.002)
gun_box("RearSight", (0.0, 0.010, 0.060), (0.022, 0.012, 0.012), M["gun_metal"], bevel=0.002)
gun_box("Hammer", (0.0, 0.022, 0.044), (0.012, 0.018, 0.020), M["gun_metal"], bevel=0.004, rot=(math.radians(-18), 0, 0))
tg = make_torus("PistolTriggerGuard", (0.0, -0.022, -0.025), (1, 0, 0), 0.027, 0.0038,
                M["gun_metal"], major_seg=20, minor_seg=8, scale_u=1.15, scale_v=0.70, char=False)
tg.matrix_world = Matrix.Translation(GUN_ORIGIN)
prop_track(tg)
gun_box("Trigger", (0.0, -0.022, -0.024), (0.009, 0.008, 0.028), M["gun_grip"],
        bevel=0.003, rot=(math.radians(-18), 0, 0))
ACTIVE_COL = CHAR_COL

print("CHARACTER PART COUNT:", len(CHAR_OBJS), "PROP PART COUNT:", len(PROP_OBJS))


# ------------------------------------------------------------------ 17-bone PC487 armature (A-pose rest)

BONE_DEFS = [
    ("hips", None, (0.0, 0.006, 0.880), (0.0, 0.006, 1.000)),
    ("spine", "hips", (0.0, 0.006, 1.000), (0.0, 0.004, 1.180)),
    ("chest", "spine", (0.0, 0.004, 1.180), (0.0, 0.004, 1.400)),
    ("neck", "chest", (0.0, 0.010, 1.440), (0.0, 0.010, 1.540)),
    ("head", "neck", (0.0, 0.010, 1.540), (0.0, 0.010, 1.790)),
    ("upperArmL", "chest", tuple(SH_L), tuple(EL_L)),
    ("forearmL", "upperArmL", tuple(EL_L), tuple(WR_L)),
    ("handL", "forearmL", tuple(WR_L), tuple(HAND_END_L)),
    ("upperArmR", "chest", tuple(SH_R), tuple(EL_R)),
    ("forearmR", "upperArmR", tuple(EL_R), tuple(WR_R)),
    ("handR", "forearmR", tuple(WR_R), tuple(HAND_END_R)),
    ("thighL", "hips", tuple(HIP_L), tuple(KNEE_L)),
    ("shinL", "thighL", tuple(KNEE_L), tuple(ANKLE_L)),
    ("footL", "shinL", tuple(ANKLE_L), tuple(TOE_L)),
    ("thighR", "hips", tuple(HIP_R), tuple(KNEE_R)),
    ("shinR", "thighR", tuple(KNEE_R), tuple(ANKLE_R)),
    ("footR", "shinR", tuple(ANKLE_R), tuple(TOE_R)),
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
    rig["rest_pose"] = "A-pose (arms relaxed down/out ~30 deg)"
    rig["bone_count"] = 17
    return rig


RIG = build_rig()


# ------------------------------------------------------------------ procedural skin weights (max 4, normalized)

HEAD_PREFIXES = (
    "ChristianHead", "Ear", "EyeWhite", "IrisOuter", "IrisMid", "IrisInner", "Pupil", "Glint",
    "UpperLid", "LashLine", "LowerLid", "Brow", "Nose", "Nostril", "UpperLip", "LowerLip", "MouthLine",
    "SmileCorner", "Hair", "Sideburn", "Hat", "FrogEye", "Glasses",
)
TORSO_PREFIXES = (
    "HoodieTorso", "HoodieHem", "HoodiePocket", "HoodiePrint", "HoodieDrawstring",
    "HoodieCollar", "NecklaceChain",
)
SLEEVE_PREFIXES = ("SleeveL", "SleeveR")
CUFF_PREFIXES = ("SleeveGather", "SleeveCuff")
HAND_PREFIXES = ("HandL", "HandR")


def clamp01(v):
    return max(0.0, min(1.0, v))


def smoothstep(t):
    t = clamp01(t)
    return t * t * (3 - 2 * t)


def torso_weights(z):
    if z <= 0.98:
        return {"hips": 1.0}
    if z < 1.10:
        t = smoothstep((z - 0.98) / 0.12)
        return {"hips": 1 - t, "spine": t}
    if z < 1.21:
        return {"spine": 1.0}
    if z < 1.34:
        t = smoothstep((z - 1.21) / 0.13)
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
    if s < 0.050:
        return {"chest": 0.36, up: 0.64}
    if s < 0.160:
        t = smoothstep((s - 0.050) / 0.110)
        return {"chest": 0.36 * (1 - t), up: 1 - 0.36 * (1 - t)}
    if s < ef - 0.060:
        return {up: 1.0}
    if s < ef + 0.070:
        t = smoothstep((s - (ef - 0.060)) / 0.130)
        return {up: 1 - t, fo: t}
    return {fo: 1.0}


def leg_weights(z, tag):
    thigh, shin, foot = f"thigh{tag}", f"shin{tag}", f"foot{tag}"
    if z >= 0.830:
        t = smoothstep((z - 0.830) / 0.085)
        return {"hips": t * 0.95, thigh: 1.0 - t * 0.95}
    if z >= 0.565:
        return {thigh: 1.0}
    if z >= 0.450:
        t = smoothstep((0.565 - z) / 0.115)
        return {thigh: 1 - t, shin: t}
    if z >= 0.162:
        return {shin: 1.0}
    t = smoothstep((0.162 - z) / 0.070) * 0.32
    return {shin: 1 - t, foot: t}


def weights_for(name, p):
    if name.startswith("Pistol"):
        return {"handR": 1.0}
    if name == "Neck":
        return {"neck": 1.0}
    if name.startswith(HEAD_PREFIXES):
        return {"head": 1.0}
    if name == "HoodieHoodRoll":
        return {"chest": 0.80, "neck": 0.20}
    if name.startswith("HeadphoneBand"):
        return {"chest": 0.86, "neck": 0.14}
    if name.startswith(("HeadphoneCup", "HeadphoneCushion", "HeadphonePlate", "HeadphoneRing",
                        "HeadphoneDot", "HeadphoneYoke")):
        return {"chest": 1.0}
    if name.startswith("HoodieHood"):
        return torso_weights(p.z)
    if name.startswith(TORSO_PREFIXES):
        return torso_weights(p.z)
    for tag in ("L", "R"):
        if name.startswith(f"Sleeve{tag}"):
            return sleeve_weights(p, tag)
        if name.startswith(f"SleeveGather{tag}") or name.startswith(f"SleeveCuff{tag}"):
            return {f"forearm{tag}": 1.0}
        if name == f"WristSkin{tag}":
            return {f"forearm{tag}": 0.45, f"hand{tag}": 0.55}
        if name.startswith(f"Hand{tag}"):
            return {f"hand{tag}": 1.0}
        if name.startswith(f"PantsLeg{tag}") or name.startswith(f"LegSeam{tag}") \
                or name.startswith(f"LegKneeFold{tag}") or name.startswith(f"PantsCuff{tag}"):
            return leg_weights(p.z, tag)
        if name.startswith(f"CargoPocket{tag}") or name.startswith(f"CargoFlap{tag}") \
                or name.startswith(f"CargoSnap{tag}") or name.startswith(f"CargoPocketBellows{tag}"):
            return leg_weights(p.z, tag)
        if name.startswith(f"Shoe{tag}"):
            return {f"foot{tag}": 1.0}
    if name.startswith("Bracelet"):
        return {"forearmL": 0.60, "handL": 0.40}
    if name.startswith(("PantsPelvis", "PantsWaistband", "PantsFlySeam")):
        return {"hips": 1.0}
    return None


def bind_character(rig):
    bpy.context.view_layer.update()
    unbound = []
    all_objs = [o for o in CHAR_OBJS if o.name in bpy.data.objects] + \
               [o for o in PROP_OBJS if o.name in bpy.data.objects]
    for obj in all_objs:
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
            entries = sorted(entries, key=lambda e: -e[1])[:4]
            total2 = sum(wt for _, wt in entries) or 1.0
            entries = [(b, wt / total2) for b, wt in entries]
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
        mod = obj.modifiers.new(f"{CAP}Armature", "ARMATURE")
        mod.object = rig
        mod.use_vertex_groups = True
        obj.parent = rig
        obj.matrix_parent_inverse = Matrix.Identity(4)
    bpy.context.view_layer.update()
    if unbound:
        raise RuntimeError(f"Unbound character parts (no weights rule): {sorted(set(unbound))}")
    print("RIGGED:", len(all_objs), "meshes (character", len(CHAR_OBJS), "+ prop", len(PROP_OBJS), ") to", rig.name)
    RIG_OBJS["rig"] = rig
    RIG_OBJS["meshes"] = all_objs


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


def aim_pose_bone(rig, bone, target_dir):
    """Aim a pose bone's head->tail axis along a world direction, pivoting at its head."""
    bpy.context.view_layer.update()
    pb = rig.pose.bones[bone]
    current = pb.tail - pb.head
    if current.length < 1e-6:
        return
    q = current.normalized().rotation_difference(Vector(target_dir).normalized())
    head = pb.head.copy()
    pb.matrix = Matrix.Translation(head) @ q.to_matrix().to_4x4() @ Matrix.Translation(-head) @ pb.matrix
    bpy.context.view_layer.update()


def apply_hero_pose(rig=None, full=True):
    """Temporary editorial hero stance; always cleared before saving/exporting."""
    rig = rig or RIG
    clear_pose(rig)
    if full:
        # relaxed confident stance: slight body turn toward camera, left hand tucked into
        # the kangaroo pocket, right arm hanging easy, small head tilt.
        rotate_bone_world(rig, "spine", (0, 0, 1), -4.0)
        rotate_bone_world(rig, "chest", (0, 0, 1), -4.0)
        rotate_bone_world(rig, "head", (0, 0, 1), -7.0)
        rotate_bone_world(rig, "head", (0, 1, 0), 2.5)
        # weight shift: left leg slightly forward, right foot planted a little back
        rotate_bone_world(rig, "thighL", (1, 0, 0), -4.0)
        rotate_bone_world(rig, "shinL", (1, 0, 0), 5.0)
        rotate_bone_world(rig, "footL", (1, 0, 0), -1.0)
        rotate_bone_world(rig, "thighR", (1, 0, 0), 2.5)
        # right arm (camera side) hangs relaxed and close to the hoodie
        aim_pose_bone(rig, "upperArmR", (-0.08, 0.06, -0.995))
        aim_pose_bone(rig, "forearmR", (-0.05, -0.20, -0.978))
        aim_pose_bone(rig, "handR", (-0.03, -0.25, -0.968))
        # left arm hangs easy with a slightly softer elbow so the stance feels relaxed, not stiff
        aim_pose_bone(rig, "upperArmL", (-0.07, 0.075, -0.995))
        aim_pose_bone(rig, "forearmL", (-0.06, -0.25, -0.966))
        aim_pose_bone(rig, "handL", (-0.02, -0.30, -0.954))
    else:
        # portrait: shoulders softly squared, small head tilt, chin up, warm eye contact
        rotate_bone_world(rig, "chest", (0, 0, 1), -3.0)
        rotate_bone_world(rig, "chest", (1, 0, 0), 1.5)
        rotate_bone_world(rig, "neck", (0, 0, 1), -2.0)
        rotate_bone_world(rig, "head", (0, 0, 1), -5.0)
        rotate_bone_world(rig, "head", (0, 1, 0), 2.0)
        rotate_bone_world(rig, "head", (1, 0, 0), -1.5)
        rotate_bone_world(rig, "upperArmR", (0, 1, 0), -4.0)
        rotate_bone_world(rig, "upperArmL", (0, 1, 0), 4.0)
    bpy.context.view_layer.update()


def bone_pose_report(rig=None):
    rig = rig or RIG
    rep = {}
    for n in ("handL", "handR", "head", "footL", "footR"):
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
        step = max(1, len(me.vertices) // 16)
        pts = [ev.matrix_world @ me.vertices[i].co for i in range(0, len(me.vertices), step)]
        ev.to_mesh_clear()
        return pts

    before_hand = sample("HandRPalm")
    before_shoe = sample("ShoeLOutsole")
    before_hat = sample("HatCrown")
    rotate_bone_world(rig, "forearmR", (1, 0, 0), -42.0)
    after_hand = sample("HandRPalm")
    hand_move = max((a - b).length for a, b in zip(before_hand, after_hand))
    clear_pose(rig)
    rotate_bone_world(rig, "thighL", (1, 0, 0), -32.0)
    after_shoe = sample("ShoeLOutsole")
    leg_move = max((a - b).length for a, b in zip(before_shoe, after_shoe))
    clear_pose(rig)
    rotate_bone_world(rig, "head", (0, 0, 1), 28.0)
    after_hat = sample("HatCrown")
    hat_move = max((a - b).length for a, b in zip(before_hat, after_hat))
    clear_pose(rig)
    print(f"DEFORM TEST: handR moved {hand_move:.3f} m, shoeL moved {leg_move:.3f} m, hat moved {hat_move:.3f} m")
    assert hand_move > 0.08 and leg_move > 0.15 and hat_move > 0.05
    return {"handR_move_m": round(hand_move, 3), "shoeL_move_m": round(leg_move, 3), "hat_move_m": round(hat_move, 3)}


# ------------------------------------------------------------------ editorial studio set (not exported)

ACTIVE_COL = STUDIO_COL
WALL_Y = 1.250

make_box("StudioBackWall", (0.0, WALL_Y + 0.060, 1.65), (8.0, 0.12, 3.5), M["wall"], char=False)
make_box("StudioFloor", (0.0, -1.55, -0.060), (9.0, 8.0, 0.12), M["floor"], char=False)
make_box("StudioBaseboard", (0.0, WALL_Y - 0.025, 0.070), (8.0, 0.050, 0.140), M["baseboard"],
         bevel=0.010, segments=2, char=False)
for sx in (-2.4, -1.8, -1.2, -0.6, 0.0, 0.6, 1.2, 1.8, 2.4):
    make_box(f"StudioFloorSeam{sx}", (sx, -1.55, 0.0015), (0.005, 8.0, 0.0015), M["floor_seam"], char=False)

# oval woven rug under the character (top at z=0.001, soles remain on the ground)
make_loft_z("StudioRug", [(-0.012, 0.84, 0.62, 0.0), (0.0010, 0.84, 0.62, 0.0), (0.0012, 0.83, 0.61, 0.0)],
            M["rug"], segments=64, char=False).location.y = -0.12
rug_trim = make_torus("StudioRugTrim", (0.0, -0.12, 0.0020), (0, 0, 1), 0.815, 0.012,
                      M["rug_trim"], major_seg=64, minor_seg=8, scale_u=1.0, scale_v=0.735, char=False)
rug_trim2 = make_torus("StudioRugTrim2", (0.0, -0.12, 0.0022), (0, 0, 1), 0.74, 0.006,
                       M["rug"], major_seg=56, minor_seg=6, scale_u=1.0, scale_v=0.745, char=False)

# sage arch panel, cream inner arch, botanical line art
ARCH_CX = 0.0
make_arch_panel("StudioArchOuter", ARCH_CX, WALL_Y - 0.036, 0.22, 1.50, 0.62, M["arch"],
                depth=0.036, bevel=0.012, seg=36, char=False)
make_arch_panel("StudioArchInner", ARCH_CX, WALL_Y - 0.056, 0.30, 1.48, 0.515, M["arch_inner"],
                depth=0.020, bevel=0.009, seg=36, char=False)
ART_Y = WALL_Y - 0.062
arch_line = [(-0.390, 0.45), (-0.390, 1.47)]
for k in range(1, 20):
    a = math.pi * k / 20
    arch_line.append((0.390 * math.cos(a), 1.47 + 0.390 * math.sin(a)))
arch_line += [(-0.390, 1.47)]
make_sweep("StudioArchLine", [(ARCH_CX + x, ART_Y, z) for x, z in arch_line],
           [0.010] * len(arch_line), M["arch_line"], sides=8, samples_per_seg=4, char=False)
# simple eucalyptus-like stem + leaves inside the arch
stem_art = [(0.0, ART_Y, 0.56), (-0.055, ART_Y, 0.76), (0.035, ART_Y, 0.98),
            (-0.040, ART_Y, 1.22), (0.015, ART_Y, 1.48), (0.0, ART_Y, 1.66)]
make_sweep("StudioArchStem", stem_art, [0.014, 0.015, 0.014, 0.012, 0.010, 0.007],
           M["arch_ochre"], sides=8, samples_per_seg=8, char=False)


def studio_leaf(idx, bx, bz, side, w, h, mat):
    y = ART_Y - 0.004
    pts = [(ARCH_CX + bx, y, bz), (ARCH_CX + bx + side * w * 0.62, y, bz + h * 0.25),
           (ARCH_CX + bx + side * w, y, bz + h)]
    make_sweep(f"StudioArchLeaf{idx}", pts, [0.022, 0.056, 0.010], mat, sides=10,
               samples_per_seg=6, char=False)


for i, (bx, bz, side, w, h, mat) in enumerate([
        (0.00, 0.66, -1, 0.22, 0.12, M["arch_line"]),
        (-0.05, 0.76, 1, 0.23, 0.14, M["arch_ochre"]),
        (0.02, 0.88, -1, 0.24, 0.13, M["arch_line"]),
        (0.03, 1.04, 1, 0.22, 0.14, M["arch_ochre"]),
        (-0.02, 1.19, -1, 0.20, 0.13, M["arch_line"]),
        (0.01, 1.34, 1, 0.19, 0.12, M["arch_ochre"]),
        (0.00, 1.49, -1, 0.14, 0.10, M["arch_line"])]):
    studio_leaf(i, bx, bz, side, w, h, mat)

# potted rubber plant on the right
PLANT_X, PLANT_Y = 0.92, 0.70
pot = make_loft_z("StudioPlantPot", [(0.000, 0.190, 0.190, 0.0), (0.030, 0.205, 0.205, 0.0),
                                     (0.360, 0.228, 0.228, 0.0), (0.398, 0.242, 0.242, 0.0),
                                     (0.420, 0.242, 0.242, 0.0)], M["pot"], segments=32, char=False)
pot.location.x = PLANT_X
pot.location.y = PLANT_Y
pot.location.z = 0.0
make_torus("StudioPlantPotBand", (PLANT_X, PLANT_Y, 0.372), (0, 0, 1), 0.232, 0.011,
           M["pot_dark"], major_seg=36, minor_seg=8, char=False)
make_ellipsoid("StudioPlantSoil", (PLANT_X, PLANT_Y, 0.412), (0.218, 0.218, 0.016),
               M["soil"], segments=22, rings=8, char=False)
rnd_plant = random.Random(88)
for k in range(8):
    ang = -0.5 + k * (2.2 / 7) + rnd_plant.uniform(-0.14, 0.14)
    reach = rnd_plant.uniform(0.20, 0.40)
    top_z = rnd_plant.uniform(0.95, 1.62)
    bx = PLANT_X + math.cos(ang) * 0.070
    by = PLANT_Y + math.sin(ang) * 0.055
    tip = Vector((PLANT_X + math.cos(ang) * reach, PLANT_Y + math.sin(ang) * reach * 0.55, top_z))
    mid = Vector((bx + (tip.x - bx) * 0.42 + 0.03 * math.cos(ang),
                  by + (tip.y - by) * 0.42, 0.42 + (top_z - 0.42) * 0.62))
    make_sweep(f"StudioPlantStem{k}", [(bx, by, 0.415), mid, tip],
               [0.016, 0.011, 0.0045], M["stem"], sides=8, samples_per_seg=5, char=False)
    for j in range(3):
        lc = tip + Vector((rnd_plant.uniform(-0.11, 0.11), rnd_plant.uniform(-0.06, 0.035),
                           rnd_plant.uniform(-0.16, 0.05)))
        if j == 1:
            lc = mid + Vector((math.cos(ang) * rnd_plant.uniform(0.06, 0.15), -0.025, 0.06))
        yaw = ang + rnd_plant.uniform(-0.9, 0.9)
        tilt_x = rnd_plant.uniform(-0.5, 0.5)
        tilt_y = rnd_plant.uniform(-0.6, 0.6)
        make_ellipsoid(f"StudioPlantLeaf{k}_{j}", lc,
                       (rnd_plant.uniform(0.078, 0.108), rnd_plant.uniform(0.014, 0.020),
                        rnd_plant.uniform(0.120, 0.158)),
                       M["leaf"] if (k + j) % 3 else M["leaf2"], segments=16, rings=9,
                       rot=(tilt_x, tilt_y, yaw), char=False)

# small oak side table with stacked books + a tiny ceramic frog on the left
STOOL_X, STOOL_Y = -0.93, 0.58
make_loft_z("StudioStoolTop", [(0.535, 0.205, 0.205, 0.0), (0.560, 0.225, 0.225, 0.0),
                               (0.578, 0.225, 0.225, 0.0), (0.586, 0.212, 0.212, 0.0)],
            M["stool"], segments=36, char=False).location = (STOOL_X, STOOL_Y, 0.0)
make_tube("StudioStoolPost", (STOOL_X, STOOL_Y, 0.03), (STOOL_X, STOOL_Y, 0.535), 0.036, 0.045,
          M["stool"], segments=14, char=False)
make_loft_z("StudioStoolFoot", [(0.0, 0.165, 0.165, 0.0), (0.025, 0.178, 0.178, 0.0),
                                (0.045, 0.165, 0.165, 0.0)], M["stool"], segments=32, char=False).location = (STOOL_X, STOOL_Y, 0.0)
book_specs = [("StudioBookA", 0.586, 0.038, 0.30, 0.23, 0.0, M["book_red"]),
              ("StudioBookB", 0.624, 0.034, 0.27, 0.21, 14.0, M["book_cream"]),
              ("StudioBookC", 0.660, 0.030, 0.24, 0.19, -9.0, M["book_teal"])]
for nm, zc, th, bw, bd, rz, mat in book_specs:
    make_box(nm, (STOOL_X, STOOL_Y, zc), (bw, bd, th), mat, bevel=0.008, segments=2,
             rot=(0.0, 0.0, math.radians(rz)), char=False)
    make_box(nm + "Pages", (STOOL_X + 0.02, STOOL_Y, zc), (bw * 0.86, bd * 0.93, th * 0.62),
             M["book_cream"], bevel=0.004, segments=2, rot=(0.0, 0.0, math.radians(rz)), char=False)
# ceramic frog figurine on the books
make_ellipsoid("StudioFrogBody", (STOOL_X + 0.01, STOOL_Y - 0.01, 0.707), (0.062, 0.050, 0.036),
               M["frog_ceramic"], segments=20, rings=10, char=False)
for s in (-1, 1):
    make_ellipsoid(f"StudioFrogEyeCup{s}", (STOOL_X + 0.01 + s * 0.030, STOOL_Y - 0.028, 0.738),
                   (0.023, 0.018, 0.022), M["frog_ceramic"], segments=16, rings=9, char=False)
    make_ellipsoid(f"StudioFrogEyeWhite{s}", (STOOL_X + 0.01 + s * 0.032, STOOL_Y - 0.041, 0.738),
                   (0.014, 0.006, 0.014), M["hat_white"], segments=14, rings=8, char=False)
    make_ellipsoid(f"StudioFrogEyePupil{s}", (STOOL_X + 0.01 + s * 0.032, STOOL_Y - 0.046, 0.738),
                   (0.006, 0.003, 0.0075), M["hat_black"], segments=10, rings=6, char=False)


# ------------------------------------------------------------------ editorial lighting, camera, render settings

ACTIVE_COL = LIGHT_COL
world = bpy.data.worlds.new("ChristianStudioWorld")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
bg.inputs["Color"].default_value = srgb(222, 211, 196)
bg.inputs["Strength"].default_value = 0.25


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


add_area("KeyLight", (-2.25, -2.20, 2.50), (0.0, -0.10, 1.35), 1.65, 170, (1.0, 0.93, 0.84))
add_area("FillLight", (2.05, -2.20, 1.88), (0.0, 0.0, 1.25), 2.4, 34, (0.80, 0.88, 1.0))
add_area("RimLight", (0.65, 0.95, 2.72), (0.0, 0.05, 1.52), 1.35, 122, (1.0, 0.86, 0.68))
add_area("WallWash", (-0.65, 0.80, 2.75), (-0.45, 1.25, 1.30), 2.0, 42, (1.0, 0.89, 0.73))

cam_data = bpy.data.cameras.new("ChristianCamera")
cam = bpy.data.objects.new("ChristianCamera", cam_data)
link(cam, STUDIO_COL)
scene.camera = cam
cam_data.sensor_width = 36.0
cam_data.sensor_fit = "AUTO"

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
scene.view_settings.exposure = 0.05
scene.view_settings.gamma = 1.0

VIEWS = {
    "portrait": {
        "loc": (-0.56, -1.46, 1.705), "target": (0.0, -0.025, 1.670), "lens": 83.0, "fstop": 3.2,
        "name": f"{NAME}_portrait.png", "preview": "preview_portrait.png",
    },
    "full": {
        "loc": (-0.76, -3.18, 1.32), "target": (0.02, -0.10, 0.945), "lens": 57.0, "fstop": 4.2,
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


def save_highres_blend():
    clear_pose(RIG)
    for obj in PROP_OBJS:
        if obj.name in bpy.data.objects:
            obj.hide_render = True
    v = VIEWS["portrait"]
    aim_camera(v["loc"], v["target"], v["lens"], v["fstop"], (760, 950), 18)
    scene.render.filepath = os.path.join(OUT_DIR, v["name"])
    bpy.ops.wm.save_as_mainfile(filepath=HIGH_BLEND)
    print("SAVED", HIGH_BLEND)


# ------------------------------------------------------------------ compact rigged game export (2 skinned meshes, COLOR_0)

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


def make_vc_material(name, roughness=0.80, metallic=0.0):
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
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.35
    mat.use_backface_culling = False
    return mat


def bake_vertex_color(obj, vc_mat):
    me = obj.data
    mat_names = [m.name if m else "" for m in me.materials]
    fallback = (0.5, 0.5, 0.5, 1.0)
    ca = me.color_attributes.get("Col")
    if ca is not None:
        me.color_attributes.remove(ca)
    ca = me.color_attributes.new(name="Col", type="FLOAT_COLOR", domain="CORNER")
    if len(mat_names) == 1:
        c = GAME_COLORS.get(mat_names[0], fallback)
        cols = [c] * len(me.loops)
    else:
        cols = [fallback] * len(me.loops)
        for poly in me.polygons:
            mi = poly.material_index
            mname = mat_names[mi] if mi < len(mat_names) else ""
            c = GAME_COLORS.get(mname, fallback)
            for li in poly.loop_indices:
                cols[li] = c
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
    if name.startswith("Pistol"):
        return "Prop"
    if name.startswith(("Hair", "Sideburn", "Brow", "Hat", "FrogEye")):
        return "Headwear"
    if name.startswith(("ChristianHead", "Ear", "EyeWhite", "Iris", "Pupil", "Glint", "UpperLid",
                        "LashLine", "LowerLid", "Nose", "Nostril", "UpperLip", "LowerLip",
                        "MouthLine", "SmileCorner", "Neck", "WristSkin", "Hand")):
        return "Body"
    return "Clothes"


def normalize_and_limit_weights(obj, max_influences=4):
    """Keep the strongest <=4 influences per vertex and renormalize after decimation."""
    fixed = 0
    vgs = list(obj.vertex_groups)
    for v in obj.data.vertices:
        entries = [(g.group, g.weight) for g in v.groups if g.weight > 1e-6]
        if not entries:
            continue
        entries.sort(key=lambda e: -e[1])
        keep = entries[:max_influences]
        total = sum(w for _, w in keep) or 1.0
        drop = entries[max_influences:]
        need = bool(drop) or abs(total - 1.0) > 1e-4
        if not need:
            continue
        for gi, wt in keep:
            vgs[gi].remove([v.index])
        for gi, wt in keep:
            vgs[gi].add([v.index], wt / total, "REPLACE")
        fixed += 1
    if fixed:
        print(f"WEIGHT NORMALIZE {obj.name}: fixed {fixed} verts (>4 influences or rounding)")
    bpy.context.view_layer.update()


def verify_weights(obj, bone_names):
    allowed = set(bone_names)
    bad_groups = [vg.name for vg in obj.vertex_groups if vg.name not in allowed]
    unweighted = 0
    non_normal = 0
    max_inf = 0
    for v in obj.data.vertices:
        ws = [g.weight for g in v.groups if g.weight > 1e-5]
        total = sum(ws)
        max_inf = max(max_inf, len(ws))
        if total < 0.01:
            unweighted += 1
        elif abs(total - 1.0) > 0.03:
            non_normal += 1
    return {"verts": len(obj.data.vertices), "bad_groups": bad_groups, "unweighted": unweighted,
            "non_normalized": non_normal, "max_influences": max_inf}


def glb_json(path):
    data = open(path, "rb").read()
    magic, version, total = struct.unpack("<4sII", data[:12])
    assert magic == b"glTF" and version == 2, "not a GLB v2"
    jlen, jtype = struct.unpack("<II", data[12:20])
    j = json.loads(data[20:20 + jlen].decode("utf-8"))
    return data, j


def validate_glb(path, expected_bones, expected_meshes=("Christian_Character", "Christian_Pistol")):
    data, j = glb_json(path)
    nodes = j.get("nodes", [])
    meshes = j.get("meshes", [])
    skins = j.get("skins", [])
    mats = j.get("materials", [])
    accessors = j.get("accessors", [])
    prim_info = []
    total_tris = 0
    for m in meshes:
        for pr in m.get("primitives", []):
            attrs = sorted(pr.get("attributes", {}).keys())
            cnt = accessors[pr["indices"]]["count"] if "indices" in pr else accessors[pr["attributes"]["POSITION"]]["count"]
            tris = cnt // 3
            total_tris += tris
            prim_info.append({"mesh": m.get("name"), "attributes": attrs, "material": pr.get("material"),
                              "tris": tris, "has_color0": "COLOR_0" in attrs})
    joint_names = [nodes[i].get("name") for i in skins[0].get("joints", [])] if skins else []
    info = {
        "file_bytes": len(data), "bytes_mb": round(len(data) / (1024 * 1024), 3),
        "nodes": len(nodes), "node_names": [n.get("name") for n in nodes],
        "meshes": len(meshes), "mesh_names": [m.get("name") for m in meshes],
        "skins": len(skins), "joints": len(joint_names), "joint_names": joint_names,
        "materials": len(mats), "material_names": [m.get("name") for m in mats],
        "primitives": prim_info, "animations": len(j.get("animations", [])),
        "textures": len(j.get("textures", [])), "images": len(j.get("images", [])),
        "total_tris": total_tris,
    }
    print("GLB VALIDATION:", json.dumps(info, indent=2))
    assert info["meshes"] == 2, info
    assert info["skins"] == 1 and info["joints"] == 17, info
    assert sorted(joint_names) == sorted(expected_bones), (joint_names, expected_bones)
    assert all(len(m.get("primitives", [])) == 1 for m in meshes), "expected 1 primitive per mesh"
    assert all(p["has_color0"] for p in prim_info), "COLOR_0 missing"
    assert all({"JOINTS_0", "WEIGHTS_0"}.issubset(set(p["attributes"])) for p in prim_info), "skinning attrs missing"
    assert all("TEXCOORD_0" not in p["attributes"] for p in prim_info), "unexpected UVs"
    assert info["materials"] == 2, "expected one vertex-colored material per mesh"
    assert info["textures"] == 0 and info["images"] == 0, "textures/images must not be present"
    assert info["animations"] == 0, "animations should be off"
    assert 22000 <= info["total_tris"] <= 28000, info["total_tris"]
    assert info["file_bytes"] < 1_500_000, info["file_bytes"]
    assert 18 <= info["nodes"] <= 22, info["nodes"]
    assert set(expected_meshes).issubset(set(info["mesh_names"])), info["mesh_names"]
    return info


def export_character_glb():
    clear_pose(RIG)
    os.makedirs(MODELS_DIR, exist_ok=True)
    vc_char = make_vc_material(f"{CAP}_VertexColor", roughness=0.80, metallic=0.0)
    vc_prop = make_vc_material(f"{CAP}_PistolMaterial", roughness=0.46, metallic=0.22)
    groups = {"Body": [], "Clothes": [], "Headwear": [], "Prop": []}
    for obj in list(CHAR_OBJS) + list(PROP_OBJS):
        if obj.name in bpy.data.objects and obj.type == "MESH":
            groups[classify_group(obj.name)].append(obj)
    print("EXPORT GROUPS:", {k: len(v) for k, v in groups.items()})
    if "--stats" in sys.argv:
        rows = []
        for gname, objs in groups.items():
            for o in objs:
                rows.append((gname, tri_count(o.data), o.name))
        rows.sort(key=lambda t: -t[1])
        print("TOP SOURCE TRIS:")
        for g, t, n in rows[:80]:
            print(f"  {g:8s} {t:6d}  {n}")
        print("SOURCE GROUP TRIS:", {g: sum(tri_count(o.data) for o in objs) for g, objs in groups.items()})

    deform = rig_deform_test(RIG)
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
            bake_vertex_color(obj, vc_prop if gname == "Prop" else vc_char)

    targets = {"Body": 7600, "Clothes": 11400, "Headwear": 6400, "Prop": 900}
    RULES = {
        "Body": [
            ("ChristianHead", 0.0, 3000), ("Glint", 1.0, 0), ("EyeWhite", 0.45, 100),
            ("Iris", 0.40, 70), ("Pupil", 0.40, 50), ("UpperLip", 0.55, 70), ("LowerLip", 0.55, 80),
            ("MouthLine", 0.50, 50), ("SmileCorner", 1.0, 0), ("Nostril", 0.85, 0),
            ("NoseBridge", 0.45, 620), ("UpperLid", 0.45, 50), ("LashLine", 0.50, 40),
            ("LowerLid", 0.45, 50), ("Hand", 0.40, 60), ("WristSkin", 0.50, 60),
            ("Ear", 0.45, 80), ("Neck", 0.50, 80),
        ],
        "Clothes": [
            ("Glasses", 0.85, 80), ("HoodiePrintWord", 0.80, 40), ("HoodiePrint", 0.70, 120),
            ("HoodiePocketWelt", 0.70, 40), ("HoodiePocket", 0.55, 120), ("HoodieDrawstringTip", 0.80, 0),
            ("HoodieDrawstring", 0.60, 40), ("HoodieCollar", 0.45, 80), ("HoodieHoodFold", 0.50, 50),
            ("HoodieHood", 0.45, 150), ("HoodieHem", 0.50, 100), ("HoodieTorso", 0.30, 500),
            ("SleeveGather", 0.50, 40), ("SleeveCuff", 0.45, 70), ("Sleeve", 0.30, 220),
            ("HeadphoneBand", 0.55, 60), ("HeadphoneCup", 0.50, 100), ("HeadphoneCushion", 0.50, 60),
            ("HeadphonePlate", 0.50, 40), ("HeadphoneRing", 0.65, 30), ("HeadphoneDot", 0.70, 0),
            ("HeadphoneYoke", 0.70, 20), ("NecklaceChain", 0.80, 50),
            ("BraceletBand", 0.70, 40), ("BraceletBead", 0.80, 0),
            ("PantsPelvis", 0.35, 220), ("PantsWaistband", 0.40, 60), ("PantsFlySeam", 0.60, 0),
            ("PantsLeg", 0.28, 260), ("PantsCuff", 0.40, 70), ("LegSeam", 0.50, 30),
            ("LegKneeFold", 0.60, 20), ("CargoPocketBellows", 0.60, 20), ("CargoPocket", 0.45, 50),
            ("CargoFlap", 0.50, 30), ("CargoSnap", 0.70, 0),
            ("ShoeOutsole", 0.45, 80), ("ShoeMidsole", 0.35, 60), ("ShoeUpper", 0.25, 80),
            ("ShoeToeBumper", 0.45, 40), ("ShoeTongue", 0.35, 40), ("ShoeCollar", 0.35, 40),
            ("ShoeSide", 0.45, 30), ("ShoeHeel", 0.50, 30), ("ShoeMudguard", 0.45, 40),
            ("ShoeLaceKnot", 0.60, 20), ("ShoeLace", 0.60, 30),
        ],
        "Headwear": [
            ("HatBrimStitch", 0.55, 50), ("HatBrimUndersideRim", 0.50, 40), ("HatBrim", 0.32, 700),
            ("HatCrown", 0.30, 500), ("HatSmileStar", 0.75, 30), ("HatSmile", 0.70, 70),
            ("HatSeam", 0.50, 30), ("HatTopButton", 0.50, 20),
            ("FrogEyeStitchRim", 0.65, 40), ("FrogEyeStar", 0.80, 40), ("FrogEyeWhite", 0.55, 60),
            ("FrogEyeCup", 0.35, 100), ("FrogEyeBase", 0.40, 40),
            ("HairCap", 0.30, 150), ("HairNape", 0.35, 50), ("HairSide", 0.40, 40),
            ("HairTempleLock", 0.50, 25), ("HairTemple", 0.40, 40), ("HairFringeFill", 0.45, 30),
            ("HairFringe", 0.45, 60), ("Sideburn", 0.55, 25), ("Brow", 0.55, 45),
        ],
        "Prop": [
            ("PistolTriggerGuard", 0.45, 80), ("PistolGrip", 0.50, 60), ("PistolSlide", 0.45, 80),
        ],
    }
    DEFAULT_RULE = {"Body": (0.32, 50), "Clothes": (0.32, 40), "Headwear": (0.35, 35), "Prop": (0.45, 20)}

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
        activate(objs[0], objs)
        bpy.ops.object.join()
        g = bpy.context.view_layer.objects.active
        g.name = f"_G_{gname}"
        g.data.name = f"_G_{gname}"
        cur = tri_count(g.data)
        if cur > target * 1.12:
            decimate_obj(g, target)
        g.data.materials.clear()
        g.data.materials.append(vc_prop if gname == "Prop" else vc_char)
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
        print("MERGED GROUP", gname, source_tris[gname], "->", tri_count(g.data), "tris, floors", reserved, "ratio", round(ratio, 3))

    char_objs = [merged["Body"], merged["Clothes"], merged["Headwear"]]
    activate(char_objs[0], char_objs)
    bpy.ops.object.join()
    character = bpy.context.view_layer.objects.active
    character.name = f"{CAP}_Character"
    character.data.name = f"{CAP}_Character"
    prop = merged["Prop"]
    prop.name = f"{CAP}_Pistol"
    prop.data.name = f"{CAP}_Pistol"
    final_meshes = [character, prop]
    for obj, vc_mat in ((character, vc_char), (prop, vc_prop)):
        obj.data.materials.clear()
        obj.data.materials.append(vc_mat)
        ca = obj.data.color_attributes.get(TRI_ATTR)
        obj.data.color_attributes.active_color = ca
        obj.data.color_attributes.active_color_index = 0
        obj.data.color_attributes.render_color_index = 0
        obj.data.name = obj.name
        obj.hide_render = False
        set_smooth(obj, True)
        normalize_and_limit_weights(obj, 4)
        obj.parent = RIG
        obj.matrix_parent_inverse = Matrix.Identity(4)
        for mod in list(obj.modifiers):
            if mod.type == "ARMATURE":
                obj.modifiers.remove(mod)
        mod = obj.modifiers.new(f"{CAP}Armature", "ARMATURE")
        mod.object = RIG
        mod.use_vertex_groups = True
        obj["skinned_to"] = RIG.name
    bpy.context.view_layer.update()

    weight_stats = {}
    for obj in final_meshes:
        weight_stats[obj.name] = verify_weights(obj, BONE_NAMES)
        print("WEIGHT CHECK", obj.name, weight_stats[obj.name])
    assert all(not w["bad_groups"] and w["unweighted"] == 0 and w["non_normalized"] == 0
               and w["max_influences"] <= 4 for w in weight_stats.values()), weight_stats
    remaining_char_meshes = [o.name for o in bpy.data.objects if o.type == "MESH" and o.parent == RIG
                             and o not in final_meshes]
    assert not remaining_char_meshes, remaining_char_meshes

    tris_character = tri_count(character.data)
    tris_prop = tri_count(prop.data)
    total_tris = tris_character + tris_prop
    results_final = {
        f"{CAP}_Character": {"tris_before": sum(results[k]["tris_before"] for k in ("Body", "Clothes", "Headwear")),
                             "tris_after": tris_character, "materials": 1,
                             "groups": {k: {"tris_before": results[k]["tris_before"], "tris_after": results[k]["tris_after"]}
                                        for k in ("Body", "Clothes", "Headwear")}},
        f"{CAP}_Pistol": {"tris_before": results["Prop"]["tris_before"], "tris_after": tris_prop,
                          "materials": 1, "prop": "compact pistol, hidden in gameplay / weighted to handR"},
    }
    print("FINAL TRIS:", results_final, "TOTAL", total_tris)

    # strip the editorial studio so the game blend is compact: rig + 2 skinned meshes (+ hideable prop)
    for col in (STUDIO_COL, LIGHT_COL):
        for o in list(col.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.collections.remove(col)
    scene.camera = None
    game_world = bpy.data.worlds.new(f"{CAP}GameWorld")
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

    activate(RIG, final_meshes)
    bpy.context.view_layer.update()
    kwargs = dict(
        filepath=GLB_PATH, export_format="GLB", use_selection=True, export_apply=False,
        export_yup=True, export_skins=True, export_animations=False, export_materials="EXPORT",
        export_cameras=False, export_lights=False, export_texcoords=False, export_normals=True,
        export_tangents=False, export_vertex_color="ACTIVE", export_all_vertex_colors=False,
        export_active_vertex_color_when_no_material=True, export_influence_nb=4, export_all_influences=False,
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
    print("GLB VALIDATED OK")
    meta = {
        "character": "Christian",
        "source": "pc487/blender/christian_player.py",
        "reference_outfit": "green frog bucket hat, golden-tan stacked-sun-rings graphic hoodie, slate-blue over-ear headphones around neck, baggy olive-grey cargo trousers, chunky grey/cream sneakers, silver chain, coral bead bracelet",
        "rest_pose": "A-pose (arms relaxed down/out ~30 deg), built directly in bind pose; facing -Y in Blender, Y-up +Z-forward in glTF",
        "height_m": {"nominal_hat_crown": HAT_TOP, "nominal_frog_eye_tips": FROG_TOP,
                     "runtime_scale": 1.06, "in_game_top_of_hat_m": round(FROG_TOP * 1.06, 3),
                     "in_game_head_top_m": round(HEAD_TOP * 1.06, 3)},
        "landmarks_m": {"hip_joint": 0.90, "shoulder_joint": 1.418, "eye_line": round(EYE_Z, 3),
                        "head_height_chin_to_crown": 0.245, "sole_z": 0.0},
        "meshes": results_final,
        "total_tris": total_tris,
        "bones": BONE_NAMES, "bone_count": 17, "skeleton": RIG.name,
        "vertex_color_attribute": "Col (CORNER, FLOAT_COLOR, linear RGBA)",
        "game_materials": {"character": vc_char.name, "prop": vc_prop.name},
        "prop_slot": {"node": f"{CAP}_Pistol", "hand_bone": "handR", "hideable": True,
                      "contents": "compact stylized pistol prop (hidden in gameplay; PC487 equips its own weapon meshes)"},
        "weight_stats": weight_stats, "deform_test": deform, "glb": info,
        "notes": [
            "Primary runtime model is wired through pc487/src/engine/christianPlayerModel.js at inner scale 1.06, so frog-eye top ~2.02 m and soles sit on y=0.",
            "No textures, image maps, transparency or alpha cards; one vertex-colored opaque PBR material per mesh, COLOR_0 on both primitives.",
            "Hero renders use a temporary armature pose that is cleared before saving the high-res blend, game blend and GLB.",
        ],
        "qa": {
            "environment": "Firefox Wayland kiosk (port 9222), 1280x800, live http://127.0.0.1:5173/pc487/",
            "kiosk_fps_idle": {"christian_after_warmup": 60.31, "christian_first_sample": 56.65, "danny": 60.29, "benji": 60.19},
            "draw_calls_per_frame_same_view": {"christian": 35, "danny": 35, "benji": 35,
                                                "note": "identical 35 draw calls at the same idle view; dynamic world streaming later adds the same scene-side draws to every PC"},
            "normal_load_console": {"errors": 0, "warnings": 0},
            "fallback_test": "corrupt christian_player.glb -> warning from loader, automatic fallback to danny_glb (17 bones, enabled)",
            "verified_states": ["spawn default Christian at ~2.03 m, soles on ground", "idle front/back/side", "pistol idle hangs down + aim + fire (shotsFired +1)",
                                 "crouch/uncrouch with hips drop", "walk/run/jump/landing", "stick/rock/AK mounts in right hand", "first-person hide/viewmodel/restore",
                                 "cutscene lying + dazed poses", "death overlay then respawn at origin (0,1,0), health 100, model intact",
                                 "vehicle enter/exit hides and restores character", "live switcher Christian -> Danny -> Benji -> Christian"],
        },
    }
    with open(META_PATH, "w", encoding="utf-8") as fh:
        json.dump(meta, fh, indent=2)
    print("WROTE", META_PATH)
    if "--no-gamechecks" not in sys.argv:
        render_game_checks(final_meshes)
    print("GAME EXPORT COMPLETE:", GLB_PATH)
    return results_final


# ------------------------------------------------------------------ quick A-pose + bent-limb checks from the CONSOLIDATED game scene

def render_game_checks(final_meshes):
    """Rendered AFTER the game blend is saved, from the consolidated vertex-colored meshes."""
    check_col = bpy.data.collections.new("GameCheckTemp")
    scene.collection.children.link(check_col)
    global ACTIVE_COL
    ACTIVE_COL = check_col
    w = bpy.data.worlds.new("GameCheckWorld")
    w.use_nodes = True
    bgn = w.node_tree.nodes.get("Background")
    bgn.inputs["Color"].default_value = (0.32, 0.33, 0.35, 1.0)
    bgn.inputs["Strength"].default_value = 0.55
    scene.world = w
    gm = bpy.data.materials.new("GameCheckFloorMat")
    gm.use_nodes = True
    gb = gm.node_tree.nodes.get("Principled BSDF")
    gb.inputs["Base Color"].default_value = (0.24, 0.23, 0.22, 1.0)
    gb.inputs["Roughness"].default_value = 0.85
    make_mesh("GameCheckFloor", [(-6, -6, 0), (6, -6, 0), (6, 6, 0), (-6, 6, 0)],
              [(0, 1, 2, 3)], gm, smooth=False, recalc=False, char=False)
    # neutral backdrop wall so the silhouette reads
    bm = bpy.data.materials.new("GameCheckWallMat")
    bm.use_nodes = True
    bb = bm.node_tree.nodes.get("Principled BSDF")
    bb.inputs["Base Color"].default_value = (0.46, 0.47, 0.48, 1.0)
    bb.inputs["Roughness"].default_value = 0.9
    make_box("GameCheckWall", (0, 2.2, 1.8), (10, 0.1, 4.2), bm, char=False)
    for nm, loc, tgt, size, energy, color in (
            ("CheckKey", (-2.1, -2.7, 2.6), (0, -0.1, 1.15), 2.0, 190, (1.0, 0.95, 0.9)),
            ("CheckFill", (2.1, -2.3, 1.8), (0, 0, 1.10), 2.4, 62, (0.82, 0.88, 1.0)),
            ("CheckRim", (0.6, 1.2, 2.6), (0, 0, 1.3), 1.4, 125, (1.0, 0.92, 0.8))):
        ld = bpy.data.lights.new(nm, "AREA")
        ld.energy = energy
        ld.shape = "DISK"
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(nm, ld)
        check_col.objects.link(lo)
        lo.location = loc
        lo.rotation_euler = (Vector(tgt) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    cdata = bpy.data.cameras.new("GameCheckCamera")
    cobj = bpy.data.objects.new("GameCheckCamera", cdata)
    check_col.objects.link(cobj)
    scene.camera = cobj
    loc = Vector((-0.95, -3.72, 1.32))
    tgt = Vector((0.02, -0.06, 0.96))
    cobj.location = loc
    cobj.rotation_euler = (tgt - loc).to_track_quat("-Z", "Y").to_euler()
    cdata.lens = 60.0
    cdata.sensor_width = 36.0
    scene.render.resolution_x, scene.render.resolution_y = 460, 575
    scene.render.resolution_percentage = 100
    scene.cycles.samples = 8
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = 0.28
    clear_pose(RIG)
    for m in final_meshes:
        m.hide_render = m.name.endswith("_Pistol")
    scene.render.filepath = os.path.join(OUT_DIR, f"{NAME}_game_apose.png")
    t0 = time.time()
    bpy.ops.render.render(write_still=True)
    print(f"RENDERED {NAME}_game_apose.png in {time.time() - t0:.1f}s")
    # bent-limb test: raised/bent arms, lifted bent knee, twisted torso and turned head
    clear_pose(RIG)
    rotate_bone_world(RIG, "spine", (0, 0, 1), 8.0)
    rotate_bone_world(RIG, "chest", (1, 0, 0), -4.0)
    rotate_bone_world(RIG, "head", (0, 0, 1), -14.0)
    rotate_bone_world(RIG, "head", (0, 1, 0), 3.0)
    rotate_bone_world(RIG, "upperArmR", (1, 0, 0), -58.0)
    rotate_bone_world(RIG, "upperArmR", (0, 1, 0), -8.0)
    rotate_bone_world(RIG, "forearmR", (1, 0, 0), -72.0)
    rotate_bone_world(RIG, "handR", (1, 0, 0), -8.0)
    rotate_bone_world(RIG, "upperArmL", (0, 1, 0), 22.0)
    rotate_bone_world(RIG, "upperArmL", (1, 0, 0), -34.0)
    rotate_bone_world(RIG, "forearmL", (1, 0, 0), -68.0)
    rotate_bone_world(RIG, "thighL", (1, 0, 0), -48.0)
    rotate_bone_world(RIG, "shinL", (1, 0, 0), 78.0)
    rotate_bone_world(RIG, "footL", (1, 0, 0), 10.0)
    rotate_bone_world(RIG, "thighR", (1, 0, 0), 8.0)
    rotate_bone_world(RIG, "shinR", (1, 0, 0), 12.0)
    scene.render.filepath = os.path.join(OUT_DIR, f"{NAME}_game_pose.png")
    t1 = time.time()
    bpy.ops.render.render(write_still=True)
    print(f"RENDERED {NAME}_game_pose.png in {time.time() - t1:.1f}s")
    clear_pose(RIG)
    scene.camera = None
    for o in list(check_col.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    bpy.data.collections.remove(check_col)
    scene.world = bpy.data.worlds.get(f"{CAP}GameWorld") or scene.world


# ------------------------------------------------------------------ entry point

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if not args:
    args = ["--preview"]
do_preview = "--preview" in args
pv_portrait = "--preview-portrait" in args
pv_full = "--preview-full" in args
do_all = "--all" in args
do_portrait = "--portrait" in args or do_all or "--finals" in args
do_full = "--full" in args or do_all or "--finals" in args
do_save = "--save" in args or "--save-highres" in args or do_all or "--finals" in args
do_export = "--export-glb" in args or do_all

if "--check-rig" in args:
    print("RIG CHECK:", RIG.name, len(RIG.data.bones), [b.name for b in RIG.data.bones])
    print("DEFORM:", rig_deform_test(RIG))
if do_preview or pv_portrait or pv_full:
    if do_preview or pv_portrait:
        apply_hero_pose(RIG, full=False)
        print("PORTRAIT POSE:", bone_pose_report(RIG))
        render_view("portrait", preview=True)
    if do_preview or pv_full:
        apply_hero_pose(RIG, full=True)
        print("FULL POSE:", bone_pose_report(RIG))
        render_view("full", preview=True)
    clear_pose(RIG)
if do_portrait:
    apply_hero_pose(RIG, full=False)
    render_view("portrait", preview=False)
    clear_pose(RIG)
if do_full:
    apply_hero_pose(RIG, full=True)
    render_view("full", preview=False)
    clear_pose(RIG)
if do_save:
    save_highres_blend()
if do_export:
    export_character_glb()
print("DONE")
