#!/usr/bin/env python3
"""
Builds the three HAVEN cars as smooth, bevelled, PBR meshes in Blender and
exports them as GLB for the Three.js scene.

Run with either:
  python3 blender/build_cars.py                 (bpy installed via pip)
  blender --background --python blender/build_cars.py
  python3 blender/build_cars.py -- --render     (also Cycles studio renders)

All dimensions come from `blender/car-spec.json`, generated from the TS
source of truth (`src/lib/3d/car.ts`) by `scripts/export-blender-spec.ts`.
If the numbers change there, they change here - nothing is re-declared.

Coordinate convention (matches the TS parts space exactly):
  spec x = lateral, spec y = height, spec z = length with the nose at +z.
Blender is (x, -z, y) internally; the glTF exporter then emits Y-up glTF
with the nose at +z, so a GLB car drops into a plot with no rotation.

Materials are named in English and the paint is WHITE on purpose: the
Three.js side tints it per plot (Rosso Corsa / Grigio Titanio / Blu Tour de
France from materials.ts), so one GLB serves all three colours.
"""

import json
import math
import os
import sys
import time

import bpy
import bmesh
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SPEC_PATH = os.path.join(HERE, "car-spec.json")
MODEL_DIR = os.path.join(ROOT, "public", "models")
RENDER_DIR = os.path.join(ROOT, "docs", "blender")
FILE_NAMES = {
    "roma": "ferrari-roma.glb",
    "12cilindri": "ferrari-12cilindri.glb",
    "purosangue": "ferrari-purosangue.glb",
}


def S(x, y, z):
    """TS spec space (x lateral, y up, z length, nose +z) -> Blender."""
    return Vector((x, -z, y))


def srgb(hex_color):
    h = hex_color.lstrip("#")
    vals = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]

    def lin(v):
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4

    return tuple(lin(v) for v in vals)


def interp(stations, z, key):
    """Linear interpolation of a station field at length position z."""
    pts = sorted(stations, key=lambda s: s["z"])
    if z <= pts[0]["z"]:
        return pts[0][key]
    if z >= pts[-1]["z"]:
        return pts[-1][key]
    for a, b in zip(pts, pts[1:]):
        if a["z"] <= z <= b["z"]:
            t = 0.0 if b["z"] == a["z"] else (z - a["z"]) / (b["z"] - a["z"])
            return a[key] + (b[key] - a[key]) * t
    return pts[-1][key]


def make_materials():
    def mat(name, color, roughness=0.4, metallic=0.0, coat=0.0, coat_rough=0.1,
            emission=None, emission_strength=0.0):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        bsdf = m.node_tree.nodes["Principled BSDF"]
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat
            bsdf.inputs["Coat Roughness"].default_value = coat_rough
        if emission is not None and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
        return m

    return {
        # White base: tinted in Three per plot paint index.
        "carPaint": mat("carPaint", (1.0, 1.0, 1.0), roughness=0.32, metallic=0.15,
                        coat=1.0, coat_rough=0.06),
        "carGlass": mat("carGlass", srgb("#0e1418"), roughness=0.06, metallic=0.72),
        "tyre": mat("tyre", srgb("#0b0b0b"), roughness=0.92),
        "rim": mat("rim", srgb("#c9cacd"), roughness=0.32, metallic=1.0),
        "chrome": mat("chrome", srgb("#d9d9d9"), roughness=0.18, metallic=1.0),
        "trimBlack": mat("trimBlack", srgb("#111214"), roughness=0.58, metallic=0.25),
        "lightFront": mat("lightFront", srgb("#dfe8ee"), roughness=0.25,
                          emission=srgb("#cfe6ff"), emission_strength=1.1),
        "lightRear": mat("lightRear", srgb("#38060a"), roughness=0.3,
                         emission=srgb("#ff2020"), emission_strength=0.85),
        "plate": mat("plate", srgb("#e8e8e6"), roughness=0.5),
        "grilleBlack": mat("grilleBlack", srgb("#0a0a0b"), roughness=0.92, metallic=0.0),
    }


def mesh_obj(name, verts, faces, material, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.update()
    if material:
        me.materials.append(material)
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    return ob


def recalc_normals(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def bake_modifiers(obj):
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    evaluated = obj.evaluated_get(dg)
    tmp = evaluated.to_mesh()
    new_mesh = tmp.copy()
    evaluated.to_mesh_clear()
    old = obj.data
    obj.modifiers.clear()
    obj.data = new_mesh
    obj.data.update()
    if old and old is not new_mesh and old.users == 0:
        bpy.data.meshes.remove(old)


def subsurf(obj, level):
    mod = obj.modifiers.new("subsurf", "SUBSURF")
    mod.levels = level
    mod.render_levels = level
    bake_modifiers(obj)


def bevel(obj, width, segments=2):
    mod = obj.modifiers.new("bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    bake_modifiers(obj)


def join_objects(objs, name):
    """Join objects (all already in world coordinates) into objs[0]."""
    objs = [o for o in objs if o]
    if not objs:
        return None
    if len(objs) == 1:
        objs[0].name = name
        return objs[0]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    print(f"  join {name}: {len(objs)} objects")
    bpy.ops.object.join()
    objs[0].name = name
    return objs[0]


def delete_object(obj):
    me = obj.data if obj.type == "MESH" else None
    bpy.data.objects.remove(obj, do_unlink=True)
    if me and me.users == 0:
        bpy.data.meshes.remove(me)


def box(name, center_b, size_b, material, bevel_w=0.0):
    """Axis-aligned box in Blender coords. size_b = (dx, dy, dz)."""
    cx, cy, cz = center_b
    hx, hy, hz = size_b[0] / 2, size_b[1] / 2, size_b[2] / 2
    verts = [
        (cx - hx, cy - hy, cz - hz), (cx + hx, cy - hy, cz - hz),
        (cx + hx, cy + hy, cz - hz), (cx - hx, cy + hy, cz - hz),
        (cx - hx, cy - hy, cz + hz), (cx + hx, cy - hy, cz + hz),
        (cx + hx, cy + hy, cz + hz), (cx - hx, cy + hy, cz + hz),
    ]
    faces = [
        (0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4),
        (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7),
    ]
    ob = mesh_obj(name, verts, faces, material, smooth=False)
    if bevel_w:
        bevel(ob, bevel_w)
        for p in ob.data.polygons:
            p.use_smooth = True
    return ob


def box_spec(name, center, size, material, bevel_w=0.01):
    """Box given in TS spec space: center (x, height, z), size (w, h, len)."""
    return box(name, S(*center), (size[0], size[2], size[1]), material, bevel_w)


def cyl_x(name, center_b, radius, depth, material, segments=28):
    cx, cy, cz = center_b
    verts, faces = [], []
    for sx in (-depth / 2, depth / 2):
        for i in range(segments):
            a = 2 * math.pi * i / segments
            verts.append((cx + sx, cy + radius * math.cos(a), cz + radius * math.sin(a)))
    ring = segments
    for i in range(segments):
        j = (i + 1) % segments
        faces.append((i, j, j + ring, i + ring))
    c0 = len(verts); verts.append((cx - depth / 2, cy, cz))
    c1 = len(verts); verts.append((cx + depth / 2, cy, cz))
    for i in range(segments):
        j = (i + 1) % segments
        faces.append((c0, j, i))
        faces.append((c1, i + ring, j + ring))
    return mesh_obj(name, verts, faces, material)


def cyl_y(name, center_b, radius, depth, material, segments=24):
    cx, cy, cz = center_b
    verts, faces = [], []
    for sy in (-depth / 2, depth / 2):
        for i in range(segments):
            a = 2 * math.pi * i / segments
            verts.append((cx + radius * math.cos(a), cy + sy, cz + radius * math.sin(a)))
    ring = segments
    for i in range(segments):
        j = (i + 1) % segments
        faces.append((i, ring + i, ring + j, j))
    c0 = len(verts); verts.append((cx, cy - depth / 2, cz))
    c1 = len(verts); verts.append((cx, cy + depth / 2, cz))
    for i in range(segments):
        j = (i + 1) % segments
        faces.append((c0, j, i))
        faces.append((c1, ring + i, ring + j))
    return mesh_obj(name, verts, faces, material)


def ellipse_disc_y(name, center_b, rx, rz, depth, material, segments=28):
    cx, cy, cz = center_b
    verts, faces = [], []
    for sy in (-depth / 2, depth / 2):
        for i in range(segments):
            a = 2 * math.pi * i / segments
            verts.append((cx + rx * math.cos(a), cy + sy, cz + rz * math.sin(a)))
    ring = segments
    for i in range(segments):
        j = (i + 1) % segments
        faces.append((i, ring + i, ring + j, j))
    c0 = len(verts); verts.append((cx, cy - depth / 2, cz))
    c1 = len(verts); verts.append((cx, cy + depth / 2, cz))
    for i in range(segments):
        j = (i + 1) % segments
        faces.append((c0, j, i))
        faces.append((c1, ring + i, ring + j))
    return mesh_obj(name, verts, faces, material)


def torus_x(name, center_b, major, minor, material, arc_from=None, arc_to=None,
            major_seg=40, minor_seg=12):
    """Torus whose axis is Blender X (wheel arch / tyre orientation)."""
    cx, cy, cz = center_b
    verts, faces = [], []
    idx = {}
    closed = arc_from is None
    a0 = 0.0 if closed else arc_from
    a1 = 2 * math.pi if closed else arc_to
    steps = major_seg if closed else max(8, int(major_seg * (a1 - a0) / (2 * math.pi)))
    count = steps if closed else steps + 1
    for i in range(count):
        a = a0 + (a1 - a0) * (i / steps if not closed else i / steps)
        radial = Vector((0, math.cos(a), math.sin(a)))
        tube_c = Vector((cx, cy, cz)) + radial * major
        for j in range(minor_seg):
            b = 2 * math.pi * j / minor_seg
            off = radial * (minor * math.cos(b)) + Vector((minor * math.sin(b), 0, 0))
            idx[(i, j)] = len(verts)
            verts.append(tuple(tube_c + off))
    for i in range(count):
        i2 = (i + 1) % count if closed else i + 1
        if not closed and i2 >= count:
            break
        for j in range(minor_seg):
            j2 = (j + 1) % minor_seg
            faces.append((idx[(i, j)], idx[(i2, j)], idx[(i2, j2)], idx[(i, j2)]))
    ob = mesh_obj(name, verts, faces, material)
    recalc_normals(ob)
    return ob


def loft(name, stations_z, rings, material, level=2):
    """rings: list per station of (x, height) spec-space points."""
    verts = []
    for z, ring in zip(stations_z, rings):
        for (x, h) in ring:
            verts.append(S(x, h, z))
    faces = []
    counts = [len(r) for r in rings]
    assert len(set(counts)) == 1, f"{name}: ring sizes differ {counts}"
    n = counts[0]
    for s in range(len(rings) - 1):
        base, nxt = s * n, (s + 1) * n
        for j in range(n):
            j2 = (j + 1) % n
            faces.append((base + j, base + j2, nxt + j2, nxt + j))
    for s, flip in ((0, True), (len(rings) - 1, False)):
        base = s * n
        ch = sum(h for _, h in rings[s]) / n
        verts.append(S(0, ch, stations_z[s]))
        ci = len(verts) - 1
        for j in range(n):
            j2 = (j + 1) % n
            faces.append((ci, base + j2, base + j) if flip else (ci, base + j, base + j2))
    ob = mesh_obj(name, verts, faces, material)
    recalc_normals(ob)
    subsurf(ob, level)
    recalc_normals(ob)
    return ob


def body_ring(st, inflate=1.005):
    hw, b, t = st["halfWidth"] * inflate, st["bottom"], st["top"]
    pts = []
    for u in (-1, -0.78, -0.55, -0.3, 0, 0.3, 0.55, 0.78, 1):
        pts.append((u * hw * 0.985, t + 0.012 * (1 - u * u)))
    pts.append((hw, t - (t - b) * 0.28))
    pts.append((hw * 0.998, b + (t - b) * 0.52))
    pts.append((hw * 0.95, b + 0.055))
    pts.append((hw * 0.8, b))
    pts.append((hw * 0.4, b))
    pts.append((0, b - 0.004))
    pts.append((-hw * 0.4, b))
    pts.append((-hw * 0.8, b))
    pts.append((-hw * 0.95, b + 0.055))
    pts.append((-hw * 0.998, b + (t - b) * 0.52))
    pts.append((-hw, t - (t - b) * 0.28))
    return pts


def glass_ring(st, inflate=1.005):
    hw = st["halfWidth"] * inflate
    thw = st["topHalfWidth"] * inflate
    b, t = st["bottom"], st["top"]
    pts = []
    for u in (-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1):
        pts.append((u * thw, t - (t - b) * 0.30 * (abs(u) ** 2.5)))
    pts.append((hw, b + (t - b) * 0.32))
    pts.append((hw, b + 0.015))
    pts.append((hw * 0.7, b + 0.004))
    pts.append((0, b + 0.001))
    pts.append((-hw * 0.7, b + 0.004))
    pts.append((-hw, b + 0.015))
    pts.append((-hw, b + (t - b) * 0.32))
    return pts


def phantom(ring, z, outward, scale=0.8):
    ch = sum(h for _, h in ring) / len(ring)
    shrunk = [(x * scale, ch + (h - ch) * scale) for (x, h) in ring]
    return z + outward, shrunk


def body_stations(spec):
    sts = sorted(spec["body"], key=lambda s: -s["z"])
    rings = [body_ring(s) for s in sts]
    zs = [s["z"] for s in sts]
    pz, pr = phantom(rings[0], zs[0], 0.0, scale=0.85)
    rz, rr = phantom(rings[-1], zs[-1], 0.0, scale=0.85)
    return [pz] + zs + [rz], [pr] + rings + [rr]


def cabin_stations(spec):
    sts = sorted(spec["cabin"], key=lambda s: -s["z"])
    rings = [glass_ring(s) for s in sts]
    zs = [s["z"] for s in sts]
    pz, pr = phantom(rings[0], zs[0], 0.0, scale=0.88)
    rz, rr = phantom(rings[-1], zs[-1], 0.0, scale=0.88)
    return [pz] + zs + [rz], [pr] + rings + [rr]


def roof_panel(spec, mats):
    sts = sorted(spec["cabin"], key=lambda s: -s["z"])[1:-1]
    us = (-0.86, -0.43, 0, 0.43, 0.86)
    verts, faces = [], []
    for st in sts:
        b, t = st["bottom"], st["top"]
        for u in us:
            x = u * st["topHalfWidth"] * 0.99
            h = t - (t - b) * 0.30 * (abs(u) ** 2.5) + 0.014
            verts.append(S(x, h, st["z"]))
    n = len(us)
    for s in range(len(sts) - 1):
        for j in range(n - 1):
            a = s * n + j
            faces.append((a, a + 1, a + 1 + n, a + n))
    ob = mesh_obj("roof", verts, faces, mats["carPaint"], smooth=True)
    recalc_normals(ob)
    mod = ob.modifiers.new("solidify", "SOLIDIFY")
    mod.thickness = 0.012
    bake_modifiers(ob)
    subsurf(ob, 1)
    return ob


def build_wheel(parts, mats, spec, sign_x, axle_z, radius, tyre_w):
    hw_axle = interp(spec["body"], axle_z, "halfWidth")
    cx = sign_x * (hw_axle - tyre_w / 2 + 0.012)
    centre_b = Vector((cx, -axle_z, radius))
    x_out = abs(cx) + tyre_w / 2

    tube = tyre_w * 0.46
    parts["tyre"].append(torus_x("tyre", centre_b, radius - tube, tube, mats["tyre"],
                                 major_seg=48, minor_seg=16))

    rim_cx = sign_x * (x_out - 0.035)
    parts["rim"].append(cyl_x("rim", (rim_cx - sign_x * 0.032, centre_b.y, centre_b.z),
                              radius * 0.60, 0.018, mats["rim"]))
    parts["rim"].append(cyl_x("hub", (rim_cx + sign_x * 0.002, centre_b.y, centre_b.z),
                              radius * 0.17, 0.03, mats["rim"]))
    spoke_len = radius * 0.52
    for k in range(5):
        a = math.radians(k * 72 + 18)
        sc = Vector((rim_cx, centre_b.y, centre_b.z + spoke_len * 0.52))
        size = (0.02, radius * 0.16, spoke_len)
        cx0, cy0, cz0 = sc
        hx, hy, hz = size[0] / 2, size[1] / 2, size[2] / 2
        verts = [
            (cx0 - hx, cy0 - hy, cz0 - hz), (cx0 + hx, cy0 - hy, cz0 - hz),
            (cx0 + hx, cy0 + hy, cz0 - hz), (cx0 - hx, cy0 + hy, cz0 - hz),
            (cx0 - hx, cy0 - hy, cz0 + hz), (cx0 + hx, cy0 - hy, cz0 + hz),
            (cx0 + hx, cy0 + hy, cz0 + hz), (cx0 - hx, cy0 + hy, cz0 + hz),
        ]
        rot = Matrix.Rotation(a, 4, "X")
        verts = [tuple(centre_b + rot @ (Vector(v) - centre_b)) for v in verts]
        faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        parts["rim"].append(mesh_obj("spoke", verts, faces, mats["rim"], smooth=False))
    parts["trimBlack"].append(cyl_x("innerdisc", (sign_x * (x_out - 0.045),
                                                  centre_b.y, centre_b.z),
                                    radius * 0.595, 0.01, mats["trimBlack"]))


def arch_trim(parts, mats, spec, sign_x, axle_z, radius, paint_key):
    hw_axle = interp(spec["body"], axle_z, "halfWidth")
    cx = sign_x * (hw_axle - 0.014)
    centre_b = Vector((cx, -axle_z, radius))
    a0 = math.radians(5)
    a1 = math.radians(175)
    mat = mats["carPaint"] if paint_key == "carPaint" else mats["trimBlack"]
    parts[paint_key].append(torus_x("arch", centre_b, radius + 0.018, 0.021,
                                    mat, arc_from=a0, arc_to=a1, major_seg=36, minor_seg=10))


def build_model(model, spec, mats):
    L, W, H = spec["length"], spec["width"], spec["height"]
    front_z, rear_z = L / 2, -L / 2
    parts = {"carPaint": [], "trimBlack": [], "rim": [], "tyre": [],
             "lightFront": [], "lightRear": [], "plate": []}

    zs, rings = body_stations(spec)
    body = loft("body", zs, rings, mats["carPaint"], level=2)
    parts["carPaint"].append(body)
    zs, rings = cabin_stations(spec)
    glass = loft("glasshouse", zs, rings, mats["carGlass"], level=2)
    parts["carPaint"].append(roof_panel(spec, mats))

    wb = spec["wheelbase"]
    arch_key = "trimBlack" if spec["archCladding"] else "carPaint"
    for sx in (-1, 1):
        build_wheel(parts, mats, spec, sx, wb / 2, spec["wheelRadius"], spec["tyreWidth"])
        build_wheel(parts, mats, spec, sx, -wb / 2, spec["rearWheelRadius"], spec["rearTyreWidth"])
        arch_trim(parts, mats, spec, sx, wb / 2, spec["wheelRadius"], arch_key)
        arch_trim(parts, mats, spec, sx, -wb / 2, spec["rearWheelRadius"], arch_key)

    front_top = interp(spec["body"], front_z - 0.05, "top")
    if spec["nose"] == "shark":
        parts["trimBlack"].append(ellipse_disc_y(
            "grille", S(0, 0.46, front_z - 0.02), 0.55, 0.085, 0.05, mats["grilleBlack"]))
        for bx in (-0.387, -0.129, 0.129, 0.387):
            parts["carPaint"].append(box_spec("blade", (bx, 0.463, front_z - 0.005),
                                              (0.028, 0.13, 0.03), mats["carPaint"], 0.004))
        lamp_y = front_top - 0.07
        for sx in (-1, 1):
            parts["trimBlack"].append(box_spec("lamp", (sx * 0.46, lamp_y, front_z - 0.03),
                                               (0.42, 0.046, 0.06), mats["trimBlack"], 0.01))
        parts["lightFront"].append(box_spec("drl", (0, lamp_y - 0.02, front_z - 0.02),
                                            (1.25, 0.018, 0.03), mats["lightFront"], 0.004))
    elif spec["nose"] == "visor":
        parts["trimBlack"].append(box_spec("visor", (0, front_top - 0.065, front_z - 0.04),
                                           (1.28, 0.13, 0.07), mats["trimBlack"], 0.015))
        parts["lightFront"].append(box_spec("visorLED", (0, front_top - 0.05, front_z - 0.01),
                                            (1.18, 0.022, 0.02), mats["lightFront"], 0.004))
        parts["trimBlack"].append(box_spec("intake", (0, 0.34, front_z - 0.02),
                                           (0.95, 0.13, 0.06), mats["trimBlack"], 0.012))
        for sx in (-1, 1):
            parts["lightFront"].append(box_spec("drl", (sx * 0.47, 0.5, front_z - 0.025),
                                                (0.3, 0.025, 0.03), mats["lightFront"], 0.005))
    else:  # slit (Purosangue)
        parts["trimBlack"].append(box_spec("grille", (0, 0.52, front_z - 0.02),
                                           (1.02, 0.1, 0.05), mats["grilleBlack"], 0.012))
        lamp_y = front_top - 0.05
        for sx in (-1, 1):
            parts["trimBlack"].append(box_spec("lamp", (sx * 0.50, lamp_y, front_z - 0.045),
                                               (0.46, 0.05, 0.06), mats["trimBlack"], 0.01))
            parts["lightFront"].append(box_spec("drl", (sx * 0.50, lamp_y - 0.01, front_z - 0.02),
                                                (0.42, 0.018, 0.025), mats["lightFront"], 0.004))

    parts["trimBlack"].append(box_spec(
        "splitter",
        (0, interp(spec["body"], front_z - 0.15, "bottom") + 0.045, front_z - 0.15),
        (1.42, 0.04, 0.12), mats["trimBlack"], 0.01))
    parts["trimBlack"].append(box_spec("diffuser", (0, 0.38, rear_z + 0.04),
                                       (1.15, 0.12, 0.12), mats["trimBlack"], 0.012))

    rear_top = interp(spec["body"], rear_z + 0.05, "top")
    parts["trimBlack"].append(box_spec("lightbar", (0, rear_top - 0.14, rear_z + 0.035),
                                       (1.32, 0.075, 0.05), mats["trimBlack"], 0.012))
    parts["lightRear"].append(box_spec("rearLED", (0, rear_top - 0.14, rear_z - 0.005),
                                       (1.2, 0.022, 0.02), mats["lightRear"], 0.004))
    parts["plate"].append(box_spec("plate", (0, rear_top - 0.34, rear_z - 0.015),
                                   (0.36, 0.09, 0.02), mats["plate"], 0.004))
    if model == "purosangue":
        cz = sorted(spec["cabin"], key=lambda s: s["z"])[0]
        parts["carPaint"].append(box_spec("spoiler", (0, cz["top"] + 0.015, cz["z"] + 0.09),
                                          (1.05, 0.035, 0.16), mats["carPaint"], 0.008))
    else:
        parts["carPaint"].append(box_spec("spoiler", (0, rear_top + 0.012, rear_z + 0.11),
                                          (1.17, 0.022, 0.1), mats["carPaint"], 0.006))

    # Exhausts match the TS placement: centred pairs, tips flush with the tail.
    ex_y = interp(spec["body"], rear_z + 0.05, "bottom") + 0.14
    ex_xs = (-0.359, -0.234, 0.234, 0.359) if spec["exhausts"] == 4 else (-0.3, 0.3)
    for ex in ex_xs:
        parts["rim"].append(cyl_y("exhaust", S(ex, ex_y, rear_z + 0.06), 0.021, 0.09, mats["chrome"], 16))

    belt = spec["belt"]
    mz = 0.55
    for sx in (-1, 1):
        # Mirror heads sit just outside body width, as in the TS parts
        # (head centre ~W/2 + 0.055 there); stalks bridge shoulder to head.
        parts["carPaint"].append(box_spec("mirror", (sx * (W / 2 + 0.02), belt + 0.045, mz),
                                          (0.17, 0.07, 0.09), mats["carPaint"], 0.012))
        parts["trimBlack"].append(box_spec("stalk", (sx * (W / 2 - 0.07), belt + 0.02, mz),
                                           (0.26, 0.035, 0.035), mats["trimBlack"], 0.006))

    root = bpy.data.objects.new(f"car_{model}", None)
    bpy.context.collection.objects.link(root)
    joined = {}
    for key, objs in parts.items():
        if key == "carPaint":
            continue
        j = join_objects(objs, key)
        if j:
            joined[key] = j
    joined["body"] = join_objects(parts["carPaint"], "body")
    for name, ob in list(joined.items()) + [("glasshouse", glass)]:
        ob.name = name
        ob.data.name = name
        ob.parent = root

    def bounds_of(objs):
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        dg.update()
        mins = Vector((1e9, 1e9, 1e9)); maxs = Vector((-1e9, -1e9, -1e9))
        for ob in objs:
            for v in ob.evaluated_get(dg).data.vertices:
                w = ob.matrix_world @ v.co
                mins = Vector(map(min, mins, w)); maxs = Vector(map(max, maxs, w))
        return mins, maxs

    bodywork = [joined["body"], glass]
    bmin, bmax = bounds_of(bodywork)
    bsize = bmax - bmin
    all_objs = [o for o in bpy.context.scene.objects if o.type == "MESH" and o.parent == root]
    amin, amax = bounds_of(all_objs)
    print(f"[{model}] bodywork (w x len x h) = {bsize.x:.3f} x {bsize.y:.3f} x {bsize.z:.3f}  "
          f"spec = {W:.3f} x {L:.3f} x {H:.3f}")
    print(f"[{model}] overall  (w x len x h) = {amax.x - amin.x:.3f} x {amax.y - amin.y:.3f} x {amax.z - amin.z:.3f}  "
          f"zmin={amin.z:.3f} (mirrors protrude past body width, as in the TS parts)")
    assert W - 0.04 < bsize.x < W + 0.23, f"{model} bodywork width off: {bsize.x} vs {W} (upper allowance = mirrors)"
    assert abs(bsize.y - L) < 0.04, f"{model} bodywork length off: {bsize.y} vs {L}"
    assert abs(bmax.z - H) < 0.04, f"{model} bodywork height off: {bmax.z} vs {H}"
    assert amax.y - amin.y < L + 0.085, f"{model} overall length excessive"
    assert amax.x - amin.x < W + 0.23, f"{model} overall width excessive (mirrors may protrude)"
    assert amin.z > -0.02, f"{model} below ground: {amin.z}"
    return root


def export_model(model, root):
    os.makedirs(MODEL_DIR, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    root.select_set(True)
    for ch in root.children:
        ch.select_set(True)
    path = os.path.join(MODEL_DIR, FILE_NAMES[model])
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB",
                              use_selection=True, export_apply=True,
                              export_materials="EXPORT",
                              export_draco_mesh_compression_enable=False)
    print(f"[{model}] exported {path} ({os.path.getsize(path) / 1024:.0f} KB)")
    return path


def delete_root(root):
    for ch in list(root.children):
        delete_object(ch)
    delete_object(root)


def look_at(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def studio():
    scene = bpy.context.scene
    wm = scene.world or bpy.data.worlds.new("studio-world")
    wm.use_nodes = True
    bg = wm.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.055, 0.058, 0.065, 1.0)
    bg.inputs[1].default_value = 0.5
    scene.world = wm

    gm = bpy.data.materials.new("studioGround")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*srgb("#34373b"), 1)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.95
    bpy.ops.mesh.primitive_circle_add(vertices=48, radius=30, fill_type="NGON", location=(0, 0, 0))
    ground = bpy.context.active_object
    ground.name = "studio-ground"
    ground.data.materials.append(gm)

    def area(name, loc, energy, size):
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy = energy
        ld.shape = "RECTANGLE"
        ld.size = size
        ld.size_y = size * 0.6
        ob = bpy.data.objects.new(name, ld)
        bpy.context.collection.objects.link(ob)
        ob.location = loc
        look_at(ob, (0, 0, 0.5))
        return ob

    area("key", (5.5, -6.0, 7.0), 620, 7)
    area("rim", (-6.5, 5.5, 4.5), 600, 6)
    area("fill", (-5.5, -3.5, 2.6), 320, 5)

    cam_data = bpy.data.cameras.new("cam")
    cam_data.lens = 42
    cam = bpy.data.objects.new("cam", cam_data)
    bpy.context.collection.objects.link(cam)
    cam.location = (6.4, -7.6, 2.0)
    look_at(cam, (0, 0, 0.5))
    scene.camera = cam

    scene.render.engine = "CYCLES"
    scene.cycles.samples = 32
    scene.cycles.use_denoising = True
    scene.cycles.device = "CPU"
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
    scene.render.resolution_percentage = 100
    return ground, cam


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    do_render = "--render" in argv
    only = None
    if "--model" in argv:
        only = argv[argv.index("--model") + 1]

    with open(SPEC_PATH) as f:
        specs = json.load(f)

    for ob in list(bpy.data.objects):
        delete_object(ob)
    for m in list(bpy.data.meshes):
        if m.users == 0:
            bpy.data.meshes.remove(m)

    mats = make_materials()
    models = [only] if only else list(specs.keys())
    os.makedirs(MODEL_DIR, exist_ok=True)
    cam = None
    if do_render:
        os.makedirs(RENDER_DIR, exist_ok=True)
        _, cam = studio()

    paint_srgb = {"roma": "#8f1216", "12cilindri": "#8d9094", "purosangue": "#1d3050"}
    for model in models:
        t0 = time.time()
        root = build_model(model, specs[model], mats)
        export_model(model, root)
        if do_render:
            bsdf = mats["carPaint"].node_tree.nodes["Principled BSDF"]
            bsdf.inputs["Base Color"].default_value = (*srgb(paint_srgb[model]), 1.0)
            scene = bpy.context.scene
            scene.render.filepath = os.path.join(RENDER_DIR, f"{model}-studio.png")
            bpy.ops.render.render(write_still=True)
            cam.location = (-6.4, 7.6, 2.1)
            look_at(cam, (0, 0, 0.5))
            scene.render.filepath = os.path.join(RENDER_DIR, f"{model}-rear.png")
            bpy.ops.render.render(write_still=True)
            cam.location = (6.4, -7.6, 2.0)
            look_at(cam, (0, 0, 0.5))
            print(f"[{model}] rendered in {time.time() - t0:.1f}s")
            bsdf.inputs["Base Color"].default_value = (1, 1, 1, 1)
        delete_root(root)
        # purge orphan mesh datablocks left by joins so the next model
        # keeps clean names (body, not body.001)
        for orphan in list(bpy.data.meshes):
            if orphan.users == 0:
                bpy.data.meshes.remove(orphan)
        print(f"[{model}] done in {time.time() - t0:.1f}s")
    print("BUILD_CARS OK")


if __name__ == "__main__":
    main()
