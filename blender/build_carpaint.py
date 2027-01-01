#!/usr/bin/env python3
"""Generate the car-paint micro texture set (Stage 02).

  python3 blender/build_carpaint.py

Produces tileable 512x512 maps in ``public/textures/``:

  carpaint-albedo.jpg     near-white speckle (235-255) — multiplies the
                          per-plot paint colour, so it stays colour-agnostic
  carpaint-roughness.png  absolute base roughness 0.30-0.38 (the glTF
                          exporter sets roughnessFactor=1.0 when a texture
                          is connected, so the map carries the value; the
                          fallback paint sets roughness=1.0 to match)
  carpaint-normal.png     very subtle normal variation from fine noise

The same files feed three places: the Blender GLB paint (connected in
``build_cars.py``), the procedural fallback paint (``materials.ts`` via
``pbrSet("carpaint", 6)``), and nothing else — at scene distance the
clearcoat carries the look; these maps stop close-ups looking airbrushed.

Generation reuses the proven headless-save recipe from
``blender/build_textures.py``: datablock ``save()`` dumps the pixel buffer
verbatim, so arrays are final file bytes and ``colorspace_settings`` is
never touched (touching it makes ``save()`` write black here).
"""

import bpy  # noqa: E402  (must come before mathutils; headless stubs)

import os

import numpy as np  # noqa: E402

SIZE = 512
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                       "public", "textures")


def tile_blend(arr):
    """Two separable offset cross-blends (x, then y) — same trick as
    build_textures.py: each axis' seam hides where its own weight is 0."""
    def ramp1d(n):
        ax = np.linspace(-1.0, 1.0, n)
        w = np.clip((np.abs(ax) - 0.45) / 0.55, 0.0, 1.0)
        return w * w * (3.0 - 2.0 * w)

    if arr.ndim == 2:
        arr = arr[:, :, None]
        squeeze = True
    else:
        squeeze = False
    wx = ramp1d(arr.shape[1])[None, :, None]
    out = arr * (1.0 - wx) + np.roll(arr, SIZE // 2, axis=1) * wx
    wy = ramp1d(arr.shape[0])[:, None, None]
    out = out * (1.0 - wy) + np.roll(out, SIZE // 2, axis=0) * wy
    return out[:, :, 0] if squeeze else out


def tileable_noise(cells, seed):
    """Bilinear value noise on a wrapping lattice — seamless by construction."""
    rng = np.random.default_rng(seed)
    g = rng.random((cells, cells)).astype(np.float32)
    u = np.arange(SIZE) / SIZE * cells
    i0 = u.astype(int) % cells
    i1 = (i0 + 1) % cells
    f = (u - np.floor(u)).astype(np.float32)
    out = (g[np.ix_(i0, i0)] * (1 - f)[None, :] * (1 - f)[:, None]
           + g[np.ix_(i0, i1)] * (1 - f)[:, None] * f[None, :]
           + g[np.ix_(i1, i0)] * f[:, None] * (1 - f)[None, :]
           + g[np.ix_(i1, i1)] * f[:, None] * f[None, :])
    return out


def height_to_normal(height, strength):
    """Wrapped central differences, OpenGL convention (+Y up in UV)."""
    gain = strength * 24.0
    du = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * gain
    dv = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * gain
    nz = np.ones_like(height)
    length = np.sqrt(du * du + dv * dv + nz * nz)
    normal = np.stack([-du / length, -dv / length, nz / length], axis=-1)
    return normal * 0.5 + 0.5


def save_array(arr, name, fmt, path):
    """Datablock save dumps the buffer verbatim — arrays are final bytes."""
    img = bpy.data.images.new(name, SIZE, SIZE, alpha=False)
    rgba = np.concatenate([arr, np.ones(arr.shape[:2] + (1,), dtype=np.float32)], axis=2)
    img.pixels.foreach_set(np.ascontiguousarray(rgba, dtype=np.float32).ravel())
    img.update()
    if fmt == "JPEG":
        img.file_format = "JPEG"
    img.filepath_raw = path
    img.save()
    bpy.data.images.remove(img)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)

    # Flake/orange-peel height: broad undulation + fine speckle.
    h = (0.45 * tileable_noise(4, 11) + 0.30 * tileable_noise(16, 23)
         + 0.17 * tileable_noise(64, 37) + 0.08 * tileable_noise(256, 53))
    h = tile_blend(h)
    h = (h - h.min()) / max(1e-6, h.max() - h.min())

    rng = np.random.default_rng(71)
    speckle = rng.random((SIZE, SIZE)).astype(np.float32)
    speckle = tile_blend(speckle)

    albedo_gray = np.clip((235.0 + 20.0 * speckle) / 255.0, 0.0, 1.0)
    albedo = np.stack([albedo_gray, albedo_gray, albedo_gray], axis=2).astype(np.float32)

    rough_gray = np.clip(0.30 + 0.08 * tile_blend(tileable_noise(64, 97)), 0.0, 1.0)
    roughness = np.stack([rough_gray, rough_gray, rough_gray], axis=2).astype(np.float32)

    # Strength is deliberately tiny: at 0.45 the paint read as stucco in the
    # Cycles proof (texel ~1.5 mm at scene scale). 0.06 is orange-peel scale.
    normal = height_to_normal(h, strength=0.06).astype(np.float32)

    save_array(albedo, "carpaint-albedo", "JPEG",
               os.path.join(OUT_DIR, "carpaint-albedo.jpg"))
    save_array(roughness, "carpaint-roughness", "PNG",
               os.path.join(OUT_DIR, "carpaint-roughness.png"))
    save_array(normal, "carpaint-normal", "PNG",
               os.path.join(OUT_DIR, "carpaint-normal.png"))
    print("carpaint: wrote albedo/roughness/normal to", OUT_DIR)


if __name__ == "__main__":
    main()
