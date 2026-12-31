"""Generate tileable PBR texture sets for the HAVEN materials, headless.

    LD_LIBRARY_PATH=~/xb-stubs python3 blender/build_textures.py

For every material in SETS this builds a procedural node tree in Blender,
renders its albedo / roughness / height taps off a UV plane (Cycles, emissive
output, 1024²), makes each tap seamless with an offset cross-blend, derives
the normal map from the height with a wrapped Sobel, and writes:

    public/textures/<name>-albedo.jpg        (sRGB)
    public/textures/<name>-normal.png        (Non-Color, OpenGL convention)
    public/textures/<name>-roughness.png     (Non-Color, green = roughness)

Albedo averages are authored around the flat colours the materials had
before (materials.ts), so swapping the maps in keeps the palette; per-material
tints in materials.ts re-derive the variants that shared one canvas map
(lawn/pitch/park, courtClay, deck, timberDark, interior oak/walnut).

Finally renders docs/blender/materials-studio.png — plaster, timber, stone
and concrete boxes under a sun — as visual evidence that the maps read right.
"""

import bpy  # noqa: E402  (must come before bmesh/mathutils; headless stubs)

import math
import os
import sys
from mathutils import Vector

import numpy as np  # noqa: E402

SIZE = 1024
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(REPO, "public", "textures")
EVIDENCE = os.path.join(REPO, "docs", "blender", "materials-studio.png")


# --------------------------------------------------------------------------
# small helpers
# --------------------------------------------------------------------------

def srgb(hex_color):
    """'#rrggbb' -> linear RGBA tuple for node colour inputs."""
    h = hex_color.lstrip("#")
    vals = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]

    def to_lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (to_lin(vals[0]), to_lin(vals[1]), to_lin(vals[2]), 1.0)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 4
    scene.cycles.use_denoising = False
    scene.render.resolution_x = SIZE
    scene.render.resolution_y = SIZE
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    return scene


def set_input(node, name, value):
    if name in node.inputs:
        node.inputs[name].default_value = value


def link(tree, from_socket, to_socket):
    tree.links.new(from_socket, to_socket)


def tap_tree():
    """Material with an Emission tap node the passes can be wired through."""
    mat = bpy.data.materials.new("tap")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    nodes.clear()
    out = nodes.new("ShaderNodeOutputMaterial")
    out.location = (600, 0)
    emit = nodes.new("ShaderNodeEmission")
    emit.location = (400, 0)
    emit.inputs["Strength"].default_value = 1.0
    link(mat.node_tree, emit.outputs["Emission"], out.inputs["Surface"])
    return mat, nodes, emit


def uv_mapping(nodes, scale=(1.0, 1.0, 1.0)):
    tex = nodes.new("ShaderNodeTexCoord")
    tex.location = (-900, 0)
    mapping = nodes.new("ShaderNodeMapping")
    mapping.location = (-720, 0)
    mapping.inputs["Scale"].default_value = scale
    link(nodes.id_data, tex.outputs["UV"], mapping.inputs["Vector"])
    return mapping.outputs["Vector"]


def noise(nodes, vector, scale, detail=5.0, roughness=0.7, distortion=0.0, x=-520, y=0):
    node = nodes.new("ShaderNodeTexNoise")
    node.location = (x, y)
    set_input(node, "Scale", scale)
    set_input(node, "Detail", detail)
    set_input(node, "Detail Roughness", roughness)
    set_input(node, "Distortion", distortion)
    link(nodes.id_data, vector, node.inputs["Vector"])
    return node


def voronoi(nodes, vector, scale, feature="F1", randomness=1.0, x=-520, y=0):
    node = nodes.new("ShaderNodeTexVoronoi")
    node.location = (x, y)
    node.feature = feature
    set_input(node, "Scale", scale)
    set_input(node, "Randomness", randomness)
    link(nodes.id_data, vector, node.inputs["Vector"])
    return node


def ramp(nodes, fac_socket, stops, x=-160, y=0):
    """stops: list of (position, '#rrggbb')."""
    node = nodes.new("ShaderNodeValToRGB")
    node.location = (x, y)
    elements = node.color_ramp.elements
    elements[0].position = stops[0][0]
    elements[0].color = srgb(stops[0][1])
    elements[1].position = stops[-1][0]
    elements[1].color = srgb(stops[-1][1])
    for pos, color in stops[1:-1]:
        element = elements.new(pos)
        element.color = srgb(color)
    if fac_socket is not None:
        link(nodes.id_data, fac_socket, node.inputs["Fac"])
    return node



def sep_color(nodes, color_socket, x=0, y=0):
    """Separate Color node; input is 'Color' in 4.x ('Image' pre-4.0)."""
    sep = nodes.new("ShaderNodeSeparateColor")
    sep.location = (x, y)
    target = sep.inputs["Color"] if "Color" in sep.inputs else sep.inputs["Image"]
    link(nodes.id_data, color_socket, target)
    return sep


def gray_ramp(nodes, fac_socket, stops, x=-160, y=0):
    """Ramp whose red channel is used as a float (mix factors, masks)."""
    node = ramp(nodes, fac_socket, stops, x, y)
    sep = sep_color(nodes, node.outputs["Color"], x + 180, y)
    return sep.outputs["Red"]


def mix_rgb(nodes, color1, color2, factor, blend_type="MIX", x=60, y=0):
    node = nodes.new("ShaderNodeMixRGB")
    node.location = (x, y)
    node.blend_type = blend_type
    if hasattr(factor, "name"):  # a socket, not a float
        link(nodes.id_data, factor, node.inputs["Fac"])
    else:
        node.inputs["Fac"].default_value = factor
    if hasattr(color1, "name"):
        link(nodes.id_data, color1, node.inputs["Color1"])
    else:
        node.inputs["Color1"].default_value = color1
    if hasattr(color2, "name"):
        link(nodes.id_data, color2, node.inputs["Color2"])
    else:
        node.inputs["Color2"].default_value = color2
    return node


def math_node(nodes, op, a, b, x=-320, y=0):
    node = nodes.new("ShaderNodeMath")
    node.location = (x, y)
    node.operation = op
    for sock, val in ((node.inputs[0], a), (node.inputs[1], b)):
        if hasattr(val, "name"):
            link(nodes.id_data, val, sock)
        else:
            sock.default_value = val
    return node


def height_tap(nodes, fac_socket, x=140, y=-260):
    return ramp(nodes, fac_socket, [(0.0, "#000000"), (1.0, "#ffffff")], x, y).outputs["Color"]


# --------------------------------------------------------------------------
# material recipes: each returns (albedo_socket, roughness_socket, height_socket, normal_strength)
# --------------------------------------------------------------------------

def recipe_plaster(nodes, uv):
    large = noise(nodes, uv, 3.2, detail=5.0, roughness=0.75, y=160)
    fine = noise(nodes, uv, 26.0, detail=3.0, roughness=0.6, y=-40)
    base = ramp(nodes, large.outputs["Fac"],
                [(0.0, "#d8d0bc"), (0.55, "#e9e3d3"), (1.0, "#f2ecdc")], y=160)
    grain = ramp(nodes, fine.outputs["Fac"],
                 [(0.0, "#e2e2e2"), (1.0, "#ffffff")], y=-40)
    albedo = mix_rgb(nodes, base.outputs["Color"], grain.outputs["Color"], 1.0, "MULTIPLY", y=160)
    summed = math_node(nodes, "ADD",
                       math_node(nodes, "MULTIPLY", fine.outputs["Fac"], 0.65, y=-120).outputs["Value"],
                       math_node(nodes, "MULTIPLY", large.outputs["Fac"], 0.35, y=60).outputs["Value"])
    rough = ramp(nodes, large.outputs["Fac"], [(0.0, "#d6d6d6"), (1.0, "#f0f0f0")], y=-220)
    return albedo.outputs["Color"], rough.outputs["Color"], height_tap(nodes, summed.outputs["Value"]), 0.5


def recipe_timber(nodes, uv):
    wave = nodes.new("ShaderNodeTexWave")
    wave.location = (-520, 180)
    wave.wave_type = "BANDS"
    wave.bands_direction = "Y"
    wave.wave_profile = "SIN"
    set_input(wave, "Scale", 3.2)
    set_input(wave, "Distortion", 4.0)
    set_input(wave, "Detail", 5.0)
    set_input(wave, "Detail Scale", 2.0)
    link(nodes.id_data, uv, wave.inputs["Vector"])
    grain = ramp(nodes, wave.outputs["Fac"],
                 [(0.0, "#8a6845"), (0.35, "#b08a5e"), (0.6, "#9c7850"),
                  (0.8, "#c09c70"), (1.0, "#84603c")], y=180)
    streak_coords = uv_mapping(nodes, (3.0, 26.0, 1.0))
    streaks = noise(nodes, streak_coords, 2.0, detail=3.0, y=-60)
    streak_mask = ramp(nodes, streaks.outputs["Fac"],
                       [(0.5, "#ffffff"), (0.78, "#8f8071")], y=-60)
    albedo = mix_rgb(nodes, grain.outputs["Color"], streak_mask.outputs["Color"], 1.0, "MULTIPLY", y=180)
    fine = noise(nodes, uv, 40.0, detail=2.0, y=-180)
    fine_mask = ramp(nodes, fine.outputs["Fac"], [(0.0, "#e4e4e4"), (1.0, "#ffffff")], y=-180)
    albedo = mix_rgb(nodes, albedo.outputs["Color"], fine_mask.outputs["Color"], 1.0, "MULTIPLY", y=60)
    summed = math_node(nodes, "ADD",
                       math_node(nodes, "MULTIPLY", wave.outputs["Fac"], 0.65, y=80).outputs["Value"],
                       math_node(nodes, "MULTIPLY", fine.outputs["Fac"], 0.35, y=-240).outputs["Value"])
    rough = ramp(nodes, streaks.outputs["Fac"], [(0.0, "#a8a8a8"), (1.0, "#cccccc")], y=-320)
    return albedo.outputs["Color"], rough.outputs["Color"], height_tap(nodes, summed.outputs["Value"]), 0.7


def recipe_stone(nodes, uv):
    edge = voronoi(nodes, uv, 7.0, "DISTANCE_TO_EDGE", 0.9, y=160)
    cell = voronoi(nodes, uv, 7.0, "F1", 0.9, y=-40)
    sep = sep_color(nodes, cell.outputs["Color"], -300, -40)
    tint = ramp(nodes, sep.outputs["Red"],
                [(0.0, "#a79c8a"), (0.5, "#cfc7b6"), (1.0, "#e6ddcb")], y=-40)
    mortar = ramp(nodes, edge.outputs["Distance"],
                  [(0.0, "#8a8172"), (0.025, "#a39a89"), (0.05, "#ffffff")], y=160)
    albedo = mix_rgb(nodes, tint.outputs["Color"], mortar.outputs["Color"], 1.0, "MULTIPLY", y=160)
    fine = noise(nodes, uv, 30.0, detail=3.0, y=-200)
    fine_mask = ramp(nodes, fine.outputs["Fac"], [(0.0, "#d8d8d8"), (1.0, "#ffffff")], y=-200)
    albedo = mix_rgb(nodes, albedo.outputs["Color"], fine_mask.outputs["Color"], 1.0, "MULTIPLY", y=40)
    domed = math_node(nodes, "MULTIPLY", edge.outputs["Distance"], 5.0, y=60)
    summed = math_node(nodes, "ADD",
                       math_node(nodes, "MULTIPLY", domed.outputs["Value"], 0.85, y=60).outputs["Value"],
                       math_node(nodes, "MULTIPLY", sep.outputs["Red"], 0.15, y=-120).outputs["Value"])
    rough = ramp(nodes, sep.outputs["Red"], [(0.0, "#e0e0e0"), (1.0, "#f7f7f7")], y=-320)
    return albedo.outputs["Color"], rough.outputs["Color"], height_tap(nodes, summed.outputs["Value"]), 1.3


def recipe_concrete(nodes, uv):
    large = noise(nodes, uv, 2.2, detail=4.0, y=170)
    fine = noise(nodes, uv, 30.0, detail=3.0, y=-30)
    base = ramp(nodes, large.outputs["Fac"],
                [(0.0, "#c2bba8"), (0.55, "#d4cec1"), (1.0, "#e4dfd0")], y=170)
    fine_mask = ramp(nodes, fine.outputs["Fac"], [(0.0, "#dbdbdb"), (1.0, "#ffffff")], y=-30)
    albedo = mix_rgb(nodes, base.outputs["Color"], fine_mask.outputs["Color"], 1.0, "MULTIPLY", y=170)
    pits = voronoi(nodes, uv, 22.0, "F1", 1.0, y=-190)
    pit_mask = ramp(nodes, pits.outputs["Distance"],
                    [(0.0, "#8f887b"), (0.012, "#a8a294"), (0.03, "#ffffff")], y=-190)
    albedo = mix_rgb(nodes, albedo.outputs["Color"], pit_mask.outputs["Color"], 1.0, "MULTIPLY", y=60)
    summed = math_node(nodes, "ADD",
                       math_node(nodes, "MULTIPLY", fine.outputs["Fac"], 0.75, y=-110).outputs["Value"],
                       math_node(nodes, "MULTIPLY", large.outputs["Fac"], 0.25, y=80).outputs["Value"])
    rough = ramp(nodes, fine.outputs["Fac"], [(0.0, "#c7c7c7"), (1.0, "#e6e6e6")], y=-320)
    return albedo.outputs["Color"], rough.outputs["Color"], height_tap(nodes, summed.outputs["Value"]), 0.6


def recipe_asphalt(nodes, uv):
    large = noise(nodes, uv, 5.0, detail=4.0, y=180)
    base = ramp(nodes, large.outputs["Fac"],
                [(0.0, "#7e7e78"), (0.5, "#8b8b86"), (1.0, "#9a9a94")], y=180)
    patches = noise(nodes, uv, 1.6, detail=3.0, y=40)
    patch_mask = ramp(nodes, patches.outputs["Fac"], [(0.0, "#c4c4c4"), (1.0, "#ffffff")], y=40)
    albedo = mix_rgb(nodes, base.outputs["Color"], patch_mask.outputs["Color"], 1.0, "MULTIPLY", y=180)
    speckle = noise(nodes, uv, 85.0, detail=1.0, roughness=0.9, y=-120)
    speckle_fac = gray_ramp(nodes, speckle.outputs["Fac"],
                            [(0.0, "#000000"), (0.72, "#000000"), (0.88, "#ffffff"), (1.0, "#ffffff")], y=-120)
    albedo = mix_rgb(nodes, albedo.outputs["Color"], srgb("#bcbcb4"), speckle_fac, "MIX", y=80)
    fine = noise(nodes, uv, 55.0, detail=2.0, y=-260)
    rough = ramp(nodes, fine.outputs["Fac"], [(0.0, "#ededed"), (1.0, "#ffffff")], y=-260)
    return albedo.outputs["Color"], rough.outputs["Color"], height_tap(nodes, fine.outputs["Fac"]), 0.35


def recipe_gravel(nodes, uv):
    cell = voronoi(nodes, uv, 13.0, "F1", 1.0, y=60)
    edge = voronoi(nodes, uv, 13.0, "DISTANCE_TO_EDGE", 1.0, y=-140)
    sep = sep_color(nodes, cell.outputs["Color"], -300, 60)
    tint = ramp(nodes, sep.outputs["Red"],
                [(0.0, "#bfb49c"), (0.4, "#ded5c0"), (0.7, "#d3c8ae"), (1.0, "#ece2cc")], y=60)
    shade = ramp(nodes, edge.outputs["Distance"],
                 [(0.0, "#8f887b"), (0.18, "#b3aa99"), (0.45, "#ffffff")], y=-140)
    albedo = mix_rgb(nodes, tint.outputs["Color"], shade.outputs["Color"], 1.0, "MULTIPLY", y=60)
    fine = noise(nodes, uv, 45.0, detail=2.0, y=-280)
    fine_mask = ramp(nodes, fine.outputs["Fac"], [(0.0, "#e2e2e2"), (1.0, "#ffffff")], y=-280)
    albedo = mix_rgb(nodes, albedo.outputs["Color"], fine_mask.outputs["Color"], 1.0, "MULTIPLY", y=-60)
    domed = math_node(nodes, "MULTIPLY", edge.outputs["Distance"], 2.4, y=-220)
    summed = math_node(nodes, "ADD",
                       math_node(nodes, "MULTIPLY", domed.outputs["Value"], 0.9, y=-220).outputs["Value"],
                       math_node(nodes, "MULTIPLY", sep.outputs["Red"], 0.1, y=-40).outputs["Value"])
    rough = ramp(nodes, sep.outputs["Red"], [(0.0, "#e6e6e6"), (1.0, "#ffffff")], y=-400)
    return albedo.outputs["Color"], rough.outputs["Color"], height_tap(nodes, summed.outputs["Value"]), 1.4


def recipe_grass(nodes, uv):
    large = noise(nodes, uv, 2.6, detail=4.0, y=170)
    base = ramp(nodes, large.outputs["Fac"],
                [(0.0, "#7c8e5e"), (0.55, "#8fa073"), (1.0, "#9fb184")], y=170)
    patch = noise(nodes, uv, 9.0, detail=3.0, y=30)
    patch_mask = ramp(nodes, patch.outputs["Fac"], [(0.0, "#dcdcdc"), (1.0, "#ffffff")], y=30)
    albedo = mix_rgb(nodes, base.outputs["Color"], patch_mask.outputs["Color"], 1.0, "MULTIPLY", y=170)
    flecks = noise(nodes, uv, 110.0, detail=1.0, roughness=0.9, y=-130)
    fleck_fac = gray_ramp(nodes, flecks.outputs["Fac"],
                          [(0.0, "#000000"), (0.74, "#000000"), (0.9, "#ffffff"), (1.0, "#ffffff")], y=-130)
    albedo = mix_rgb(nodes, albedo.outputs["Color"], srgb("#5c6e44"), fleck_fac, "MIX", y=60)
    fine = noise(nodes, uv, 48.0, detail=3.0, y=-280)
    rough = ramp(nodes, large.outputs["Fac"], [(0.0, "#f0f0f0"), (1.0, "#ffffff")], y=-280)
    return albedo.outputs["Color"], rough.outputs["Color"], height_tap(nodes, fine.outputs["Fac"]), 0.3


def recipe_pooltile(nodes, uv):
    brick = nodes.new("ShaderNodeTexBrick")
    brick.location = (-520, 120)
    set_input(brick, "Color1", srgb("#c8e8ee"))
    set_input(brick, "Color2", srgb("#93cdd8"))
    set_input(brick, "Mortar", srgb("#d9d3bf"))
    set_input(brick, "Scale", 7.0)
    set_input(brick, "Mortar Size", 0.02)
    set_input(brick, "Mortar Smooth", 0.08)
    set_input(brick, "Brick Width", 0.5)
    set_input(brick, "Row Height", 0.25)
    set_input(brick, "Offset", 0.5)
    link(nodes.id_data, uv, brick.inputs["Vector"])
    fine = noise(nodes, uv, 36.0, detail=2.0, y=-120)
    fine_mask = ramp(nodes, fine.outputs["Fac"], [(0.0, "#ececec"), (1.0, "#ffffff")], y=-120)
    albedo = mix_rgb(nodes, brick.outputs["Color"], fine_mask.outputs["Color"], 1.0, "MULTIPLY", y=120)
    height = ramp(nodes, brick.outputs["Fac"],
                  [(0.0, "#2b2b2b"), (0.35, "#8c8c8c"), (0.6, "#ffffff"), (1.0, "#ffffff")], y=-260)
    rough_base = ramp(nodes, brick.outputs["Fac"],
                      [(0.0, "#9a9a9a"), (0.5, "#4d4d4d"), (1.0, "#383838")], y=-380)
    rough = mix_rgb(nodes, rough_base.outputs["Color"], fine_mask.outputs["Color"], 1.0, "MULTIPLY", y=-200)
    return albedo.outputs["Color"], rough.outputs["Color"], height.outputs["Color"], 0.9


# Calibrated so each baked albedo averages to the flat colour the material
# had before PBR (measured post-hoc; gains are display-space multipliers).
ALBEDO_GAIN = {
    "plaster": 1.08,
    "timber": 1.22,
    "stone": 1.22,
    "concrete": 1.10,
    "asphalt": 1.12,
    "gravel": 1.65,
    "grass": 1.06,
    "pooltile": 1.03,
}

SETS = {
    "plaster": recipe_plaster,
    "timber": recipe_timber,
    "stone": recipe_stone,
    "concrete": recipe_concrete,
    "asphalt": recipe_asphalt,
    "gravel": recipe_gravel,
    "grass": recipe_grass,
    "pooltile": recipe_pooltile,
}


# --------------------------------------------------------------------------
# render passes + post-processing
# --------------------------------------------------------------------------

def setup_plane_and_camera(mat):
    bpy.ops.mesh.primitive_plane_add(size=2.0)
    plane = bpy.context.active_object
    plane.data.materials.append(mat)
    cam_data = bpy.data.cameras.new("cam")
    cam_data.type = "ORTHO"
    # Frame slightly inside the plane (1.9 < 2.0): at exactly plane width the
    # border pixels sample the plane edge/background, and the tile cross-blend
    # would drag those dark edge columns into the middle of the texture.
    cam_data.ortho_scale = 1.9
    cam = bpy.data.objects.new("cam", cam_data)
    cam.location = (0, 0, 6)
    bpy.context.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    return plane


def fresh_load(path, colorspace):
    """Load an image datablock bypassing the cache (the file changes per pass)."""
    for img in list(bpy.data.images):
        if img.filepath == path:
            bpy.data.images.remove(img)
    img = bpy.data.images.load(path)
    img.colorspace_settings.name = colorspace
    return img


def render_pass_pixels(scene, pass_name, colorspace):
    """Render one emissive tap to a temp PNG and read it back as float pixels.

    The Render Result datablock exposes no pixels headless, so the frame goes
    through the display transform (Standard view + sRGB display): the PNG
    bytes on disk are display-encoded values. Albedo is captured raw
    (Non-Color load) and saved raw again, so those bytes reach three.js
    untouched; data passes are decoded from sRGB to linear here.
    """
    tmp_path = os.path.join(OUT_DIR, f".tmp-{pass_name}.png")
    scene.render.filepath = tmp_path
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_depth = "8"
    bpy.ops.render.render(write_still=True)
    img = fresh_load(tmp_path, colorspace)
    arr = np.empty(SIZE * SIZE * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    bpy.data.images.remove(img)
    arr = arr.reshape(SIZE, SIZE, 4)[:, :, :3]
    if pass_name != "albedo":
        # Data passes: raw bytes are display-encoded; decode to linear working values.
        # (The albedo pass stays in display-encoded space end to end: assigning
        # an sRGB coloursapce after load does not decode in headless Blender,
        # probed via measured averages — Non-Color load is deterministic.)
        arr = np.where(arr <= 0.04045, arr / 12.92, ((arr + 0.055) / 1.055) ** 2.4)
    return np.ascontiguousarray(arr, dtype=np.float32)


def tile_blend(arr):
    """Make tileable with two separable offset cross-blends (x, then y).

    Blending both axes at once with max(wx, wy) leaks the rolled copy's wrap
    seam into a visible cross at the centre lines; doing the axes in sequence
    hides each seam where its own weight is 0, so the result wraps cleanly on
    both axes. Array axis 0 is v (row 0 = bottom), axis 1 is u.
    """
    def ramp1d(n):
        ax = np.linspace(-1.0, 1.0, n)
        w = np.clip((np.abs(ax) - 0.45) / 0.55, 0.0, 1.0)
        return w * w * (3.0 - 2.0 * w)

    wx = ramp1d(arr.shape[1])[None, :, None]
    out = arr * (1.0 - wx) + np.roll(arr, SIZE // 2, axis=1) * wx
    wy = ramp1d(arr.shape[0])[:, None, None]
    out = out * (1.0 - wy) + np.roll(out, SIZE // 2, axis=0) * wy
    return out


def height_to_normal(height, strength):
    """Wrapped central differences. OpenGL convention: +Y (green) up in UV.

    Per-pixel slopes of smooth noise are tiny, so strength is scaled by a
    texel-density gain (strength 1.0 ≈ a 0→1 height change over ~24 px
    tilting the normal hard)."""
    gain = strength * 24.0
    du = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * gain
    dv = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * gain
    nx = -du
    ny = -dv
    nz = np.ones_like(height)
    length = np.sqrt(nx * nx + ny * ny + nz * nz)
    normal = np.stack([nx / length, ny / length, nz / length], axis=-1)
    return normal * 0.5 + 0.5


def save_array(scene, arr, name, colorspace, fmt, path):
    # Headless save behaviour, probed: save_render() writes black for generated
    # images, and datablock save() dumps the pixel buffer verbatim (no colour
    # conversion) — touching colorspace_settings first makes save() write
    # black. Captured arrays are already final file bytes (albedo display
    # values, data maps linear-quantised), so they are saved raw and the
    # datablock coloursapce is never touched.
    if fmt == "JPEG":
        assert colorspace == "sRGB"
        arr = np.clip(arr * ALBEDO_GAIN.get(name.split("-albedo")[0], 1.0), 0.0, 1.0)
    img = bpy.data.images.new(name, SIZE, SIZE, alpha=False)
    rgba = np.concatenate([arr, np.ones(arr.shape[:2] + (1,), dtype=np.float32)], axis=2)
    img.pixels.foreach_set(np.ascontiguousarray(rgba, dtype=np.float32).ravel())
    img.update()
    if fmt == "JPEG":
        img.file_format = "JPEG"
    img.filepath_raw = path
    img.save()
    bpy.data.images.remove(img)


def generate(name, recipe):
    os.makedirs(OUT_DIR, exist_ok=True)
    scene = reset_scene()
    mat, nodes, emit = tap_tree()
    uv = uv_mapping(nodes)
    albedo_sock, rough_sock, height_sock, strength = recipe(nodes, uv)
    setup_plane_and_camera(mat)
    out_node = None
    for node in nodes:
        if node.type == "OUTPUT_MATERIAL":
            out_node = node
    taps = {"albedo": albedo_sock, "roughness": rough_sock, "height": height_sock}
    captured = {}
    for pass_name, socket in taps.items():
        # rewire emission colour to this pass tap
        for link_ in list(mat.node_tree.links):
            if link_.to_socket == emit.inputs["Color"]:
                mat.node_tree.links.remove(link_)
        link(mat.node_tree, socket, emit.inputs["Color"])
        captured[pass_name] = tile_blend(np.clip(render_pass_pixels(scene, pass_name, "Non-Color"), 0.0, 1.0))
        print(f"  {name}/{pass_name} rendered")
    height_gray = captured["height"][:, :, 0]
    normal = height_to_normal(height_gray, strength)
    os.makedirs(OUT_DIR, exist_ok=True)
    albedo_path = os.path.join(OUT_DIR, f"{name}-albedo.jpg")
    normal_path = os.path.join(OUT_DIR, f"{name}-normal.png")
    rough_path = os.path.join(OUT_DIR, f"{name}-roughness.png")
    save_array(scene, captured["albedo"], f"{name}-albedo", "sRGB", "JPEG", albedo_path)
    save_array(scene, normal, f"{name}-normal", "Non-Color", "PNG", normal_path)
    save_array(scene, captured["roughness"], f"{name}-roughness", "Non-Color", "PNG", rough_path)
    for tmp in ("albedo", "roughness", "height"):
        tmp_path = os.path.join(OUT_DIR, f".tmp-{tmp}.png")
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
    for path in (albedo_path, normal_path, rough_path):
        with open(path, "rb") as fh:
            magic = fh.read(8)
        expected = b"\xff\xd8" if path.endswith(".jpg") else b"\x89PNG"
        assert magic.startswith(expected), f"{path}: bad magic {magic!r}"
        print(f"  {os.path.basename(path)}  {os.path.getsize(path) // 1024} KiB")


# --------------------------------------------------------------------------
# evidence still: textured boxes under a sun
# --------------------------------------------------------------------------

def studio_still():
    scene = reset_scene()
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 800
    scene.cycles.samples = 64
    scene.view_settings.view_transform = "AgX"

    world = bpy.data.worlds.new("world")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.55, 0.56, 0.54, 1.0)
    bg.inputs["Strength"].default_value = 0.7

    def textured_material(name, repeat):
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        nodes.clear()
        out = nodes.new("ShaderNodeOutputMaterial")
        principled = nodes.new("ShaderNodeBsdfPrincipled")
        link(mat.node_tree, principled.outputs["BSDF"], out.inputs["Surface"])
        base = f"{name.lower()}"
        images = {}
        for suffix, colorspace in (("albedo", "sRGB"), ("normal", "Non-Color"), ("roughness", "Non-Color")):
            ext = "jpg" if suffix == "albedo" else "png"
            img = bpy.data.images.load(os.path.join(OUT_DIR, f"{base}-{suffix}.{ext}"))
            img.colorspace_settings.name = colorspace
            images[suffix] = img
        texcoord = nodes.new("ShaderNodeTexCoord")
        mapping = nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (repeat, repeat, 1.0)
        link(mat.node_tree, texcoord.outputs["UV"], mapping.inputs["Vector"])

        def image_node(img, x, y):
            node = nodes.new("ShaderNodeTexImage")
            node.location = (x, y)
            node.image = img
            link(mat.node_tree, mapping.outputs["Vector"], node.inputs["Vector"])
            return node

        albedo_node = image_node(images["albedo"], -600, 200)
        link(mat.node_tree, albedo_node.outputs["Color"], principled.inputs["Base Color"])
        rough_node = image_node(images["roughness"], -600, -40)
        link(mat.node_tree, rough_node.outputs["Color"], principled.inputs["Roughness"])
        normal_node = image_node(images["normal"], -600, -280)
        bump = nodes.new("ShaderNodeNormalMap")
        bump.location = (-320, -280)
        link(mat.node_tree, normal_node.outputs["Color"], bump.inputs["Color"])
        link(mat.node_tree, bump.outputs["Normal"], principled.inputs["Normal"])
        return mat

    boxes = [
        ("plaster", 2, (-2.6, 0.8, 1.5), (3.2, 0.35, 3.0), 0.0),
        ("timber", 2, (0.2, 1.1, 1.0), (3.4, 0.3, 0.5), 0.12),
        ("stone", 2, (2.4, 0.9, 1.1), (2.2, 0.4, 2.2), -0.1),
        ("concrete", 3, (-0.6, -1.2, 0.8), (2.6, 0.5, 1.6), 0.35),
    ]
    for mat_name, repeat, location, dims, yaw in boxes:
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=location, rotation=(0, 0, yaw))
        cube = bpy.context.active_object
        cube.scale = dims
        cube.data.materials.append(textured_material(mat_name, repeat))

    sun_data = bpy.data.lights.new("sun", "SUN")
    sun_data.energy = 3.2
    sun_data.angle = math.radians(2.0)
    sun = bpy.data.objects.new("sun", sun_data)
    sun.rotation_euler = (math.radians(52), 0, math.radians(35))
    bpy.context.collection.objects.link(sun)

    cam_data = bpy.data.cameras.new("cam")
    cam_data.lens = 42
    cam = bpy.data.objects.new("cam", cam_data)
    cam.location = (5.2, -7.5, 4.2)
    direction = Vector((0.0, 0.2, 1.1)) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    scene.render.filepath = EVIDENCE
    scene.render.image_settings.file_format = "PNG"
    bpy.ops.render.render(write_still=True)
    print(f"evidence still -> {EVIDENCE} ({os.path.getsize(EVIDENCE) // 1024} KiB)")


def main():
    only = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    names = [n for n in SETS if not only or n in only]
    for name in names:
        print(f"== {name} ==")
        generate(name, SETS[name])
    if not only:
        studio_still()
    print("BUILD_TEXTURES OK")


if __name__ == "__main__":
    main()
