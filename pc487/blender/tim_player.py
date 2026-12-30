"""Tim — stylized PC487 player character built from code (Blender 5.3).

Likeness cues read from the reference photos:
  * tall, slim/lanky build, fair warm-pink skin, light blue-grey eyes, straight medium nose
  * SHARP JAWLINE: angular gonial corners, sculpted hollow cheeks, flat forward jaw planes,
    a defined chin and a clean under-jaw shadow line (checked in front, 3/4 and profile views)
  * thick, wavy golden-brown / dirty-blonde hair, medium length: tousled crown, side-swept
    fringe, waves over the ears and curling nape locks (no hat)
  * thin dark rectangular full-rim glasses (clear lenses omitted for the opaque pipeline)
  * friendly gentle closed-lip smile; light-brown brows; clean shaven

Iconic casual outfit (Central Park / rooftop photos + hiking-group color cues):
  * light-blue short-sleeve chambray button-up: open pointed collar, white pearl buttons,
    chest pocket, rolled cuffs, burgundy ringer-tee insert at the neck
  * black everyday backpack with padded shoulder straps, front zip pocket, top handle
    and a small grey patch
  * light stone-grey casual shorts with side pockets, bare lean legs, heather-grey crew
    socks with olive stripes, dark olive/charcoal trail sneakers with tan midsoles
  * thin silver necklace cord

Authored directly in a relaxed A-pose (no pose rebinding step): Z up, facing -Y in Blender
(+Z forward in glTF/Babylon), left side = +X, right hand = handR. Runtime wraps the GLB at
1.06x so the in-game character is ~1.98 m to the hair top with soles on y=0.

Run headless:
  ~/.local/bin/blender -b --python pc487/blender/tim_player.py -- --preview
  ~/.local/bin/blender -b --python pc487/blender/tim_player.py -- --portrait --full
  ~/.local/bin/blender -b --python pc487/blender/tim_player.py -- --all
  ~/.local/bin/blender -b --python pc487/blender/tim_player.py -- --export-glb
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

NAME = "tim"
CAP = "Tim"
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
scene.name = "TimPlayerScene"
CHAR_COL = bpy.data.collections.new("TimCharacter")
PROP_COL = bpy.data.collections.new("TimProp")
STUDIO_COL = bpy.data.collections.new("Studio")
LIGHT_COL = bpy.data.collections.new("StudioLights")
scene.collection.children.link(CHAR_COL)
scene.collection.children.link(PROP_COL)
scene.collection.children.link(STUDIO_COL)
scene.collection.children.link(LIGHT_COL)
ACTIVE_COL = CHAR_COL

SKIN = srgb(224, 181, 155)
M = {
    # skin / face
    "skin": make_mat("TimSkin", SKIN, rough=0.52, subsurface=0.08,
                     subsurface_radius=(1.0, 0.36, 0.22), subsurface_scale=0.032,
                     noise=(105.0, 4.0, 0.030, 0.0016, srgb(211, 168, 142)),
                     game_color=SKIN),
    "skin_dark": make_mat("TimSkinInner", srgb(173, 118, 98), rough=0.58,
                          game_color=srgb(173, 118, 98)),
    "skin_lid": make_mat("TimEyelid", srgb(215, 168, 145), rough=0.55,
                         game_color=srgb(215, 168, 145)),
    "skin_warm": make_mat("TimSkinWarm", srgb(222, 176, 151), rough=0.56,
                          game_color=srgb(222, 176, 151)),
    "lip": make_mat("TimLips", srgb(181, 119, 110), rough=0.44, subsurface=0.04,
                    subsurface_radius=(1.0, 0.25, 0.18), subsurface_scale=0.02,
                    game_color=srgb(181, 119, 110)),
    "mouth": make_mat("TimMouthLine", srgb(92, 48, 43), rough=0.6,
                      game_color=srgb(92, 48, 43)),
    "eye_white": make_mat("TimEyeWhite", srgb(238, 233, 225), rough=0.16, coat=0.45,
                          game_color=srgb(238, 233, 225)),
    "iris_outer": make_mat("TimIrisOuter", srgb(54, 72, 88), rough=0.20, coat=0.5,
                           game_color=srgb(54, 72, 88)),
    "iris_mid": make_mat("TimIrisMid", srgb(108, 134, 152), rough=0.20, coat=0.5,
                         game_color=srgb(108, 134, 152)),
    "iris_inner": make_mat("TimIrisInner", srgb(154, 178, 190), rough=0.20, coat=0.5,
                           game_color=srgb(154, 178, 190)),
    "pupil": make_mat("TimPupil", srgb(6, 6, 7), rough=0.10,
                      game_color=srgb(6, 6, 7)),
    "glint": make_mat("TimEyeGlint", srgb(255, 255, 255), rough=0.05,
                      emission=srgb(255, 255, 255), emission_strength=1.2,
                      game_color=srgb(250, 250, 250)),
    # golden-brown wavy hair
    "hair": make_mat("TimHairGoldenBrown", srgb(136, 99, 60), rough=0.70, sheen=0.10,
                     noise=(165.0, 5.0, 0.42, 0.0022, srgb(160, 121, 74)),
                     game_color=srgb(136, 99, 60)),
    "hair_light": make_mat("TimHairGoldenHighlight", srgb(180, 140, 86), rough=0.68, sheen=0.12,
                           noise=(140.0, 4.0, 0.35, 0.0020, None),
                           game_color=srgb(180, 140, 86)),
    "hair_mid": make_mat("TimHairWarmMid", srgb(157, 118, 71), rough=0.70, sheen=0.10,
                         noise=(150.0, 4.0, 0.35, 0.0020, srgb(173, 134, 82)),
                         game_color=srgb(157, 118, 71)),
    "hair_shadow": make_mat("TimHairRootsShadow", srgb(91, 66, 42), rough=0.74, sheen=0.06,
                            noise=(180.0, 4.0, 0.32, 0.0018, srgb(110, 82, 52)),
                            game_color=srgb(91, 66, 42)),
    "hair_fade": make_mat("TimHairSideburn", srgb(120, 88, 55), rough=0.78,
                          noise=(220.0, 4.0, 0.28, 0.0015, srgb(104, 77, 48)),
                          game_color=srgb(120, 88, 55)),
    "brow": make_mat("TimBrowLightBrown", srgb(86, 62, 40), rough=0.74,
                     game_color=srgb(86, 62, 40)),
    # thin rectangular glasses
    "gl_dark": make_mat("TimGlassesGunmetal", srgb(35, 37, 43), metallic=0.35, rough=0.32,
                        coat=0.2, game_color=srgb(35, 37, 43)),
    "gl_silver": make_mat("TimGlassesSilver", srgb(160, 164, 170), metallic=0.75, rough=0.26,
                          game_color=srgb(160, 164, 170)),
    "gl_pad": make_mat("TimGlassesNosePads", srgb(221, 211, 196), rough=0.42,
                       game_color=srgb(221, 211, 196)),
    # light-blue chambray shirt + burgundy tee
    "shirt": make_mat("TimChambrayBlue", srgb(116, 153, 194), rough=0.88, sheen=0.12,
                      noise=(170.0, 5.0, 0.40, 0.0028, srgb(134, 169, 206)),
                      game_color=srgb(116, 153, 194)),
    "shirt_trim": make_mat("TimChambrayLightTrim", srgb(141, 174, 208), rough=0.88, sheen=0.12,
                           noise=(190.0, 4.0, 0.35, 0.0022, srgb(155, 186, 216)),
                           game_color=srgb(141, 174, 208)),
    "shirt_dark": make_mat("TimChambraySeam", srgb(85, 118, 156), rough=0.9,
                           game_color=srgb(85, 118, 156)),
    "tee": make_mat("TimBurgundyTee", srgb(128, 43, 63), rough=0.9, sheen=0.14,
                    noise=(140.0, 4.0, 0.30, 0.0020, srgb(146, 54, 74)),
                    game_color=srgb(128, 43, 63)),
    "tee_rib": make_mat("TimBurgundyTeeRib", srgb(110, 36, 54), rough=0.9,
                        game_color=srgb(110, 36, 54)),
    "button": make_mat("TimPearlButton", srgb(240, 236, 224), rough=0.34, coat=0.2,
                       game_color=srgb(240, 236, 224)),
    # black everyday backpack
    "pack": make_mat("TimBackpackBlack", srgb(36, 38, 43), rough=0.9, sheen=0.12,
                     noise=(150.0, 5.0, 0.40, 0.0028, srgb(51, 53, 59)),
                     game_color=srgb(36, 38, 43)),
    "pack_dark": make_mat("TimBackpackDarkPanel", srgb(27, 29, 33), rough=0.9, sheen=0.08,
                          noise=(180.0, 4.0, 0.35, 0.0024, srgb(40, 42, 47)),
                          game_color=srgb(27, 29, 33)),
    "pack_trim": make_mat("TimBackpackTrim", srgb(60, 63, 70), rough=0.82,
                          game_color=srgb(60, 63, 70)),
    "pack_patch": make_mat("TimBackpackGreyPatch", srgb(166, 168, 158), rough=0.82,
                           game_color=srgb(166, 168, 158)),
    "pack_metal": make_mat("TimBackpackMetal", srgb(150, 153, 148), metallic=0.72, rough=0.32,
                           game_color=srgb(150, 153, 148)),
    # stone-grey shorts
    "shorts": make_mat("TimStoneShorts", srgb(173, 170, 160), rough=0.91, sheen=0.08,
                       noise=(155.0, 5.0, 0.38, 0.0028, srgb(190, 186, 175)),
                       game_color=srgb(173, 170, 160)),
    "shorts_dark": make_mat("TimShortsPocket", srgb(144, 141, 132), rough=0.92, sheen=0.06,
                            noise=(170.0, 4.0, 0.32, 0.0024, srgb(160, 157, 148)),
                            game_color=srgb(144, 141, 132)),
    "shorts_seam": make_mat("TimShortsSeam", srgb(122, 120, 112), rough=0.9,
                            game_color=srgb(122, 120, 112)),
    # socks
    "sock": make_mat("TimHeatherSocks", srgb(201, 197, 187), rough=0.92,
                     noise=(240.0, 4.0, 0.3, 0.0015, srgb(188, 184, 174)),
                     game_color=srgb(201, 197, 187)),
    "sock_stripe": make_mat("TimSockOliveStripe", srgb(126, 132, 82), rough=0.9,
                            game_color=srgb(126, 132, 82)),
    # dark olive trail sneakers
    "shoe_suede": make_mat("TimTrailShoeOliveSuede", srgb(68, 74, 67), rough=0.86,
                           noise=(185.0, 5.0, 0.35, 0.0024, srgb(84, 90, 82)),
                           game_color=srgb(68, 74, 67)),
    "shoe_mesh": make_mat("TimTrailShoeMesh", srgb(86, 92, 86), rough=0.88,
                          noise=(215.0, 4.0, 0.25, 0.0018, srgb(100, 106, 98)),
                          game_color=srgb(86, 92, 86)),
    "shoe_midsole": make_mat("TimTrailShoeTanMidsole", srgb(212, 198, 172), rough=0.72,
                             noise=(95.0, 3.0, 0.20, 0.0016, srgb(196, 180, 154)),
                             game_color=srgb(212, 198, 172)),
    "shoe_outsole": make_mat("TimTrailShoeGumOutsole", srgb(74, 64, 53), rough=0.82,
                             game_color=srgb(74, 64, 53)),
    "shoe_lace": make_mat("TimTrailShoeLaces", srgb(156, 145, 122), rough=0.82,
                          game_color=srgb(156, 145, 122)),
    "shoe_accent": make_mat("TimTrailShoeOliveGreyAccent", srgb(132, 140, 110), rough=0.82,
                            game_color=srgb(132, 140, 110)),
    # chain + prop
    "silver": make_mat("TimChainSilver", srgb(194, 195, 192), metallic=0.82, rough=0.28,
                       game_color=srgb(194, 195, 192)),
    "gun_metal": make_mat("PistolGunmetal", srgb(62, 65, 71), metallic=0.65, rough=0.34,
                          game_color=srgb(62, 65, 71)),
    "gun_grip": make_mat("PistolGrip", srgb(38, 36, 36), rough=0.72,
                         game_color=srgb(38, 36, 36)),
    "gun_accent": make_mat("PistolBrass", srgb(164, 126, 74), metallic=0.45, rough=0.42,
                           game_color=srgb(164, 126, 74)),
    # studio
    "wall": make_mat("StudioWarmLimestone", srgb(238, 229, 215), rough=0.92,
                     noise=(5.0, 5.0, 0.22, 0.008, srgb(223, 211, 193))),
    "arch": make_mat("StudioSlateBlueArch", srgb(104, 134, 162), rough=0.86,
                     noise=(9.0, 4.0, 0.22, 0.005, srgb(89, 118, 146))),
    "arch_inner": make_mat("StudioArchCream", srgb(243, 235, 221), rough=0.88,
                           noise=(7.0, 4.0, 0.18, 0.005, srgb(232, 221, 202))),
    "arch_line": make_mat("StudioArchLineArt", srgb(54, 78, 102), rough=0.8),
    "arch_ochre": make_mat("StudioArchOchre", srgb(206, 160, 92), rough=0.8),
    "floor": make_mat("StudioWarmOakFloor", srgb(175, 144, 109), rough=0.62,
                      noise=(3.0, 4.0, 0.30, 0.012, srgb(139, 108, 78))),
    "floor_seam": make_mat("StudioFloorSeam", srgb(127, 99, 71), rough=0.82),
    "baseboard": make_mat("StudioBaseboard", srgb(234, 224, 209), rough=0.72),
    "rug": make_mat("StudioWovenRug", srgb(216, 203, 180), rough=0.94,
                    noise=(60.0, 4.0, 0.35, 0.004, srgb(197, 179, 150))),
    "rug_trim": make_mat("StudioRugTrim", srgb(174, 127, 88), rough=0.92),
    "pot": make_mat("StudioPlanter", srgb(212, 191, 163), rough=0.58,
                    noise=(16.0, 3.0, 0.2, 0.002, srgb(189, 163, 133))),
    "pot_dark": make_mat("StudioPlanterBand", srgb(139, 107, 79), rough=0.65),
    "soil": make_mat("StudioSoil", srgb(57, 44, 34), rough=0.95),
    "leaf": make_mat("StudioLeafGreen", srgb(58, 102, 62), rough=0.55,
                     noise=(12.0, 3.0, 0.25, 0.004, srgb(86, 128, 76)), sheen=0.18),
    "leaf2": make_mat("StudioLeafDeep", srgb(42, 80, 52), rough=0.6,
                      noise=(12.0, 3.0, 0.25, 0.004, srgb(64, 106, 66))),
    "stem": make_mat("StudioPlantStem", srgb(66, 88, 48), rough=0.72),
    "stool": make_mat("StudioStoolOak", srgb(172, 128, 84), rough=0.62,
                      noise=(18.0, 4.0, 0.25, 0.005, srgb(144, 103, 66))),
    "book_red": make_mat("StudioBookNavy", srgb(68, 92, 128), rough=0.76),
    "book_cream": make_mat("StudioBookCream", srgb(234, 223, 200), rough=0.8),
    "book_teal": make_mat("StudioBookMustard", srgb(206, 160, 82), rough=0.76),
    "frog_ceramic": make_mat("StudioCeramicGlobe", srgb(104, 134, 162), rough=0.32, coat=0.35),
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


add_cloth_bump(M["shirt"], scale=24.0, strength=0.30, distance=0.011)
add_cloth_bump(M["shirt_trim"], scale=28.0, strength=0.26, distance=0.009)
add_cloth_bump(M["shorts"], scale=22.0, strength=0.28, distance=0.011)
add_cloth_bump(M["pack"], scale=34.0, strength=0.32, distance=0.010)
add_cloth_bump(M["pack_dark"], scale=42.0, strength=0.28, distance=0.008)
add_cloth_bump(M["shoe_suede"], scale=65.0, strength=0.25, distance=0.004)
add_cloth_bump(M["shoe_mesh"], scale=85.0, strength=0.22, distance=0.003)


# ------------------------------------------------------------------ proportions + rig landmarks

# Nominal (pre-runtime-scale) landmarks. Runtime scales the whole GLB by 1.06x.
HIP_L = Vector((0.088, 0.004, 0.915))
KNEE_L = Vector((0.091, -0.016, 0.525))
ANKLE_L = Vector((0.090, 0.004, 0.115))
TOE_L = Vector((0.090, -0.168, 0.035))
HIP_R = Vector((-HIP_L.x, HIP_L.y, HIP_L.z))
KNEE_R = Vector((-KNEE_L.x, KNEE_L.y, KNEE_L.z))
ANKLE_R = Vector((-ANKLE_L.x, ANKLE_L.y, ANKLE_L.z))
TOE_R = Vector((-TOE_L.x, TOE_L.y, TOE_L.z))

# A-pose arm chain (left side +X; right is mirrored)
SH_L = Vector((0.193, 0.004, 1.432))
EL_L = Vector((0.342, 0.002, 1.220))
WR_L = Vector((0.465, -0.018, 1.015))
HAND_END_L = Vector((0.508, -0.034, 0.900))
SH_R = Vector((-SH_L.x, SH_L.y, SH_L.z))
EL_R = Vector((-EL_L.x, EL_L.y, EL_L.z))
WR_R = Vector((-WR_L.x, WR_L.y, WR_L.z))
HAND_END_R = Vector((-HAND_END_L.x, HAND_END_L.y, HAND_END_L.z))
SH = {"L": SH_L, "R": SH_R}
EL = {"L": EL_L, "R": EL_R}
WR = {"L": WR_L, "R": WR_R}
HAND_END = {"L": HAND_END_L, "R": HAND_END_R}

HEAD_CZ = 1.665
ZOFF = -0.017
HEAD_TOP = 1.862          # tousled hair crest (nominal; ~1.97 m at runtime 1.06x)
HAIR_TOP = 1.862


# ==== TIM BUILD SECTIONS ====
# ------------------------------------------------------------------ sharp-jaw analytic head + face

_HEAD_CZ = HEAD_CZ
_HEAD_RX, _HEAD_RY, _HEAD_RZ = 0.0820, 0.0925, 0.116
_HEAD_CY = 0.011


def _hs_clamp(v, a=0.0, b=1.0):
    return max(a, min(b, v))


def _hs_smooth(t):
    t = _hs_clamp(t)
    return t * t * (3 - 2 * t)


def _hs_g(v, c, s):
    return math.exp(-((v - c) / s) ** 2)


def head_surface_point(theta, phi):
    """Analytic head with Tim's sharp angular jaw: cheekbones, hollow cheek planes,
    gonial jaw corners, flat forward lower-jaw planes and a defined, slightly cleft chin.

    Field centres use the reference face frame zr = world_z - ZOFF.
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
    Jdir = sm((ct + 0.22) / 0.85)
    front = sm((ct - 0.05) / 0.85)
    # long, tapered lower face with a flat forward jaw plane
    jaw = G(zr, 1.600, 0.042)
    if cp > 0:
        x += pole * side * (abs(x0) / (_HEAD_RX * max(cp, 0.08))) * 0.0245 * jaw * Jdir
    y -= pole * 0.0205 * jaw * Jdir * (0.50 + 0.50 * _hs_clamp(ct))
    # sharp gonial jaw corners (the defining silhouette of his lower face)
    corner = G(zr, 1.596, 0.018) * G(ax, 0.0605, 0.0180) * Jdir
    x += pole * side * 0.0105 * corner
    y += pole * 0.0015 * G(zr, 1.598, 0.020) * G(ax, 0.062, 0.018) * Jdir * (1.0 - 0.5 * front)
    # high, sculpted cheekbones above slightly hollow cheek planes
    y -= pole * 0.0075 * G(zr, 1.640, 0.038) * G(ax, 0.033, 0.034) * Jdir
    x += pole * side * 0.0095 * G(zr, 1.658, 0.024) * G(ax, 0.052, 0.024) * Jdir
    y -= pole * 0.0042 * G(zr, 1.652, 0.026) * G(ax, 0.044, 0.024) * Jdir
    hollow = G(zr, 1.628, 0.024) * G(ax, 0.0500, 0.0175) * Jdir
    x -= pole * side * 0.0020 * hollow
    y += pole * 0.0014 * hollow
    # slight smiling cheek pad kept behind the cheekbone plane
    y -= pole * 0.0032 * G(zr, 1.618, 0.022) * G(ax, 0.034, 0.022) * Jdir
    # strong projected, slightly squared chin with a subtle cleft
    chinmask = G(x, 0.0, 0.046) * Jdir
    z -= pole * 0.0086 * chinmask * G(zr, 1.580, 0.026)
    z -= pole * 0.0052 * G(x, 0.0, 0.042) * sm((ct + 0.15) / 0.85) * G(zr, 1.573, 0.018)
    y -= pole * 0.0082 * G(x, 0.0, 0.036) * G(zr, 1.558, 0.018) * Jdir
    y -= pole * 0.0046 * G(ax, 0.0, 0.030) * G(zr, 1.566, 0.016) * front
    y += pole * 0.0018 * G(x0, 0.0, 0.0055) * G(zr, 1.565, 0.009) * front
    # under-jaw cut: pull the region just behind the jaw corner inward for a crisp line
    under = G(zr, 1.576, 0.014) * (1.0 - Jdir) * sm((ct + 0.55) / 0.6)
    x -= pole * side * 0.0020 * under * sm(ax / 0.040)
    # muzzle, brow ridge, forehead, temple planes and soft eye sockets
    y -= pole * 0.0062 * G(zr, 1.600, 0.022) * G(ax, 0.020, 0.030) * Jdir
    y -= pole * 0.0045 * G(zr, 1.692, 0.010) * G(ax, 0.028, 0.030) * Jdir
    y -= pole * 0.0040 * G(zr, 1.728, 0.028) * G(ax, 0.0, 0.066) * front
    x -= pole * side * 0.0035 * G(zr, 1.702, 0.024) * G(ax, 0.058, 0.022)
    y += pole * 0.0048 * G(zr, 1.672, 0.014) * G(ax, 0.032, 0.017) * Jdir
    # philtrum, lower-lip sulcus and chin pad
    y += pole * 0.0006 * G(ax, 0.0, 0.0048) * G(zr, 1.608, 0.006) * front
    y += pole * 0.0014 * G(ax, 0.0, 0.022) * G(zr, 1.580, 0.009) * front
    y -= pole * 0.0085 * G(ax, 0.0, 0.025) * G(zr, 1.566, 0.016) * front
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
    verts.append((0.0, 0.028, _HEAD_CZ - _HEAD_RZ + 0.006))
    top = len(verts)
    verts.append((0.0, 0.018, _HEAD_CZ + _HEAD_RZ - 0.004))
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


def lip_y(x, z, proj, default=-0.088):
    return front_y(x, z, default) - proj


# separate sculpted straight nose (bridge, rounded tip, alae) for clean light/shadow planes
NOSE_SECTIONS = [
    (1.701, 0.0060, 0.019, -0.066),
    (1.691, 0.0064, 0.025, -0.069),
    (1.681, 0.0068, 0.029, -0.071),
    (1.671, 0.0072, 0.033, -0.072),
    (1.661, 0.0078, 0.037, -0.073),
    (1.652, 0.0088, 0.042, -0.073),
    (1.644, 0.0102, 0.047, -0.074),
    (1.637, 0.0126, 0.053, -0.075),
    (1.631, 0.0156, 0.057, -0.076),
    (1.625, 0.0186, 0.059, -0.076),
    (1.619, 0.0206, 0.055, -0.076),
    (1.613, 0.0212, 0.048, -0.076),
    (1.607, 0.0192, 0.038, -0.078),
    (1.602, 0.0150, 0.027, -0.080),
    (1.598, 0.0086, 0.016, -0.083),
]
make_loft_z("NoseBridge", NOSE_SECTIONS, M["skin"], segments=36)
for side in (-1, 1):
    make_ellipsoid(f"Nostril{side}", (side * 0.0110, -0.1092, 1.6072), (0.0029, 0.0016, 0.0014),
                   M["skin_dark"], segments=14, rings=8, rot=(0.55, 0.0, side * -0.38))

# lean neck
make_sweep("Neck", [(0.0, 0.016, 1.375), (0.0, 0.013, 1.465), (0.0, 0.010, 1.560)],
           [0.059, 0.055, 0.052], M["skin"], sides=24, samples_per_seg=4)

# ears (top halves tucked under the wavy hair)
for side in (-1, 1):
    make_ellipsoid(f"Ear{side}", (side * 0.0808, 0.012, 1.642), (0.0115, 0.019, 0.0295),
                   M["skin"], segments=18, rings=11, rot=(0.06, 0.0, side * -0.12))
    make_ellipsoid(f"EarInner{side}", (side * 0.0858, 0.004, 1.640), (0.0055, 0.011, 0.018),
                   M["skin_dark"], segments=12, rings=8, rot=(0.06, 0.0, side * -0.12))
    make_ellipsoid(f"EarTragus{side}", (side * 0.0830, -0.008, 1.639), (0.0046, 0.0056, 0.0070),
                   M["skin"], segments=10, rings=6)

# cool blue-grey open almond eyes
EYE_Z = 1.6706 + ZOFF
EYE_X = 0.0336
for side in (-1, 1):
    ex = side * EYE_X
    ey = front_y(ex, EYE_Z, -0.071) + 0.0068
    make_ellipsoid(f"EyeWhite{side}", (ex, ey, EYE_Z), (0.0138, 0.0112, 0.0118),
                   M["eye_white"], segments=24, rings=14)
    ix = ex - side * 0.0002
    iz = EYE_Z + 0.0005
    make_ellipsoid(f"IrisOuter{side}", (ix, ey - 0.0102, iz), (0.0062, 0.0015, 0.0062),
                   M["iris_outer"], segments=24, rings=8)
    make_ellipsoid(f"IrisMid{side}", (ix, ey - 0.0108, iz), (0.0052, 0.0013, 0.0052),
                   M["iris_mid"], segments=20, rings=7)
    make_ellipsoid(f"IrisInner{side}", (ix, ey - 0.0113, iz), (0.0038, 0.0011, 0.0038),
                   M["iris_inner"], segments=18, rings=6)
    make_ellipsoid(f"Pupil{side}", (ix, ey - 0.0118, iz), (0.0026, 0.0010, 0.0026),
                   M["pupil"], segments=14, rings=6)
    make_ellipsoid(f"Glint{side}", (ix - 0.0019, ey - 0.0124, iz + 0.0021), (0.0010, 0.0006, 0.0010),
                   M["glint"], segments=8, rings=4)
    pts_up = [(side * 0.0184, ey - 0.0095, EYE_Z + 0.0038),
              (side * 0.0254, ey - 0.0124, EYE_Z + 0.0074),
              (side * 0.0338, ey - 0.0134, EYE_Z + 0.0085),
              (side * 0.0438, ey - 0.0124, EYE_Z + 0.0078),
              (side * 0.0520, ey - 0.0094, EYE_Z + 0.0046)]
    make_sweep(f"UpperLid{side}", pts_up, [0.0012, 0.0023, 0.0027, 0.0024, 0.0010],
               M["skin_lid"], sides=8, samples_per_seg=4)
    pts_lash = [(side * 0.0191, ey - 0.0117, EYE_Z + 0.0044),
                (side * 0.0260, ey - 0.0147, EYE_Z + 0.0069),
                (side * 0.0338, ey - 0.0157, EYE_Z + 0.0076),
                (side * 0.0439, ey - 0.0146, EYE_Z + 0.0069),
                (side * 0.0514, ey - 0.0116, EYE_Z + 0.0046)]
    make_sweep(f"LashLine{side}", pts_lash, [0.0005, 0.0008, 0.00095, 0.0008, 0.0005],
               M["brow"], sides=6, samples_per_seg=4)
    pts_low = [(side * 0.0190, ey - 0.0092, EYE_Z - 0.0035),
               (side * 0.0268, ey - 0.0118, EYE_Z - 0.0060),
               (side * 0.0342, ey - 0.0125, EYE_Z - 0.0064),
               (side * 0.0440, ey - 0.0114, EYE_Z - 0.0051),
               (side * 0.0515, ey - 0.0087, EYE_Z - 0.0014)]
    make_sweep(f"LowerLid{side}", pts_low, [0.00075, 0.00135, 0.0016, 0.0014, 0.0007],
               M["skin_lid"], sides=8, samples_per_seg=4)
    # light-brown brows: fairly straight, medium-thick, clean and slightly confident
    bx = [0.0118, 0.0248, 0.0394, 0.0540, 0.0632]
    bz = [EYE_Z + 0.0282, EYE_Z + 0.0312, EYE_Z + 0.0320, EYE_Z + 0.0310, EYE_Z + 0.0274]
    pts_brow = [(side * x, front_y(side * x, z, -0.082) - 0.0028, z) for x, z in zip(bx, bz)]
    make_sweep(f"Brow{side}", pts_brow, [0.0030, 0.0046, 0.0044, 0.0035, 0.0011],
               M["brow"], sides=10, samples_per_seg=5)


# ------------------------------------------------------------------ gentle closed-lip smile

SMILE_HALF = 0.0344


def smile_z(x):
    return (1.5994 + ZOFF) + 0.0070 * (abs(x) / SMILE_HALF) ** 1.75


def smile_proj(x, base, center, edge=0.0020):
    return lip_y(x, smile_z(x), edge + (base - edge) * max(0.0, 1.0 - (x / SMILE_HALF) ** 2))


xs_u = [-SMILE_HALF, -0.0258, -0.0129, 0.0, 0.0129, 0.0258, SMILE_HALF]
zu = [smile_z(x) + 0.0022 * (1.0 - (x / SMILE_HALF) ** 2) + (0.0002 if x == 0.0 else 0.0) for x in xs_u]
yu = [smile_proj(x, 0.0084, 0.0020) for x in xs_u]
make_sweep("UpperLip", [(x, y, z) for x, y, z in zip(xs_u, yu, zu)],
           [0.0010, 0.0018, 0.0025, 0.0027, 0.0025, 0.0018, 0.0010],
           M["lip"], sides=10, samples_per_seg=5)
xs_l = [-SMILE_HALF - 0.0010, -0.0258, -0.0129, 0.0, 0.0129, 0.0258, SMILE_HALF + 0.0010]
zl = [smile_z(x) - 0.0044 * (1.0 - min(1.0, abs(x) / SMILE_HALF) ** 2) for x in xs_l]
yl = [smile_proj(min(abs(x), SMILE_HALF) * (1 if x >= 0 else -1), 0.0098, 0.0024) for x in xs_l]
make_sweep("LowerLip", [(x, y, z) for x, y, z in zip(xs_l, yl, zl)],
           [0.0010, 0.0030, 0.0041, 0.0046, 0.0041, 0.0030, 0.0010],
           M["lip"], sides=10, samples_per_seg=5)
xs_m = [-SMILE_HALF - 0.0018, -0.0258, -0.0129, 0.0, 0.0129, 0.0258, SMILE_HALF + 0.0018]
zm = [smile_z(x) + 0.0002 for x in xs_m]
ym = [smile_proj(min(abs(x), SMILE_HALF) * (1 if x >= 0 else -1), 0.0108, 0.0034) + 0.0006 for x in xs_m]
make_sweep("MouthLine", [(x, y, z) for x, y, z in zip(xs_m, ym, zm)],
           [0.00055, 0.00082, 0.00095, 0.00090, 0.00095, 0.00082, 0.00055],
           M["mouth"], sides=6, samples_per_seg=5)
for side in (-1, 1):
    make_tube(f"SmileCorner{side}",
              (side * 0.0352, smile_proj(0.0352, 0.0054, 0.0012), smile_z(0.0340) + 0.0004),
              (side * 0.0378, front_y(side * 0.0378, 1.6090 + ZOFF, -0.080) - 0.0008, 1.6096 + ZOFF),
              0.00072, 0.00028, M["mouth"], segments=5)


# ------------------------------------------------------------------ thin dark rectangular glasses

GL_CX, GL_CZ, GL_HW, GL_HH, GL_PWR = 0.0368, EYE_Z - 0.0008, 0.0268, 0.0192, 4.0


def gl_y(x, z):
    return -0.1165 + 0.021 * (abs(x) / 0.065) ** 2 + 0.0005 * (abs(z - (EYE_Z - 0.001)) / 0.022)


def glasses_outline_at(side, deg):
    a = math.radians(deg)
    ca, sa = math.cos(a), math.sin(a)
    px = math.copysign(abs(ca) ** (2 / GL_PWR), ca)
    pz = math.copysign(abs(sa) ** (2 / GL_PWR), sa)
    taper = 0.95 + 0.05 * (pz * 0.5 + 0.5)
    x = side * GL_CX + side * px * GL_HW * taper
    z = GL_CZ + pz * GL_HH + 0.0008 * (pz * 0.5 + 0.5) * (1.0 - px * px * 0.3)
    return x, z


for side in (-1, 1):
    pts_rim = []
    for d in range(0, 360, 10):
        x, z = glasses_outline_at(side, d)
        pts_rim.append((x, gl_y(x, z) - 0.0002, z))
    make_closed_ring(f"GlassesRim{side}", [Vector(p) for p in pts_rim], 0.00195, M["gl_dark"],
                     sides=7, char=True)
    ox, oz = glasses_outline_at(side, -18)
    make_ellipsoid(f"GlassesRivet{side}", (ox + side * 0.0004, gl_y(ox, oz) - 0.0021, oz + 0.0008),
                   (0.0017, 0.0012, 0.0017), M["gl_silver"], segments=10, rings=6)
    # thin temple arm to the ear + dark tip
    p_hinge = Vector((ox - side * 0.0006, gl_y(ox, oz) + 0.0018, oz + 0.0006))
    p_mid = Vector((side * 0.0838, -0.024, oz - 0.0002))
    p_ear = Vector((side * 0.0866, 0.008, oz - 0.0042))
    p_tip = Vector((side * 0.0862, 0.026, oz - 0.0102))
    make_sweep(f"GlassesTemple{side}", [p_hinge, p_mid, p_ear], [0.00165, 0.00155, 0.0015],
               M["gl_dark"], sides=7, samples_per_seg=4)
    make_sweep(f"GlassesTempleTip{side}", [p_ear, (p_ear + p_tip) * 0.5, p_tip],
               [0.0020, 0.0019, 0.0013], M["gl_dark"], sides=8, samples_per_seg=4)
    make_ellipsoid(f"GlassesNosePad{side}", (side * 0.0104, -0.1075, EYE_Z + 0.0002),
                   (0.0022, 0.0020, 0.0052), M["gl_pad"], segments=12, rings=7,
                   rot=(0.0, side * 0.16, 0.0))
    make_tube(f"GlassesPadArm{side}", (side * 0.0118, -0.1140, EYE_Z + 0.0092),
              (side * 0.0108, -0.1085, EYE_Z + 0.0030), 0.00075, 0.00075, M["gl_dark"], segments=5)

bridge_pts = [(-0.0100, gl_y(0.0100, EYE_Z + 0.0122) - 0.0001, EYE_Z + 0.0120),
              (-0.0048, gl_y(0.0048, EYE_Z + 0.0135) - 0.0001, EYE_Z + 0.0136),
              (0.0, gl_y(0.0, EYE_Z + 0.0140) - 0.0001, EYE_Z + 0.0142),
              (0.0048, gl_y(0.0048, EYE_Z + 0.0135) - 0.0001, EYE_Z + 0.0136),
              (0.0100, gl_y(0.0100, EYE_Z + 0.0122) - 0.0001, EYE_Z + 0.0120)]
make_sweep("GlassesBridge", bridge_pts, [0.00165, 0.00185, 0.00195, 0.00185, 0.00165],
           M["gl_dark"], sides=8, samples_per_seg=5)


# thick wavy golden-brown hair (wavy shell + overlapping shingled locks + side-swept bangs)

HC = Vector((0.0, 0.030, 1.732))


def _hair_zmin(theta):
    t = math.pi - abs(math.pi - theta)
    base = 1.724 - 0.068 * _hs_smooth(t / 0.85) - 0.064 * _hs_smooth((t - 0.85) / 1.25)
    return base + 0.007 * math.sin(5.0 * theta + 0.65) + 0.004 * math.sin(9.0 * theta + 1.30)


def _hair_wave(theta, phi):
    sp = math.sin(phi)
    return (0.078 * math.sin(5.0 * theta + 2.35 * phi + 0.40) * (sp ** 0.92)
            + 0.044 * math.sin(9.0 * theta - 2.75 * phi + 1.10) * sp
            + 0.024 * math.sin(13.0 * theta + 3.60 * phi + 2.00) * (sp ** 0.82))


def _hair_mass_point(theta, phi):
    sp, cp = math.sin(phi), math.cos(phi)
    wave = 1.0 + _hair_wave(theta, phi)
    return (0.0920 * sp * math.sin(theta) * wave,
            0.030 + 0.0990 * sp * math.cos(theta) * wave,
            1.732 + 0.0940 * cp * wave)


def hair_point(theta, phi, radial=1.06):
    p = Vector(_hair_mass_point(theta, phi))
    return HC + (p - HC) * radial


def front_dist(theta):
    return math.pi - abs(math.pi - ((theta + math.pi) % (2 * math.pi) - math.pi))


def build_hair_mass(name, mats, nth=88, nph=44):
    verts, faces, fmat = [], [], []
    idx = {}
    for ip in range(0, nph + 1):
        phi = math.pi * ip / nph
        for it in range(nth):
            theta = 2 * math.pi * it / nth
            p = _hair_mass_point(theta, phi)
            if ip > 0 and p[2] < _hair_zmin(theta) - 0.003:
                continue
            idx[(ip, it)] = len(verts)
            verts.append(p)
    for ip in range(0, nph):
        for it in range(nth):
            itn = (it + 1) % nth
            q = [(ip, it), (ip, itn), (ip + 1, itn), (ip + 1, it)]
            if all(k in idx for k in q):
                th = 2 * math.pi * (it + 0.5) / nth
                ph = math.pi * (ip + 0.5) / nph
                w = _hair_wave(th, ph)
                mi = 1 if w > 0.045 else (0 if w > -0.015 else (2 if w > -0.05 else 3))
                faces.append(tuple(idx[k] for k in q))
                fmat.append(mi)
    return make_mesh(name, verts, faces, mats, face_mat=fmat, smooth=True)


build_hair_mass("HairMass", [M["hair_mid"], M["hair_light"], M["hair"], M["hair_shadow"]])
make_ellipsoid("HairCap", (0.0, 0.026, 1.724), (0.0790, 0.0880, 0.0780),
               M["hair_shadow"], segments=28, rings=16)
make_ellipsoid("HairBackFill", (0.0, 0.060, 1.668), (0.0710, 0.0490, 0.0620),
               M["hair_shadow"], segments=24, rings=14)
for side in (-1, 1):
    make_ellipsoid(f"HairSideFill{side}", (side * 0.0735, 0.016, 1.678), (0.0240, 0.0420, 0.0520),
                   M["hair_shadow"], segments=22, rings=13)
    make_ellipsoid(f"Sideburn{side}", (side * 0.0808, -0.0175, 1.661), (0.0052, 0.0105, 0.0215),
                   M["hair_fade"], segments=14, rings=9, rot=(0.0, 0.0, side * 0.14))


def add_hair_chunk(name, p0, p1, width, thick, mat, normal_lift=0.0, len_scale=1.12, seg=16, rings=10):
    p0, p1 = Vector(p0), Vector(p1)
    mid = (p0 + p1) * 0.5
    n = (mid - HC).normalized()
    mid = mid + n * normal_lift
    f = (p1 - p0).normalized()
    u = n.cross(f).normalized()
    v = f.cross(u).normalized()
    half_len = max(0.022, (p1 - p0).length * 0.5 * len_scale)
    return make_oriented_ellipsoid(name, mid, (half_len, width, thick), mat, (f, u, v),
                                   segments=seg, rings=rings)


# Row 1: chunky top locks swirling from the off-centre part across the crown toward +X
TOP_MATS = (M["hair_light"], M["hair_mid"], M["hair_light"], M["hair"], M["hair_mid"])
for k in range(9):
    r = random.Random(5100 + k)
    th = 2 * math.pi * (k + 0.35) / 9 + r.uniform(-0.04, 0.04)
    ph = 0.40 + 0.07 * math.sin(2 * th + 0.5)
    dth = -0.66 + 0.18 * math.sin(3 * th + 0.4) + r.uniform(-0.05, 0.05)
    dph = 0.52 + 0.08 * math.cos(2 * th) + r.uniform(-0.03, 0.03)
    p0 = hair_point(th - dth * 0.55, ph - dph * 0.5, 1.070)
    p1 = hair_point(th + dth * 0.55, ph + dph * 0.5, 1.086)
    add_hair_chunk(f"HairTopChunk{k}", p0, p1, r.uniform(0.020, 0.024), r.uniform(0.016, 0.019),
                   TOP_MATS[k % len(TOP_MATS)], normal_lift=0.002, len_scale=1.28)

# Row 2: upper-mid locks, wider and layered under the top row
for k in range(11):
    r = random.Random(5200 + k)
    th = 2 * math.pi * (k + 0.15) / 11 + r.uniform(-0.03, 0.03)
    ph = 0.82 + 0.06 * math.sin(2 * th + 1.1)
    dth = -0.26 + 0.26 * math.sin(2 * th + 0.7) + r.uniform(-0.04, 0.04)
    dph = 0.64 + r.uniform(-0.03, 0.03)
    p0 = hair_point(th - dth * 0.52, ph - dph * 0.5, 1.076)
    p1 = hair_point(th + dth * 0.52, ph + dph * 0.5, 1.088)
    mat = (M["hair_mid"], M["hair"], M["hair_light"], M["hair_mid"], M["hair_light"], M["hair"])[k % 6]
    add_hair_chunk(f"HairUpperChunk{k}", p0, p1, r.uniform(0.021, 0.024), r.uniform(0.017, 0.020),
                   mat, normal_lift=0.001, len_scale=1.26)

# Row 3: mid locks over temples / ears / sides, with gentle alternating waves
for k in range(12):
    r = random.Random(5300 + k)
    th = 2 * math.pi * (k + 0.45) / 12 + r.uniform(-0.03, 0.03)
    ph = 1.22 + 0.05 * math.sin(3 * th) + r.uniform(-0.03, 0.03)
    dth = 0.24 * math.sin(3 * th + 0.5) + r.uniform(-0.04, 0.04)
    dph = 0.74 + r.uniform(-0.03, 0.03)
    # do not let front centre locks dip onto the face below the forehead
    fd = front_dist(th)
    if fd < 0.85:
        ph = max(ph, 1.00)
        dph = min(dph, 0.52)
    p0 = hair_point(th - dth * 0.5, ph - dph * 0.5, 1.064)
    p1 = hair_point(th + dth * 0.5, ph + dph * 0.5, 1.076)
    mat = (M["hair"], M["hair_mid"], M["hair_light"], M["hair_mid"], M["hair"], M["hair_light"])[k % 6]
    add_hair_chunk(f"HairMidChunk{k}", p0, p1, r.uniform(0.021, 0.025), r.uniform(0.017, 0.021),
                   mat, normal_lift=0.001, len_scale=1.24)

# Row 4: lower locks around sides and back only, ending near the jaw/nape length
for k in range(10):
    r = random.Random(5400 + k)
    th = 2 * math.pi * (k + 0.20) / 10 + r.uniform(-0.03, 0.03)
    fd = front_dist(th)
    if fd < 1.10:
        continue
    ph = 1.56 + 0.06 * math.sin(2 * th) + r.uniform(-0.03, 0.03)
    dth = 0.20 * math.sin(3 * th + 1.0) + r.uniform(-0.05, 0.05)
    dph = 0.76 + r.uniform(-0.03, 0.03)
    p0 = hair_point(th - dth * 0.5, ph - dph * 0.5, 1.054)
    p1 = hair_point(th + dth * 0.5, ph + dph * 0.5, 1.066)
    mat = (M["hair_mid"], M["hair"], M["hair_light"], M["hair"])[k % 4]
    add_hair_chunk(f"HairLowerChunk{k}", p0, p1, r.uniform(0.021, 0.025), r.uniform(0.017, 0.021),
                   mat, normal_lift=0.001, len_scale=1.22)
# Row 5: extra lower back locks for the nape
for k in range(5):
    r = random.Random(5500 + k)
    th = (-0.70 + 1.40 * k / 4.0) if k > 0 else math.pi
    if k == 0:
        th = math.pi
    # distribute across the back half (theta around 0)
    th = -0.75 + 1.50 * k / 4.0
    ph = 1.90 + 0.05 * math.sin(2 * th) + r.uniform(-0.03, 0.03)
    dth = 0.18 * math.sin(2 * th + 0.8) + r.uniform(-0.04, 0.04)
    dph = 0.74 + r.uniform(-0.03, 0.03)
    p0 = hair_point(th - dth * 0.5, ph - dph * 0.5, 1.050)
    p1 = hair_point(th + dth * 0.5, ph + dph * 0.5, 1.060)
    mat = (M["hair"], M["hair_mid"], M["hair_light"], M["hair_mid"], M["hair"])[k]
    add_hair_chunk(f"HairBackChunk{k}", p0, p1, r.uniform(0.021, 0.025), r.uniform(0.017, 0.021),
                   mat, normal_lift=0.001, len_scale=1.20)

# Side-swept wavy bangs: flat-lobed chunks flowing from the part across the forehead to his left
for k in range(5):
    r = random.Random(4300 + k)
    t = k / 4.0
    p0 = Vector((-0.060 + 0.010 * t, -0.070 - 0.003 * t, 1.777 - 0.006 * t))
    ex = 0.050 + 0.018 * t + r.uniform(-0.002, 0.002)
    ez = 1.7065 - 0.0032 * t + r.uniform(-0.0008, 0.0008)
    p1 = Vector((ex, front_y(ex, ez + 0.004, -0.078) - 0.0145, ez))
    mat = (M["hair_light"], M["hair_mid"], M["hair_light"], M["hair"], M["hair_mid"])[k]
    add_hair_chunk(f"HairFringe{k}", p0, p1, 0.0215 + 0.0025 * (k % 2), 0.0135 + 0.0015 * (k % 2),
                   mat, normal_lift=0.0, len_scale=1.20, seg=18, rings=11)
# two shorter temple-framing bangs on his right side
p0 = Vector((-0.058, -0.066, 1.768))
p1 = Vector((-0.096, -0.046, 1.702))
add_hair_chunk("HairTempleBang0", p0, p1, 0.0195, 0.0140, M["hair_mid"],
               normal_lift=0.0, len_scale=1.16, seg=18, rings=11)

# wavy side curls flipping out around the ears / upper neck (soft tube accents, not full coverage)
for side in (-1, 1):
    for j in range(2):
        r = random.Random(4450 + j + (0 if side > 0 else 30))
        y0 = 0.004 + j * 0.034
        z_end = 1.615 + 0.006 * j + r.uniform(-0.003, 0.003)
        pts = [(side * 0.090, y0, 1.702 - 0.006 * j),
               (side * 0.099, y0 + 0.006, 1.668 - 0.004 * j),
               (side * 0.097, y0 + 0.020, 1.634 - 0.002 * j),
               (side * (0.106 + 0.003 * j), y0 + 0.030, z_end)]
        make_sweep(f"HairSideCurl{side}{j}", pts, [0.0095, 0.0115, 0.0100, 0.0042],
                   M["hair_mid"] if j else M["hair_light"], sides=9, samples_per_seg=6)

# nape curls + soft flyaway wisps and side flicks
for i, xx in enumerate((-0.050, -0.018, 0.016, 0.048)):
    r = random.Random(4600 + i)
    s = 1 if xx >= 0 else -1
    pts = [(xx, 0.100, 1.636), (xx + s * 0.008, 0.118, 1.613),
           (xx + s * 0.014, 0.119 + r.uniform(-0.002, 0.004), 1.601 + r.uniform(-0.003, 0.003))]
    make_sweep(f"HairNapeCurl{i}", pts, [0.0100, 0.0118, 0.0090, 0.0046],
               M["hair_mid"] if i % 2 else M["hair"], sides=9, samples_per_seg=5)
for side in (-1, 1):
    for j in range(2):
        make_sweep(f"HairSideFlick{side}{j}",
                   [(side * 0.097, 0.040 + 0.018 * j, 1.672 - 0.010 * j),
                    (side * (0.107 + 0.002 * j), 0.050 + 0.020 * j, 1.664 - 0.012 * j),
                    (side * (0.115 + 0.003 * j), 0.058 + 0.022 * j, 1.656 - 0.014 * j)],
                   [0.0052, 0.0036, 0.0012], M["hair_light"] if j == 0 else M["hair_mid"],
                   sides=7, samples_per_seg=5)


# ==== TIM OUTFIT SECTIONS ====
# ------------------------------------------------------------------ light-blue chambray short-sleeve shirt

TORSO_SECTIONS = [
    (0.962, 0.168, 0.110, 0.004),
    (1.000, 0.175, 0.115, 0.002),
    (1.070, 0.174, 0.113, 0.000),
    (1.160, 0.179, 0.116, 0.000),
    (1.250, 0.186, 0.120, 0.002),
    (1.330, 0.192, 0.122, 0.003),
    (1.395, 0.191, 0.115, 0.005),
    (1.435, 0.168, 0.099, 0.007),
    (1.465, 0.124, 0.081, 0.009),
    (1.484, 0.084, 0.068, 0.010),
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


def make_surface_patch(name, cx, cz, hw, hh, mat, offset=0.0040, thickness=0.0040,
                       nx=12, nz=9, power=0.40, yfn=shirt_front_y, char=True):
    verts, faces = [], []
    grid = nx * nz

    def pos(iu, iv):
        u = -1.0 + 2.0 * iu / (nx - 1)
        v = -1.0 + 2.0 * iv / (nz - 1)
        uu = math.copysign(abs(u) ** power, u)
        vv = math.copysign(abs(v) ** power, v)
        return cx + hw * uu, cz + hh * vv

    for layer in (0, 1):
        for iz in range(nz):
            for ix in range(nx):
                x, z = pos(ix, iz)
                y = yfn(x, z) - offset + (thickness if layer == 1 else 0.0)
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
                faces.append((a, b, c, d) if fc else (a, d, c, b))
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


make_loft_z("ShirtTorso", TORSO_SECTIONS, M["shirt"], segments=48)

# slightly curved untucked hem with a raised stitch line
hem_pts = []
for ia in range(56):
    a = 2 * math.pi * ia / 56
    hem_pts.append(Vector((math.cos(a) * 0.1700, 0.004 + math.sin(a) * 0.1115,
                           0.9700 + 0.0045 * math.sin(a * 2.0 + 0.4))))
make_closed_ring("ShirtHemSeam", hem_pts, 0.0028, M["shirt_dark"], sides=6)

# centre button placket + pearl buttons
make_surface_patch("ShirtPlacket", 0.0, 1.214, 0.0125, 0.236, M["shirt_trim"],
                   offset=0.0042, thickness=0.0032, nx=5, nz=18, power=0.20)
for k, bz in enumerate((0.997, 1.077, 1.157, 1.237, 1.317, 1.395)):
    bxx = 0.0
    byy = shirt_front_y(bxx, bz) - 0.0088
    make_flat_disc(f"ShirtButton{k}", (bxx, byy, bz), ((1, 0, 0), (0, 0, 1), (0, -1, 0)),
                   0.0062, 0.0032, M["button"], segs=16)

# burgundy tee insert cut as a clean V under the open collar, with burgundy neck rib
def make_tee_v_insert(name, mat, top_z=1.474, bottom_z=1.418, half_w=0.036,
                      offset=0.0046, thickness=0.0030, rows=7, cols=9):
    def hw_at(t):
        return max(0.0045, half_w * (1.0 - t) ** 0.92)
    verts, faces = [], []
    grid = rows * cols
    for layer in (0, 1):
        for ir in range(rows):
            t = ir / (rows - 1)
            z = top_z + (bottom_z - top_z) * t
            hw = hw_at(t)
            for ic in range(cols):
                u = -1.0 + 2.0 * ic / (cols - 1)
                x = hw * u
                y = shirt_front_y(x, z) - offset + (thickness if layer == 1 else 0.0)
                verts.append((x, y, z))
    off = grid
    for layer in (0, 1):
        base = layer * grid
        fc = (layer == 0)
        for ir in range(rows - 1):
            for ic in range(cols - 1):
                a0 = base + ir * cols + ic
                b0 = a0 + 1
                c0 = a0 + cols + 1
                d0 = a0 + cols
                faces.append((a0, b0, c0, d0) if fc else (a0, d0, c0, b0))
    perimeter = []
    for ic in range(cols):
        perimeter.append((ic, 0))
    for ir in range(1, rows):
        perimeter.append((cols - 1, ir))
    for ic in range(cols - 2, -1, -1):
        perimeter.append((ic, rows - 1))
    for ir in range(rows - 2, 0, -1):
        perimeter.append((0, ir))
    for k in range(len(perimeter)):
        pa = perimeter[k]
        pb = perimeter[(k + 1) % len(perimeter)]
        ia = pa[1] * cols + pa[0]
        ib = pb[1] * cols + pb[0]
        faces.append((ia, off + ia, off + ib, ib))
    return make_mesh(name, verts, faces, mat, smooth=True)


make_tee_v_insert("ShirtTeeInsert", M["tee"])
for side in (-1, 1):
    vpts = []
    for t in (0.0, 0.35, 0.70, 1.0):
        hw = 0.036 * (1.0 - t) ** 0.92
        hw = max(0.0045, hw)
        zz = 1.474 + (1.418 - 1.474) * t
        xx = side * hw
        vpts.append((xx, shirt_front_y(xx, zz) - 0.0084, zz))
    make_sweep(f"ShirtTeeRib{side}", vpts, [0.0030, 0.0032, 0.0030, 0.0026], M["tee_rib"], sides=7, samples_per_seg=5)

# open collar band around the back/sides + two crisp pointed collar flaps
make_sweep("ShirtCollarBand",
           [(0.058, -0.036, 1.482), (0.072, -0.004, 1.489), (0.066, 0.042, 1.494),
            (0.0, 0.070, 1.497), (-0.066, 0.042, 1.494), (-0.072, -0.004, 1.489),
            (-0.058, -0.036, 1.482)],
           [0.0085, 0.0095, 0.0100, 0.0100, 0.0100, 0.0095, 0.0085],
           M["shirt_trim"], sides=12, samples_per_seg=5)
for side in (-1, 1):
    A = Vector((side * 0.028, -0.060, 1.495))
    B = Vector((side * 0.070, -0.036, 1.484))
    C = Vector((side * 0.061, -0.099, 1.437))
    D = Vector((side * 0.031, -0.086, 1.449))
    thick = Vector((0.0, 0.0060, -0.0085))
    vs = [A, B, C, D, A + thick, B + thick, C + thick, D + thick]
    fs = [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
    make_mesh(f"ShirtCollarFlap{side}", [tuple(v) for v in vs], fs, M["shirt_trim"],
              smooth=True, bevel=0.0028, bevel_segments=2)

# left chest pocket with top stitch
make_surface_patch("ShirtPocket", 0.076, 1.296, 0.0355, 0.0430, M["shirt_trim"],
                   offset=0.0048, thickness=0.0032, nx=9, nz=8, power=0.46)
pk_pts = [(0.0415, shirt_front_y(0.0415, 1.337) - 0.0092, 1.337),
          (0.0760, shirt_front_y(0.0760, 1.339) - 0.0092, 1.339),
          (0.1105, shirt_front_y(0.1105, 1.337) - 0.0092, 1.337)]
make_sweep("ShirtPocketSeam", pk_pts, [0.0020, 0.0022, 0.0020], M["shirt_dark"], sides=6, samples_per_seg=4)
# subtle side seams
for side in (-1, 1):
    make_sweep(f"ShirtSideSeam{side}",
               [(side * 0.1700, 0.004, 0.975), (side * 0.1760, 0.000, 1.060),
                (side * 0.1810, 0.000, 1.160), (side * 0.1910, 0.002, 1.300),
                (side * 0.1830, 0.004, 1.385)],
               [0.0022, 0.0022, 0.0022, 0.0022, 0.0020], M["shirt_dark"], sides=6, samples_per_seg=5)


# ------------------------------------------------------------------ short rolled sleeves, lean bare arms + hands

def arm_weights_simple(p, tag):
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
    ef = L1 / (L1 + L2)
    up, fo, hd = f"upperArm{tag}", f"forearm{tag}", f"hand{tag}"
    if s < ef - 0.068:
        return {up: 1.0}
    if s < ef + 0.068:
        t = smoothstep((s - (ef - 0.068)) / 0.136)
        return {up: 1 - t, fo: t}
    if s < 0.935:
        return {fo: 1.0}
    t = smoothstep((s - 0.935) / 0.065) * 0.55
    return {fo: 1 - t, hd: t}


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
    up_dir = (E - S).normalized()
    d_low = (W - E).normalized()
    # short sleeve ending above the elbow
    pts = [S + Vector((-side * 0.038, 0.000, 0.004)),
           S + Vector((-side * 0.006, 0.000, -0.010)),
           S.lerp(E, 0.30) + Vector((side * 0.002, 0.000, -0.002)),
           S.lerp(E, 0.50) + Vector((side * 0.002, 0.000, -0.004)),
           S.lerp(E, 0.665) + Vector((side * 0.002, 0.000, -0.004))]
    make_sweep(f"ShirtSleeve{tag}", pts, [0.054, 0.062, 0.066, 0.0650, 0.0630],
               M["shirt"], sides=28, samples_per_seg=6)
    # rolled short-sleeve cuff built as a soft folded band (no rubber-ring tori)
    cuff_c = S.lerp(E, 0.680)
    make_sweep(f"ShirtSleeveRoll{tag}",
               [cuff_c - up_dir * 0.022, cuff_c - up_dir * 0.008, cuff_c + up_dir * 0.008,
                cuff_c + up_dir * 0.019],
               [0.0638, 0.0662, 0.0652, 0.0618], M["shirt_trim"], sides=28, samples_per_seg=4)
    make_torus(f"ShirtSleeveCuffSeam{tag}", cuff_c + up_dir * 0.0125, up_dir, 0.0638, 0.0020,
               M["shirt_dark"], major_seg=28, minor_seg=6)
    # one clean, smoothly tapering arm mesh from inside the sleeve to the wrist
    # (no alternating bulges/rings that read like jointed toy limbs)
    arm_pts = [S.lerp(E, 0.32), S.lerp(E, 0.68),
               E + Vector((0.0, -0.002, 0.0)),
               E.lerp(W, 0.42) + Vector((0.0, -0.004, 0.0)),
               E.lerp(W, 0.80) + Vector((0.0, -0.002, 0.0)),
               W + d_low * 0.034]
    make_sweep(f"Arm{tag}", arm_pts, [0.0508, 0.0498, 0.0450, 0.0422, 0.0372, 0.0340],
               M["skin"], sides=24, samples_per_seg=7)
    # lean hand
    D, T, N = hand_frame(tag)
    make_oriented_ellipsoid(f"Hand{tag}Palm", W + D * 0.068, (0.0385, 0.0190, 0.0535),
                            M["skin"], (T, N, D), segments=22, rings=14)
    make_oriented_ellipsoid(f"Hand{tag}Thenar", W + D * 0.049 + T * 0.0255 + N * 0.006,
                            (0.0205, 0.0178, 0.0290), M["skin"], (T, N, D),
                            segments=18, rings=10)
    for k, (t_off, length, rad) in enumerate(((0.0258, 0.059, 0.0093),
                                              (0.0088, 0.067, 0.0098),
                                              (-0.0088, 0.062, 0.0095),
                                              (-0.0255, 0.049, 0.0086))):
        base = W + D * 0.106 + T * t_off + N * 0.001
        mid = base + D * (length * 0.56) + N * 0.009 + T * (t_off * -0.06)
        tip = base + D * (length * 0.95) + N * 0.024 + T * (t_off * -0.14)
        make_sweep(f"Hand{tag}Finger{k}", [base - D * 0.010, base, mid, tip],
                   [rad * 1.06, rad, rad * 0.93, rad * 0.67], M["skin"], sides=10, samples_per_seg=4)
    b0 = W + D * 0.038 + T * 0.027 + N * 0.007
    b1 = b0 + T * 0.029 + D * 0.018 + N * 0.020
    b2 = b1 + T * 0.011 + D * 0.034 + N * 0.026
    make_sweep(f"Hand{tag}Thumb", [b0 - T * 0.009, b0, b1, b2],
               [0.0148, 0.0144, 0.0125, 0.0082], M["skin"], sides=10, samples_per_seg=4)

# thin silver necklace cord at the open collar
chain_pts = [(-0.056, -0.003, 1.497), (-0.047, -0.052, 1.476), (-0.025, -0.078, 1.452),
             (0.0, -0.087, 1.443), (0.025, -0.078, 1.452), (0.047, -0.052, 1.476),
             (0.056, -0.003, 1.497), (0.038, 0.042, 1.506), (0.0, 0.058, 1.510),
             (-0.038, 0.042, 1.506)]
make_closed_ring("NecklaceChain", [Vector(p) for p in chain_pts], 0.0024, M["silver"], sides=7)


# ------------------------------------------------------------------ black everyday backpack (worn)

make_loft_z("BackpackBody", [
    (1.070, 0.105, 0.055, 0.150),
    (1.100, 0.136, 0.070, 0.152),
    (1.170, 0.144, 0.077, 0.156),
    (1.270, 0.146, 0.079, 0.159),
    (1.360, 0.142, 0.076, 0.158),
    (1.430, 0.130, 0.070, 0.154),
    (1.470, 0.105, 0.058, 0.148),
    (1.490, 0.070, 0.040, 0.142),
], M["pack"], segments=44)
make_ellipsoid("BackpackLid", (0.0, 0.158, 1.468), (0.112, 0.062, 0.022),
               M["pack_dark"], segments=26, rings=12)
# padded top grab handle
make_sweep("BackpackHandle",
           [(-0.034, 0.156, 1.484), (-0.026, 0.157, 1.494), (0.0, 0.158, 1.4975),
            (0.026, 0.157, 1.494), (0.034, 0.156, 1.484)],
           [0.0060, 0.0065, 0.0065, 0.0065, 0.0060], M["pack_dark"], sides=10, samples_per_seg=5)
# raised front zip pocket + zip line/pull + small grey patch
make_box("BackpackPocket", (0.0, 0.2325, 1.205), (0.205, 0.036, 0.148),
         M["pack_dark"], bevel=0.022, segments=3)
make_tube("BackpackZip", (-0.084, 0.2520, 1.263), (0.084, 0.2520, 1.263), 0.0032, 0.0032,
          M["pack_trim"], segments=8)
make_box("BackpackZipPull", (0.060, 0.2560, 1.250), (0.012, 0.008, 0.028), M["pack_metal"],
         bevel=0.003, segments=2)
make_box("BackpackPatch", (0.052, 0.2510, 1.155), (0.048, 0.006, 0.020), M["pack_patch"],
         bevel=0.003, segments=2)
make_tube("BackpackPatchLine", (0.036, 0.2545, 1.155), (0.068, 0.2545, 1.155), 0.0018, 0.0018,
          M["pack_dark"], segments=6)
# side bottle pocket on his left
make_ellipsoid("BackpackSidePocket", (0.144, 0.160, 1.118), (0.026, 0.050, 0.060),
               M["pack_dark"], segments=20, rings=12)
make_torus("BackpackSidePocketBand", (0.144, 0.160, 1.150), (0, 0, 1), 0.049, 0.005,
           M["pack_trim"], major_seg=22, minor_seg=6, scale_u=0.55, scale_v=1.0)
# main compartment top zip line
make_closed_ring("BackpackMainZip",
                 [Vector((math.cos(a) * 0.1320, 0.158 + math.sin(a) * 0.0700, 1.422 + 0.012 * math.cos(a * 2)))
                  for a in [2 * math.pi * k / 36 for k in range(36)]],
                 0.0028, M["pack_trim"], sides=6)
# padded shoulder straps as FULL CLOSED LOOPS:
# pack top -> over the shoulder crest -> down the chest -> around the side under the arm -> back into the lower pack
for tag, side in (("L", 1.0), ("R", -1.0)):
    def chest_pt(x_abs, z, offset):
        x = side * x_abs
        return Vector((x, shirt_front_y(x, z) - offset, z))

    loop = [
        Vector((side * 0.060, 0.150, 1.480)),          # top pack anchor (inside lid)
        Vector((side * 0.078, 0.094, 1.482)),          # sloping over the trapezius
        Vector((side * 0.087, 0.047, 1.486)),          # shoulder crest (back)
        Vector((side * 0.091, 0.007, 1.486)),          # shoulder crest (front)
        chest_pt(0.098, 1.452, 0.010),                 # front shoulder / upper chest
        chest_pt(0.104, 1.405, 0.010),
        chest_pt(0.111, 1.345, 0.010),
        chest_pt(0.118, 1.275, 0.010),
        chest_pt(0.127, 1.210, 0.009),
        chest_pt(0.147, 1.170, 0.0075),                # lower chest curving toward the ribs
        Vector((side * 0.177, -0.012, 1.142)),         # side of the ribcage
        Vector((side * 0.188, 0.012, 1.128)),          # outer side, under the arm
        Vector((side * 0.178, 0.062, 1.122)),          # wrapping behind toward the pack
        Vector((side * 0.150, 0.108, 1.128)),          # lower pack side anchor
        Vector((side * 0.132, 0.158, 1.145)),          # enters the full pack body
        Vector((side * 0.118, 0.175, 1.250)),          # hidden return path inside the pack
        Vector((side * 0.100, 0.168, 1.380)),
        Vector((side * 0.080, 0.156, 1.450)),
    ]
    make_closed_ring(f"BackpackStrap{tag}", loop, 0.0136, M["pack"], sides=14, char=True)
    # continuous darker webbing strip riding on the outer surface of the loop
    web = []
    for idx, p in enumerate(loop):
        x, y, z = p.x, p.y, p.z
        if idx in (1, 2, 3):          # shoulder crest: ride on top
            z += 0.0112
        elif idx in (4, 5, 6, 7, 8):  # chest: ride on the front surface
            y -= 0.0112
        elif idx == 0:                # top anchor
            z += 0.0105
        elif idx == 9:                # lower chest / side transition
            y -= 0.0080
            x += side * 0.0055
        elif idx in (10, 11):         # ribcage side
            x += side * 0.0110
        elif idx == 12:               # wrap toward the pack
            x += side * 0.0075
            y += 0.0060
        # idx 13..17 are inside the pack body (hidden), no offset needed
        web.append(Vector((x, y, z)))
    make_closed_ring(f"BackpackStrapWeb{tag}", web, 0.0048, M["pack_dark"], sides=7, char=True)
    # small plastic adjuster slider on each chest strap
    bx, bz = side * 0.1135, 1.345
    by = shirt_front_y(bx, bz) - 0.0245
    make_box(f"BackpackStrapBuckle{tag}", (bx, by, bz), (0.0245, 0.0090, 0.0140),
             M["pack_trim"], bevel=0.0026, segments=2,
             rot=(0.0, 0.0, math.radians(side * 7.0)))
# small metal carabiner clipped to the left chest strap
clip_x, clip_z = 0.119, 1.264
clip_y = shirt_front_y(clip_x, clip_z) - 0.027
make_torus("BackpackClip", (clip_x, clip_y, clip_z), (1, 0, 0), 0.0125, 0.0032,
           M["pack_metal"], major_seg=22, minor_seg=7, scale_u=1.25, scale_v=0.82)
make_tube("BackpackClipGate", (clip_x, clip_y + 0.002, clip_z - 0.0155),
          (clip_x, clip_y + 0.002, clip_z - 0.005), 0.0030, 0.0030, M["pack_metal"], segments=7)


# ==== TIM LOWER BODY SECTIONS ====
# ------------------------------------------------------------------ stone-grey casual shorts

make_loft_z("ShortsPelvis", [
    (0.830, 0.143, 0.102, 0.004),
    (0.860, 0.152, 0.109, 0.003),
    (0.900, 0.158, 0.112, 0.002),
    (0.950, 0.161, 0.113, 0.002),
    (1.000, 0.160, 0.112, 0.001),
    (1.022, 0.158, 0.110, 0.001),
], M["shorts"], segments=44)
make_tube("ShortsFlySeam", (0.0, -0.111, 1.010), (0.0, -0.110, 0.902), 0.0024, 0.0020,
          M["shorts_seam"], segments=7)
make_tube("ShortsFlySeamB", (0.0, -0.110, 0.902), (0.022, -0.104, 0.866), 0.0020, 0.0016,
          M["shorts_seam"], segments=7)

for tag, side in (("L", 1.0), ("R", -1.0)):
    leg_pts = [(side * 0.088, 0.003, 0.905),
               (side * 0.094, -0.006, 0.805),
               (side * 0.092, -0.014, 0.690),
               (side * 0.091, -0.012, 0.578)]
    make_sweep(f"ShortsLeg{tag}", leg_pts, [0.083, 0.089, 0.087, 0.085],
               M["shorts"], sides=26, samples_per_seg=5)
    # turned hem seam around the short leg opening
    hem_pts = []
    for ia in range(40):
        a = 2 * math.pi * ia / 40
        hem_pts.append(Vector((side * 0.091 + math.cos(a) * 0.0865,
                               -0.012 + math.sin(a) * 0.0835, 0.583 + 0.002 * math.sin(a * 2))))
    make_closed_ring(f"ShortsHemSeam{tag}", hem_pts, 0.0028, M["shorts_dark"], sides=6)
    # outer side seam
    make_sweep(f"ShortsSideSeam{tag}",
               [(side * 0.171, 0.002, 0.925), (side * 0.179, -0.006, 0.820),
                (side * 0.181, -0.014, 0.690), (side * 0.180, -0.012, 0.592)],
               [0.0024, 0.0026, 0.0026, 0.0022], M["shorts_seam"], sides=6, samples_per_seg=5)
    # slant hand-pocket opening
    make_sweep(f"ShortsPocketSlash{tag}",
               [(side * 0.117, -0.086, 0.938), (side * 0.142, -0.060, 0.895),
                (side * 0.157, -0.028, 0.862)],
               [0.0032, 0.0036, 0.0026], M["shorts_seam"], sides=7, samples_per_seg=5)
    # low-profile side cargo pocket on the outer thigh
    make_box(f"ShortsCargo{tag}", (side * 0.1825, -0.022, 0.708), (0.013, 0.070, 0.080),
             M["shorts_dark"], bevel=0.010, segments=3)
    make_box(f"ShortsCargoFlap{tag}", (side * 0.1840, -0.022, 0.748), (0.015, 0.076, 0.020),
             M["shorts"], bevel=0.005, segments=2)

# ------------------------------------------------------------------ lean bare legs, heather socks, trail sneakers

for tag, side in (("L", 1.0), ("R", -1.0)):
    leg_pts = [(side * 0.090, 0.002, 0.662),
               (side * 0.091, -0.008, 0.586),
               (side * 0.092, -0.018, 0.525),
               (side * 0.093, -0.010, 0.455),
               (side * 0.090, 0.002, 0.352),
               (side * 0.089, 0.006, 0.246),
               (side * 0.090, 0.005, 0.166),
               (side * 0.090, 0.004, 0.124)]
    make_sweep(f"LegSkin{tag}", leg_pts, [0.058, 0.059, 0.0575, 0.055, 0.051, 0.045, 0.040, 0.038],
               M["skin"], sides=24, samples_per_seg=5)
    # short crew sock with subtle olive stripes
    sock_pts = [(side * 0.090, 0.004, 0.122), (side * 0.090, 0.004, 0.150),
                (side * 0.090, 0.004, 0.190), (side * 0.090, 0.005, 0.236)]
    make_sweep(f"Sock{tag}", sock_pts, [0.0415, 0.0435, 0.0465, 0.0478],
               M["sock"], sides=22, samples_per_seg=4)
    make_torus(f"SockCuff{tag}", (side * 0.090, 0.005, 0.233), (0, 0, 1), 0.0468, 0.0040,
               M["sock"], major_seg=24, minor_seg=7)
    for k, sz in enumerate((0.219, 0.207)):
        stripe_pts = [Vector((side * 0.090 + math.cos(2 * math.pi * ia / 28) * 0.0462,
                              0.0045 + math.sin(2 * math.pi * ia / 28) * 0.0462, sz)) for ia in range(28)]
        make_closed_ring(f"SockStripe{tag}{k}", stripe_pts, 0.0028, M["sock_stripe"], sides=6)


def shoe_local_matrix(root, local_center=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    m = root @ Matrix.Translation(local_center)
    if any(abs(r) > 1e-8 for r in rot):
        m = m @ Euler(rot, "XYZ").to_matrix().to_4x4()
    if scale != (1, 1, 1):
        m = m @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
    return m


def build_trail_shoe(tag, side):
    root = Matrix.Translation((side * 0.090, 0.004, 0.0)) @ Matrix.Rotation(math.radians(side * 4.5), 4, "Z")

    def ell(nm, c, radii, mat, rot=(0, 0, 0), seg=24, rings=13):
        return make_ellipsoid(f"Shoe{tag}{nm}", (0, 0, 0), radii, mat, segments=seg, rings=rings,
                              matrix=shoe_local_matrix(root, c, rot))

    def box(nm, c, dims, mat, bevel=0.0, rot=(0, 0, 0), seg=2):
        return make_box(f"Shoe{tag}{nm}", (0, 0, 0), dims, mat, bevel=bevel, segments=seg,
                        matrix=shoe_local_matrix(root, c, rot))

    # outsole (bottom exactly z=0) + tan midsole
    box("Outsole", (0.0, -0.062, 0.0165), (0.106, 0.295, 0.033), M["shoe_outsole"], bevel=0.015, seg=3)
    box("Midsole", (0.0, -0.063, 0.0435), (0.114, 0.298, 0.030), M["shoe_midsole"], bevel=0.014, seg=3)
    box("MidsoleHeel", (0.0, 0.056, 0.0510), (0.104, 0.088, 0.038), M["shoe_midsole"], bevel=0.013, seg=3)
    # dark olive upper panels
    ell("UpperHeel", (0.0, 0.025, 0.092), (0.0485, 0.064, 0.061), M["shoe_suede"], seg=26, rings=14)
    ell("UpperMid", (0.0, -0.042, 0.087), (0.0515, 0.102, 0.052), M["shoe_mesh"], seg=26, rings=14)
    ell("UpperToe", (0.0, -0.146, 0.071), (0.0505, 0.064, 0.036), M["shoe_suede"], seg=24, rings=12)
    ell("ToeBumper", (0.0, -0.186, 0.061), (0.0410, 0.034, 0.022), M["shoe_midsole"], seg=20, rings=10)
    ell("Tongue", (0.0, -0.008, 0.118), (0.0335, 0.060, 0.027), M["shoe_mesh"], (0.10, 0.0, 0.0), 22, 12)
    ell("Collar", (0.0, 0.024, 0.126), (0.0470, 0.052, 0.025), M["shoe_accent"], seg=24, rings=12)
    for s in (-1, 1):
        ell(f"SidePanel{s}", (s * 0.0515, -0.040, 0.092), (0.0070, 0.080, 0.030),
            M["shoe_mesh"], seg=20, rings=10)
        ell(f"SideAccent{s}", (s * 0.0540, -0.096, 0.083), (0.0055, 0.045, 0.019),
            M["shoe_accent"], seg=18, rings=9)
    box("HeelTab", (0.0, 0.086, 0.111), (0.034, 0.013, 0.050), M["shoe_accent"], bevel=0.005,
        rot=(math.radians(-7), 0, 0))
    box("HeelStrip", (0.0, 0.095, 0.100), (0.020, 0.009, 0.038), M["shoe_midsole"], bevel=0.004,
        rot=(math.radians(-7), 0, 0))
    # laces
    for k in range(5):
        y = 0.008 - k * 0.0230
        z = 0.1480 - k * 0.0027
        p1 = root @ Vector((-0.031, y, z))
        p2 = root @ Vector((0.031, y, z - 0.003))
        make_tube(f"Shoe{tag}Lace{k}", p1, p2, 0.0035, 0.0035, M["shoe_lace"], segments=8)
        if k < 4:
            make_tube(f"Shoe{tag}LaceKnot{k}", p1 + (p2 - p1) * 0.08 + Vector((0, 0, -0.003)),
                      p2 - (p2 - p1) * 0.08 + Vector((0, 0, -0.004)), 0.0024, 0.0024,
                      M["shoe_lace"], segments=6)
    # tan mudguard lip around the toe
    ell("Mudguard", (0.0, -0.160, 0.055), (0.0530, 0.052, 0.014), M["shoe_midsole"], seg=22, rings=10)
    # small heel pull loop
    make_tube(f"Shoe{tag}HeelLoop", root @ Vector((0.0, 0.094, 0.130)),
              root @ Vector((0.0, 0.102, 0.146)), 0.0065, 0.0050, M["shoe_suede"], segments=8)
    return root


build_trail_shoe("L", 1.0)
build_trail_shoe("R", -1.0)


# ------------------------------------------------------------------ hideable handR pistol prop (source: hidden in renders)

ACTIVE_COL = PROP_COL
D_R, T_R, N_R = hand_frame("R")
PALM_R = WR_R + D_R * 0.068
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


# ==== TIM RIG/STUDIO SECTIONS ====
# ------------------------------------------------------------------ 17-bone PC487 armature (A-pose rest)

BONE_DEFS = [
    ("hips", None, (0.0, 0.006, 0.895), (0.0, 0.006, 1.020)),
    ("spine", "hips", (0.0, 0.006, 1.020), (0.0, 0.004, 1.190)),
    ("chest", "spine", (0.0, 0.004, 1.190), (0.0, 0.004, 1.410)),
    ("neck", "chest", (0.0, 0.010, 1.445), (0.0, 0.010, 1.555)),
    ("head", "neck", (0.0, 0.010, 1.555), (0.0, 0.010, 1.800)),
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

def clamp01(v):
    return max(0.0, min(1.0, v))


def smoothstep(t):
    t = clamp01(t)
    return t * t * (3 - 2 * t)


HEAD_PREFIXES = (
    "TimHead", "Ear", "EyeWhite", "IrisOuter", "IrisMid", "IrisInner", "Pupil", "Glint",
    "UpperLid", "LashLine", "LowerLid", "Brow", "Nose", "Nostril", "UpperLip", "LowerLip",
    "MouthLine", "SmileCorner", "Hair", "Sideburn", "Glasses",
)
TORSO_PREFIXES = (
    "ShirtTorso", "ShirtHem", "ShirtPlacket", "ShirtButton", "ShirtTee", "ShirtCollar",
    "ShirtPocket", "ShirtSideSeam", "NecklaceChain",
)
STRAP_PREFIXES = ("BackpackStrap", "BackpackClip")


def torso_weights(z):
    if z <= 0.97:
        return {"hips": 1.0}
    if z < 1.10:
        t = smoothstep((z - 0.97) / 0.13)
        return {"hips": 1 - t, "spine": t}
    if z < 1.21:
        return {"spine": 1.0}
    if z < 1.34:
        t = smoothstep((z - 1.21) / 0.13)
        return {"spine": 1 - t, "chest": t}
    return {"chest": 1.0}


def backpack_weights(z):
    t = 0.25 + 0.75 * smoothstep((z - 1.08) / 0.28)
    return {"spine": 1 - t, "chest": t}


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
        return {"chest": 0.34, up: 0.66}
    if s < 0.160:
        t = smoothstep((s - 0.050) / 0.110)
        return {"chest": 0.34 * (1 - t), up: 1 - 0.34 * (1 - t)}
    if s < ef:
        return {up: 1.0}
    return {up: 0.85, fo: 0.15}


def leg_weights(z, tag):
    thigh, shin, foot = f"thigh{tag}", f"shin{tag}", f"foot{tag}"
    if z >= 0.862:
        t = smoothstep((z - 0.862) / 0.055)
        return {"hips": t * 0.92, thigh: 1.0 - t * 0.92}
    if z >= 0.552:
        return {thigh: 1.0}
    if z >= 0.450:
        t = smoothstep((0.552 - z) / 0.102)
        return {thigh: 1 - t, shin: t}
    if z >= 0.162:
        return {shin: 1.0}
    t = smoothstep((0.162 - z) / 0.060) * 0.32
    return {shin: 1 - t, foot: t}


def sock_weights(z, tag):
    t = smoothstep((z - 0.130) / 0.110)
    fo = 0.45 * (1 - t)
    return {f"foot{tag}": fo, f"shin{tag}": 1 - fo}


def packside_weights(p, tag):
    # shoulder straps: fixed torso blend, same as a slim chest rig
    return torso_weights(p.z)


def weights_for(name, p):
    if name.startswith("Pistol"):
        return {"handR": 1.0}
    if name == "Neck":
        return {"neck": 1.0}
    if name.startswith(HEAD_PREFIXES):
        return {"head": 1.0}
    if name.startswith(STRAP_PREFIXES):
        return torso_weights(p.z)
    if name.startswith("Backpack"):
        return backpack_weights(p.z)
    if name.startswith(TORSO_PREFIXES):
        return torso_weights(p.z)
    for tag in ("L", "R"):
        if name.startswith(f"ShirtSleeve{tag}"):
            return sleeve_weights(p, tag)
        if name.startswith((f"ShirtSleeveRoll{tag}", f"ShirtSleeveCuffSeam{tag}")):
            return {f"upperArm{tag}": 1.0}
        if name.startswith(f"Arm{tag}"):
            return arm_weights_simple(p, tag)
        if name.startswith(f"Hand{tag}"):
            return {f"hand{tag}": 1.0}
        if name.startswith(f"ShortsLeg{tag}") or name.startswith(f"ShortsHemSeam{tag}") \
                or name.startswith(f"ShortsSideSeam{tag}") or name.startswith(f"ShortsPocketSlash{tag}") \
                or name.startswith(f"ShortsCargo{tag}") or name.startswith(f"ShortsCargoFlap{tag}") \
                or name.startswith(f"LegSkin{tag}"):
            return leg_weights(p.z, tag)
        if name.startswith((f"Sock{tag}", f"SockCuff{tag}", f"SockStripe{tag}")):
            return sock_weights(p.z, tag)
        if name.startswith(f"Shoe{tag}"):
            return {f"foot{tag}": 1.0}
    if name.startswith(("ShortsPelvis", "ShortsFlySeam")):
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
    bpy.context.view_layer.update()
    pb = rig.pose.bones[bone]
    head = pb.head.copy()
    m = pb.matrix.copy()
    r = Matrix.Rotation(math.radians(deg), 4, Vector(axis).normalized())
    pb.matrix = Matrix.Translation(head) @ r @ Matrix.Translation(-head) @ m
    bpy.context.view_layer.update()


def aim_pose_bone(rig, bone, target_dir):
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
        # lanky, relaxed confidence: arms hanging easy with soft opposite elbow bends,
        # slight body turn toward camera, head tilt and weight on one leg.
        rotate_bone_world(rig, "spine", (0, 0, 1), -3.5)
        rotate_bone_world(rig, "chest", (0, 0, 1), -3.5)
        rotate_bone_world(rig, "head", (0, 0, 1), -7.0)
        rotate_bone_world(rig, "head", (0, 1, 0), 2.2)
        rotate_bone_world(rig, "thighL", (1, 0, 0), -4.0)
        rotate_bone_world(rig, "shinL", (1, 0, 0), 5.0)
        rotate_bone_world(rig, "footL", (1, 0, 0), -1.0)
        rotate_bone_world(rig, "thighR", (1, 0, 0), 2.5)
        aim_pose_bone(rig, "upperArmR", (-0.08, 0.06, -0.995))
        aim_pose_bone(rig, "forearmR", (-0.05, -0.23, -0.972))
        aim_pose_bone(rig, "handR", (-0.03, -0.27, -0.963))
        aim_pose_bone(rig, "upperArmL", (-0.07, 0.075, -0.995))
        aim_pose_bone(rig, "forearmL", (-0.06, -0.28, -0.958))
        aim_pose_bone(rig, "handL", (-0.02, -0.32, -0.947))
    else:
        # portrait: shoulders softly squared, small head tilt, warm eye contact, jaw to camera
        rotate_bone_world(rig, "chest", (0, 0, 1), -3.0)
        rotate_bone_world(rig, "chest", (1, 0, 0), 1.5)
        rotate_bone_world(rig, "neck", (0, 0, 1), -2.0)
        rotate_bone_world(rig, "head", (0, 0, 1), -6.0)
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
    before_hair = sample("HairCap")
    rotate_bone_world(rig, "forearmR", (1, 0, 0), -42.0)
    after_hand = sample("HandRPalm")
    hand_move = max((a - b).length for a, b in zip(before_hand, after_hand))
    clear_pose(rig)
    rotate_bone_world(rig, "thighL", (1, 0, 0), -32.0)
    after_shoe = sample("ShoeLOutsole")
    leg_move = max((a - b).length for a, b in zip(before_shoe, after_shoe))
    clear_pose(rig)
    rotate_bone_world(rig, "head", (0, 0, 1), 28.0)
    after_hair = sample("HairCap")
    hair_move = max((a - b).length for a, b in zip(before_hair, after_hair))
    clear_pose(rig)
    print(f"DEFORM TEST: handR moved {hand_move:.3f} m, shoeL moved {leg_move:.3f} m, hair moved {hair_move:.3f} m")
    assert hand_move > 0.08 and leg_move > 0.15 and hair_move > 0.05
    return {"handR_move_m": round(hand_move, 3), "shoeL_move_m": round(leg_move, 3), "hair_move_m": round(hair_move, 3)}


# ==== TIM STUDIO SECTIONS ====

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

# slate-blue arch panel, cream inner arch, mountain/sun line art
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
# mountain ridge line art + ochre sun inside the arch (a nod to his hiking photos)
def art_ridge(name, pts, radius, mat):
    make_sweep(name, [(ARCH_CX + x, ART_Y - 0.004, z) for x, z in pts],
               [radius] * len(pts), mat, sides=8, samples_per_seg=4, char=False)


make_flat_disc("StudioArtSun", (ARCH_CX + 0.085, ART_Y - 0.010, 1.345),
               ((1, 0, 0), (0, 0, 1), (0, -1, 0)), 0.080, 0.008, M["arch_ochre"], segs=32, char=False)
art_ridge("StudioArtRidgeHigh",
          [(-0.345, 0.700), (-0.240, 0.880), (-0.140, 0.820), (-0.030, 1.020), (0.055, 0.920),
           (0.150, 1.070), (0.260, 0.870), (0.345, 0.770)], 0.013, M["arch_line"])
art_ridge("StudioArtRidgeMid",
          [(-0.345, 0.630), (-0.245, 0.740), (-0.150, 0.700), (-0.045, 0.845), (0.050, 0.775),
           (0.160, 0.885), (0.265, 0.740), (0.345, 0.655)], 0.011, M["arch_ochre"])
art_ridge("StudioArtRidgeLow",
          [(-0.345, 0.560), (-0.205, 0.640), (-0.085, 0.600), (0.035, 0.700), (0.160, 0.640),
           (0.275, 0.612), (0.345, 0.560)], 0.010, M["arch_line"])
for k, zz in enumerate((0.505, 0.475, 0.445)):
    make_tube(f"StudioArtLakeLine{k}", (ARCH_CX - 0.245 + 0.035 * k, ART_Y - 0.004, zz),
              (ARCH_CX + 0.245 - 0.045 * k, ART_Y - 0.004, zz), 0.0065, 0.0065,
              M["arch_line"] if k != 1 else M["arch_ochre"], segments=7, char=False)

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
# small vintage camera on the books (NYC rooftop / photo-walk nod)
make_box("StudioCameraBody", (STOOL_X + 0.01, STOOL_Y - 0.008, 0.700), (0.105, 0.062, 0.060),
         M["pack_dark"], bevel=0.010, segments=2, char=False)
make_box("StudioCameraTop", (STOOL_X + 0.01, STOOL_Y - 0.004, 0.734), (0.060, 0.050, 0.018),
         M["pack"], bevel=0.006, segments=2, char=False)
make_flat_disc("StudioCameraLens", (STOOL_X + 0.01, STOOL_Y - 0.041, 0.700),
               ((1, 0, 0), (0, 0, 1), (0, -1, 0)), 0.030, 0.018, M["gl_dark"], segs=26, char=False)
make_flat_disc("StudioCameraGlass", (STOOL_X + 0.01, STOOL_Y - 0.051, 0.700),
               ((1, 0, 0), (0, 0, 1), (0, -1, 0)), 0.018, 0.008, M["arch_inner"], segs=22, char=False)
make_box("StudioCameraShutter", (STOOL_X + 0.050, STOOL_Y - 0.004, 0.738), (0.018, 0.018, 0.010),
         M["gl_silver"], bevel=0.003, segments=2, char=False)
make_box("StudioCameraStrap", (STOOL_X - 0.020, STOOL_Y + 0.018, 0.682), (0.090, 0.012, 0.014),
         M["book_teal"], bevel=0.004, segments=2, rot=(0.0, 0.0, math.radians(-18)), char=False)


# ------------------------------------------------------------------ editorial lighting, camera, render settings

ACTIVE_COL = LIGHT_COL
world = bpy.data.worlds.new("TimStudioWorld")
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


add_area("KeyLight", (-2.30, -2.15, 2.45), (0.0, -0.10, 1.33), 1.55, 136, (1.0, 0.93, 0.84))
add_area("FillLight", (2.05, -2.20, 1.88), (0.0, 0.0, 1.25), 2.4, 30, (0.80, 0.88, 1.0))
add_area("RimLight", (0.65, 0.95, 2.72), (0.0, 0.05, 1.52), 1.35, 112, (1.0, 0.86, 0.68))
add_area("WallWash", (-0.65, 0.80, 2.75), (-0.45, 1.25, 1.30), 2.0, 42, (1.0, 0.89, 0.73))

cam_data = bpy.data.cameras.new("TimCamera")
cam = bpy.data.objects.new("TimCamera", cam_data)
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
scene.view_settings.exposure = -0.08
scene.view_settings.gamma = 1.0

VIEWS = {
    "portrait": {
        "loc": (-0.55, -1.47, 1.700), "target": (0.0, -0.020, 1.668), "lens": 83.0, "fstop": 3.2,
        "name": f"{NAME}_portrait.png", "preview": "preview_portrait.png",
    },
    "full": {
        "loc": (-0.76, -3.18, 1.32), "target": (0.02, -0.10, 0.950), "lens": 57.0, "fstop": 4.2,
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
    if name.startswith(("Hair", "Sideburn", "Brow")):
        return "Headwear"
    if name.startswith(("TimHead", "Ear", "EyeWhite", "Iris", "Pupil", "Glint", "UpperLid",
                        "LashLine", "LowerLid", "Nose", "Nostril", "UpperLip", "LowerLip",
                        "MouthLine", "SmileCorner", "Neck", "ArmL", "ArmR", "HandL", "HandR",
                        "LegSkinL", "LegSkinR")):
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


def validate_glb(path, expected_bones, expected_meshes=("Tim_Character", "Tim_Pistol")):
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

    targets = {"Body": 8200, "Clothes": 10800, "Headwear": 6400, "Prop": 900}
    RULES = {
        "Body": [
            ("TimHead", 0.0, 3000), ("Glint", 1.0, 0), ("EyeWhite", 0.45, 100),
            ("Iris", 0.40, 70), ("Pupil", 0.40, 50), ("UpperLip", 0.55, 60), ("LowerLip", 0.55, 70),
            ("MouthLine", 0.50, 45), ("SmileCorner", 1.0, 0), ("Nostril", 0.85, 0),
            ("NoseBridge", 0.45, 620), ("UpperLid", 0.45, 45), ("LashLine", 0.50, 35),
            ("LowerLid", 0.45, 45), ("Hand", 0.40, 55), ("ArmL", 0.32, 180), ("ArmR", 0.32, 180),
            ("LegSkinL", 0.30, 220), ("LegSkinR", 0.30, 220), ("Ear", 0.45, 80), ("Neck", 0.50, 70),
        ],
        "Clothes": [
            ("Glasses", 0.85, 60), ("ShirtTeeRib", 0.70, 25), ("ShirtTeeInsert", 0.65, 80),
            ("ShirtPocket", 0.60, 100), ("ShirtPlacket", 0.55, 100), ("ShirtButton", 0.85, 0),
            ("ShirtHemSeam", 0.60, 40), ("ShirtCollarBand", 0.60, 60), ("ShirtCollarFlap", 0.65, 40),
            ("ShirtSideSeam", 0.50, 20), ("ShirtSleeveRoll", 0.50, 50), ("ShirtSleeve", 0.40, 180),
            ("ShirtTorso", 0.25, 600), ("Shirt", 0.50, 40),
            ("BackpackClipGate", 0.70, 20), ("BackpackClip", 0.65, 40), ("BackpackStrapWeb", 0.60, 40), ("BackpackStrapBuckle", 0.75, 20),
            ("BackpackStrap", 0.50, 120), ("BackpackPatchLine", 0.75, 0), ("BackpackPatch", 0.70, 30),
            ("BackpackZipPull", 0.80, 0), ("BackpackZip", 0.70, 30), ("BackpackHandle", 0.55, 50),
            ("BackpackSidePocketBand", 0.50, 30), ("BackpackSidePocket", 0.50, 50),
            ("BackpackLid", 0.45, 60), ("BackpackMainZip", 0.50, 40), ("BackpackPocket", 0.45, 100),
            ("BackpackBody", 0.32, 450), ("Backpack", 0.40, 60), ("NecklaceChain", 0.80, 50),
            ("ShortsHemSeam", 0.55, 30), ("ShortsCargoFlap", 0.55, 30), ("ShortsCargo", 0.50, 50),
            ("ShortsSideSeam", 0.50, 25), ("ShortsPocketSlash", 0.65, 25), ("ShortsLeg", 0.35, 260),
            ("ShortsPelvis", 0.40, 180), ("Shorts", 0.50, 35),
            ("SockCuff", 0.60, 30), ("SockStripe", 0.70, 0), ("Sock", 0.50, 50),
            ("ShoeOutsole", 0.45, 70), ("ShoeMidsole", 0.35, 55), ("ShoeUpper", 0.25, 75),
            ("ShoeToeBumper", 0.45, 35), ("ShoeTongue", 0.35, 35), ("ShoeCollar", 0.35, 35),
            ("ShoeSide", 0.45, 25), ("ShoeHeel", 0.50, 25), ("ShoeMudguard", 0.45, 35),
            ("ShoeLaceKnot", 0.60, 18), ("ShoeLace", 0.60, 25), ("ShoeHeelLoop", 0.70, 12),
        ],
        "Headwear": [
            ("HairMass", 0.28, 1600), ("HairCap", 0.25, 150), ("HairBackFill", 0.30, 150), ("HairSideFill", 0.32, 100),
            ("HairTopChunk", 0.45, 95), ("HairUpperChunk", 0.45, 80), ("HairMidChunk", 0.45, 80),
            ("HairLowerChunk", 0.48, 85), ("HairBackChunk", 0.48, 85),
            ("HairFringe", 0.58, 110), ("HairTempleBang", 0.58, 65), ("HairSideCurl", 0.55, 55),
            ("HairNapeCurl", 0.55, 35), ("HairWisp", 0.60, 22), ("HairSideFlick", 0.65, 18),
            ("Sideburn", 0.55, 25), ("Brow", 0.55, 45),
        ],
        "Prop": [
            ("PistolTriggerGuard", 0.45, 80), ("PistolGrip", 0.50, 60), ("PistolSlide", 0.45, 80),
        ],
    }
    DEFAULT_RULE = {"Body": (0.30, 50), "Clothes": (0.32, 40), "Headwear": (0.35, 35), "Prop": (0.45, 20)}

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
        "character": "Tim",
        "source": "pc487/blender/tim_player.py",
        "reference_outfit": "light-blue short-sleeve chambray button-up over a burgundy tee insert, black everyday backpack with front zip pocket and carabiner, stone-grey casual shorts, heather-grey crew socks with olive stripes, dark olive/charcoal trail sneakers with tan midsoles, thin dark rectangular glasses",
        "rest_pose": "A-pose (arms relaxed down/out ~30 deg), built directly in bind pose; facing -Y in Blender, Y-up +Z-forward in glTF",
        "height_m": {"nominal_hair_top": HAIR_TOP, "runtime_scale": 1.06,
                     "in_game_hair_top_m": round(HAIR_TOP * 1.06, 3),
                     "nominal_eye_line": round(EYE_Z, 3)},
        "landmarks_m": {"hip_joint": 0.915, "shoulder_joint": 1.432, "eye_line": round(EYE_Z, 3),
                        "head_height_chin_to_crown": 0.252, "sole_z": 0.0},
        "meshes": results_final,
        "total_tris": total_tris,
        "bones": BONE_NAMES, "bone_count": 17, "skeleton": RIG.name,
        "vertex_color_attribute": "Col (CORNER, FLOAT_COLOR, linear RGBA)",
        "game_materials": {"character": vc_char.name, "prop": vc_prop.name},
        "prop_slot": {"node": f"{CAP}_Pistol", "hand_bone": "handR", "hideable": True,
                      "contents": "compact stylized pistol prop (hidden in gameplay; PC487 equips its own weapon meshes)"},
        "weight_stats": weight_stats, "deform_test": deform, "glb": info,
        "notes": [
            "Added to pc487/src/engine/player.js PLAYER_CHARACTERS via timPlayerModel.js; Christian stays the default/primary player, Tim is selectable with the PC: button / P key or ?player=tim.",
            "Sharp jawline is built into the analytic head surface (gonial corners, hollow cheek planes, flat forward jaw, projected chin) and checked in front, 3/4 and profile renders.",
            "No textures, image maps, transparency or alpha cards; one vertex-colored opaque PBR material per mesh, COLOR_0 on both primitives.",
            "Hero renders use a temporary armature pose that is cleared before saving the high-res blend, game blend and GLB.",
        ],
        "qa": {
            "environment": "Firefox Wayland kiosk (port 9222), 1280x800, live http://127.0.0.1:5173/pc487/",
            "default_spawn": "Christian remains the default on /pc487/; roster order is Christian -> Tim -> Danny -> Benji; ?player=tim (aliases timothy/timmy) spawns Tim directly.",
            "kiosk_fps_idle": {"tim_steady": 58.61, "tim_first_instrumented_sample": 58.99, "christian": 59.09, "danny": 60.18, "benji": 59.38,
                                "note": "final-build kiosk run; Tim steady-state measured 58.6-60.3 fps across runs, matching the other PCs (~59-60 fps)"},
            "draw_calls_per_frame_same_view": {"tim_steady": 35, "christian": 35, "danny": 35.2, "benji": 35,
                                                "note": "35 steady-state draw calls for Tim at the same idle view as the other PCs; the initial Tim load sample averaged 43.9 (39-47) while the page/world was still warming up, then settled to 35."},
            "normal_load_console": {"errors": 0, "warnings": 0},
            "fallback_test": "corrupt tim_player.glb on ?player=tim -> loader warning, automatic fallback to christian_glb (17 bones, enabled)",
            "verified_states": ["spawn as Tim via ?player=tim at ~1.97 m, soles on ground", "idle front/back/side", "pistol idle hangs down + aim + fire (shotsFired +1)",
                                 "crouch/uncrouch with hips drop (hips y 0.663, feet near ground)", "walk/run/jump/landing", "stick/rock/AK/pistol mounts in right hand",
                                 "first-person hide/viewmodel/restore", "cutscene lying + dazed poses", "death overlay then respawn at origin (0,1,0), health 100, model intact",
                                 "vehicle teleport -> E enter hides character -> E exit restores character", "live switcher Tim -> Christian -> Danny -> Benji -> Tim"],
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
