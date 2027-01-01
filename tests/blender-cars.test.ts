import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CAR_MODELS, carSpec, type CarModel } from "@/lib/3d/car";

/**
 * The Blender pipeline in one place:
 *  - `blender/car-spec.json` must mirror `carSpec()` in src/lib/3d/car.ts
 *    exactly, so the GLBs can never silently drift from the published
 *    manufacturer dimensions the TS side validates against;
 *  - each GLB must be a valid glTF 2.0 binary with the expected meshes and
 *    materials, sized like the spec (mirrors may protrude past body width,
 *    as they do in the procedural parts), grounded at y=0, nose at +z.
 */

const ROOT = process.cwd();

const GLB_FILES: Record<CarModel, string> = {
  roma: "ferrari-roma.glb",
  "12cilindri": "ferrari-12cilindri.glb",
  purosangue: "ferrari-purosangue.glb",
};

interface GlbJson {
  asset: { version: string };
  meshes?: { name?: string; primitives: { attributes: { POSITION: number }; indices?: number }[] }[];
  materials?: {
    name?: string;
    pbrMetallicRoughness?: { metallicFactor?: number; roughnessFactor?: number };
    extensions?: Record<string, { clearcoatFactor?: number; clearcoatRoughnessFactor?: number }>;
  }[];
  images?: { mimeType?: string }[];
  accessors: { min?: number[]; max?: number[]; componentType: number; count: number; bufferView?: number; byteOffset?: number }[];
  bufferViews: { byteOffset?: number; byteLength: number }[];
}

function parseGlb(path: string): { json: GlbJson; bin: Buffer; size: number } {
  const buf = readFileSync(path);
  expect(buf.toString("ascii", 0, 4)).toBe("glTF");
  expect(buf.readUInt32LE(4)).toBe(2);
  const jsonLength = buf.readUInt32LE(12);
  expect(buf.toString("ascii", 24 + jsonLength, 28 + jsonLength)).toBe("BIN\0");
  const json = JSON.parse(buf.toString("utf8", 20, 20 + jsonLength)) as GlbJson;
  const bin = buf.subarray(28 + jsonLength);
  return { json, bin, size: buf.length };
}

/** Bounds from accessor min/max (all POSITION primitives). */
function glbBounds(json: GlbJson): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of json.meshes ?? []) {
    for (const primitive of mesh.primitives) {
      const accessor = json.accessors[primitive.attributes.POSITION]!;
      for (let axis = 0; axis < 3; axis += 1) {
        min[axis] = Math.min(min[axis]!, accessor.min![axis]!);
        max[axis] = Math.max(max[axis]!, accessor.max![axis]!);
      }
    }
  }
  return { min, max };
}

describe("blender/car-spec.json mirrors the TS car specs", () => {
  const specJson = JSON.parse(readFileSync(join(ROOT, "blender", "car-spec.json"), "utf8")) as Record<
    string,
    ReturnType<typeof carSpec>
  >;

  it("contains exactly the three models", () => {
    expect(Object.keys(specJson).sort()).toEqual([...CAR_MODELS].sort());
  });

  it.each(CAR_MODELS)("matches carSpec(%s) field for field", (model) => {
    expect(specJson[model]).toEqual(carSpec(model));
  });
});

describe("Blender GLB cars", () => {
  it.each(CAR_MODELS)("%s GLB is well-formed and sized like the spec", (model) => {
    const path = join(ROOT, "public", "models", GLB_FILES[model]);
    const { size } = statSync(path);
    expect(size).toBeGreaterThan(50_000);
    expect(size).toBeLessThan(2_000_000);

    const glb = parseGlb(path);
    expect(glb.json.asset.version).toBe("2.0");

    const meshNames = (glb.json.meshes ?? []).map((mesh) => mesh.name);
    expect(meshNames).toContain("body");
    expect(meshNames).toContain("glasshouse");
    expect(meshNames).toContain("tyre");
    expect(meshNames).toContain("rim");
    // Stage 01: real brake hardware behind the spokes, not a painted disc.
    expect(meshNames).toContain("brakeDisc");
    expect(meshNames).toContain("caliper");

    const materialNames = (glb.json.materials ?? []).map((material) => material.name);
    expect(materialNames).toContain("carPaint");
    expect(materialNames).toContain("carGlass");
    expect(materialNames).toContain("brakeDisc");
    expect(materialNames).toContain("caliper");

    // Stage 02 paint: physical clearcoat, metallic-flake base, and the
    // micro-texture maps on UVs (body/glasshouse carry TEXCOORD_0).
    const paintMat = (glb.json.materials ?? []).find((m) => m.name === "carPaint")!;
    expect(paintMat.extensions?.KHR_materials_clearcoat?.clearcoatFactor).toBeCloseTo(1, 5);
    expect(paintMat.pbrMetallicRoughness?.metallicFactor).toBeCloseTo(0.25, 2);
    const tyreMat = (glb.json.materials ?? []).find((m) => m.name === "tyre")!;
    expect(tyreMat.pbrMetallicRoughness?.roughnessFactor ?? 0).toBeGreaterThanOrEqual(0.9);
    const rimMat = (glb.json.materials ?? []).find((m) => m.name === "rim")!;
    expect(rimMat.pbrMetallicRoughness?.metallicFactor ?? 1).toBeCloseTo(1, 5);
    expect((glb.json.images ?? []).length).toBeGreaterThanOrEqual(3);
    const bodyMesh = (glb.json.meshes ?? []).find((mesh) => mesh.name === "body")!;
    expect(Object.keys(bodyMesh.primitives[0]!.attributes)).toContain("TEXCOORD_0");

    // Stage 01 geometry budget: the upgrade added real wheel/bodywork detail
    // (~33k triangles, up from ~27k) but must stay a lightweight scene asset.
    let triangles = 0;
    for (const mesh of glb.json.meshes ?? []) {
      for (const primitive of mesh.primitives) {
        triangles += (glb.json.accessors[primitive.indices!]?.count ?? 0) / 3;
      }
    }
    expect(triangles).toBeGreaterThan(30_000);
    expect(triangles).toBeLessThan(45_000);

    const spec = carSpec(model);
    const { min, max } = glbBounds(glb.json);
    const sizeX = max[0]! - min[0]!;
    const sizeY = max[1]! - min[1]!;
    const sizeZ = max[2]! - min[2]!;
    // mirrors protrude past body width in both pipelines; body must not shrink
    expect(sizeX).toBeGreaterThan(spec.width - 0.04);
    expect(sizeX).toBeLessThan(spec.width + 0.25);
    expect(Math.abs(sizeY - spec.height)).toBeLessThan(0.06);
    expect(Math.abs(sizeZ - spec.length)).toBeLessThan(0.08);
    expect(min[1]).toBeGreaterThanOrEqual(-0.02); // grounded, never under the floor
  });

  it.each(CAR_MODELS)("%s GLB nose (+z end) is narrower than the mid-body", (model) => {
    const path = join(ROOT, "public", "models", GLB_FILES[model]);
    const glb = parseGlb(path);
    const body = (glb.json.meshes ?? []).find((mesh) => mesh.name === "body")!;
    const positionIndex = body.primitives[0]!.attributes.POSITION;
    const accessor = glb.json.accessors[positionIndex]!;
    expect(accessor.componentType).toBe(5126); // FLOAT
    const bufferView = glb.json.bufferViews[accessor.bufferView!]!;
    const base = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const floats = new Float32Array(
      glb.bin.buffer.slice(glb.bin.byteOffset + base, glb.bin.byteOffset + base + accessor.count * 3 * 4),
    );
    const maxZ = accessor.max![2]!;
    let noseAbs = 0;
    let noseCount = 0;
    let midAbs = 0;
    let midCount = 0;
    for (let i = 0; i < accessor.count; i += 1) {
      const x = floats[i * 3]!;
      const z = floats[i * 3 + 2]!;
      if (z > maxZ - 0.06) {
        noseAbs += Math.abs(x);
        noseCount += 1;
      } else if (Math.abs(z) < 0.1) {
        midAbs += Math.abs(x);
        midCount += 1;
      }
    }
    expect(noseCount).toBeGreaterThan(0);
    expect(midCount).toBeGreaterThan(0);
    expect(noseAbs / noseCount).toBeLessThan((midAbs / midCount) * 0.8);
  });
});
