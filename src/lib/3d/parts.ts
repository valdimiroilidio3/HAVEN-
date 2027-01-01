import { PLOT } from "./site";
import { carParts, carSpec, type CarModel } from "./car";
import type { GarageSpec, PoolSpec, Rect } from "./site";

/**
 * Plot geometry as data.
 *
 * Every wall, carport, car, pool and piece of pool furniture is described here
 * as a transform plus a primitive. Two consumers read the same descriptors:
 *
 *   1. `components/three/Plot.tsx` merges them per material and renders them
 *      (a plot becomes ~10 draw calls instead of ~70 meshes).
 *   2. `lib/3d/validate.ts` derives world-space bounds from them and checks the
 *      plot against roads, neighbours and the perimeter.
 *
 * Keeping the layout in one pure module is what stops the validator from
 * approving a layout that the renderer does not actually draw.
 */

export type PartMaterial =
  | "render"
  | "stone"
  | "concrete"
  | "timber"
  | "timberDark"
  | "charcoal"
  | "metal"
  | "white"
  | "deck"
  | "poolTile"
  | "water"
  | "glass"
  | "hedge"
  | "trunk"
  | "foliage0"
  | "foliage1"
  | "foliage2"
  | "carPaint0"
  | "carPaint1"
  | "carPaint2"
  | "carGlass"
  /* Stage 01 wheel hardware: drilled-steel brake disc and painted caliper,
     used by the procedural car fallback (and named identically in the GLBs). */
  | "brakeDisc"
  | "caliper"
  /* Lagoon-specific surfaces; the plot resolver never emits these. */
  | "reed"
  | "lily"
  | "rock"
  | "lamp";

export type PartGroup =
  | "boundary"
  | "carport"
  | "car"
  | "pool"
  | "deck"
  | "furniture"
  | "planting"
  /** Built elements: the pavilion, boardwalk and steps. */
  | "structure"
  /** Luminaires: bollards and lanterns. */
  | "light";

/**
 * One cross-section of a loft, expressed in the part's local space.
 *
 * A loft is how a car body is actually shaped: a stack of sections swept along
 * +Z. Boxes cannot produce a nose that drops, a shoulder that swells over the
 * rear wheel and a tail that narrows — and a car assembled from boxes reads as a
 * van, which is exactly what the plots had.
 */
export interface LoftSection {
  /** Position along the part's local +Z, in metres. */
  z: number;
  /** Half width in X at the section's widest point (its shoulder). */
  halfWidth: number;
  /**
   * Half width at the very top of the section. Cars taper inward toward the
   * roof (tumblehome); without this a greenhouse lofts into a dome.
   */
  topHalfWidth?: number;
  /** Bottom and top of the section in local Y. */
  bottom: number;
  top: number;
  /**
   * Superellipse exponent: 2 is elliptical, 4 is nearly rectangular.
   * Car bodies sit around 3: rounded rectangles, flat sides, soft shoulders.
   */
  squareness?: number;
}

export interface PartShape {
  kind: "box" | "cylinder" | "icosahedron" | "torus" | "loft";
  /** box: [w,h,d] · cylinder: [rTop,rBottom,h] · icosahedron: [r] · torus: [r,tube] · loft: ignored */
  size: number[];
  /** Centre of the primitive in plot-local space (metres, +Y up). */
  position: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
  /** loft only: sections ordered by increasing z. Must be symmetric about the part origin. */
  sections?: LoftSection[];
  /** Ring resolution for cylinders, toruses and lofts. Rounded shapes stay smooth up close. */
  segments?: number;
}

export interface Part {
  /** Stable identifier, unique across the site (e.g. "H05/pool/deck"). */
  id: string;
  group: PartGroup;
  material: PartMaterial;
  shape: PartShape;
}

export interface PartBounds extends Rect {
  minY: number;
  maxY: number;
}

const TAU = Math.PI * 2;

function shapeExtents(shape: PartShape): [number, number, number] {
  const s = shape.size;
  switch (shape.kind) {
    case "box":
      return [s[0] ?? 0, s[1] ?? 0, s[2] ?? 0];
    case "cylinder":
      return [(s[0] ?? s[1] ?? 0) * 2, s[2] ?? 0, (s[0] ?? s[1] ?? 0) * 2];
    case "icosahedron":
      return [(s[0] ?? 0) * 2, (s[0] ?? 0) * 2, (s[0] ?? 0) * 2];
    case "torus":
      // A torus lies in XY with its tube along Z: the disc is 2(r + tube) across
      // in X and Y, and only 2·tube thick in Z. The old version put the tube
      // thickness on Y, which made a wheel arch claim 1.5 m of width and would
      // have failed a car against its own carport.
      return [(s[0] ?? 0) * 2 + (s[1] ?? 0) * 2, (s[0] ?? 0) * 2 + (s[1] ?? 0) * 2, (s[1] ?? 0) * 2];
    case "loft": {
      const sections = shape.sections ?? [];
      if (sections.length === 0) return [0, 0, 0];
      const halfWidth = Math.max(...sections.map((section) => section.halfWidth));
      const bottom = Math.min(...sections.map((section) => section.bottom));
      const top = Math.max(...sections.map((section) => section.top));
      const z = sections.map((section) => section.z);
      return [halfWidth * 2, top - bottom, Math.max(...z) - Math.min(...z)];
    }
  }
}

/**
 * Rotation matrix for an `[x, y, z]` euler in three.js's default `XYZ` order.
 *
 * This has to match the renderer exactly or the validator checks a shape the
 * scene never draws: three composes XYZ as `RX · RY · RZ`, while applying the
 * three rotations to a vector one after another (the obvious implementation)
 * gives `RZ · RY · RX` — mirror-wrong for tilted pieces such as a lounger back.
 * The check below in `tests/plot-geometry.test.ts` pins it against three.
 */
function rotationMatrix(rx: number, ry: number, rz: number): [number, number, number, number, number, number, number, number, number] {
  const a = Math.cos(rx), b = Math.sin(rx);
  const c = Math.cos(ry), d = Math.sin(ry);
  const e = Math.cos(rz), f = Math.sin(rz);
  return [
    c * e, -c * f, d,
    a * f + b * e * d, a * e - b * f * d, -b * c,
    b * f - a * e * d, b * e + a * f * d, a * c,
  ];
}

/** World-space AABB of a part — rotation-aware, and matching the renderer. */
export function partBounds(part: Part, origin: { x: number; z: number }, rotationDeg: number): PartBounds {
  const [w, h, d] = shapeExtents(part.shape);
  const scale = part.shape.scale ?? [1, 1, 1];
  const half = [(w / 2) * scale[0]!, (h / 2) * scale[1]!, (d / 2) * scale[2]!] as const;
  const [rx, ry, rz] = part.shape.rotation ?? [0, 0, 0];
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = rotationMatrix(rx, ry, rz);

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const lx = half[0] * sx;
        const ly = half[1] * sy;
        const lz = half[2] * sz;
        const wx = m0 * lx + m1 * ly + m2 * lz + part.shape.position[0];
        const wy = m3 * lx + m4 * ly + m5 * lz + part.shape.position[1];
        const wz = m6 * lx + m7 * ly + m8 * lz + part.shape.position[2];
        minX = Math.min(minX, wx); maxX = Math.max(maxX, wx);
        minY = Math.min(minY, wy); maxY = Math.max(maxY, wy);
        minZ = Math.min(minZ, wz); maxZ = Math.max(maxZ, wz);
      }
    }
  }

  // Plot rotation about Y, then translation.
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const outX: number[] = [];
  const outZ: number[] = [];
  for (const [cx, cz] of [[minX, minZ], [maxX, minZ], [minX, maxZ], [maxX, maxZ]] as const) {
    outX.push(cx * cos + cz * sin);
    outZ.push(-cx * sin + cz * cos);
  }
  return {
    minX: origin.x + Math.min(...outX),
    minZ: origin.z + Math.min(...outZ),
    maxX: origin.x + Math.max(...outX),
    maxZ: origin.z + Math.max(...outZ),
    minY,
    maxY,
  };
}

const PLOT_WALL_TOP = 0.09;

function wallParts(code: string, walls: Array<{ x: number; z: number; width: number; depth: number; height: number }>): Part[] {
  const names = ["left", "right", "rear"];
  return walls.flatMap((wall, index) => {
    const name = names[index] ?? `wall-${index}`;
    const parts: Part[] = [
      {
        id: `${code}/boundary/${name}`,
        group: "boundary",
        material: "render",
        shape: { kind: "box", size: [wall.width, wall.height, wall.depth], position: [wall.x, wall.height / 2, wall.z] },
      },
      {
        id: `${code}/boundary/${name}-coping`,
        group: "boundary",
        material: "stone",
        shape: {
          kind: "box",
          size: [wall.width + 0.14, PLOT_WALL_TOP, wall.depth + 0.14],
          position: [wall.x, wall.height + PLOT_WALL_TOP / 2, wall.z],
        },
      },
    ];
    if (index < 2) {
      parts.push({
        id: `${code}/boundary/${name}-pier`,
        group: "boundary",
        material: "stone",
        shape: {
          kind: "box",
          size: [wall.width + 0.3, wall.height + 0.3, 0.5],
          position: [wall.x, (wall.height + 0.3) / 2, wall.z + wall.depth / 2 - 0.25],
        },
      });
    }
    return parts;
  });
}

function carportParts(code: string, spec: GarageSpec, seed: number, lowQuality: boolean): Part[] {
  const height = 3.05;
  const roof = spec.depth + 0.4;
  const slats = lowQuality ? 4 : 9;
  const parts: Part[] = [
    {
      id: `${code}/carport/apron`,
      group: "carport",
      material: "concrete",
      shape: { kind: "box", size: [spec.width + 0.8, 0.09, spec.depth + 0.4], position: [spec.x, 0.055, spec.z + 0.02] },
    },
    ...[-1, 1].map<Part>((side) => ({
      id: `${code}/carport/edge-${side}`,
      group: "carport",
      material: "timberDark",
      shape: {
        kind: "box",
        size: [spec.width + 0.9, 0.2, 0.2],
        position: [spec.x, height, spec.z + (side * (roof - 0.2)) / 2],
      },
    })),
    ...[-1, 1].map<Part>((side) => ({
      id: `${code}/carport/rail-${side}`,
      group: "carport",
      material: "timber",
      shape: {
        kind: "box",
        size: [0.14, 0.16, roof],
        position: [spec.x + (side * (spec.width + 0.9)) / 2, height + 0.02, spec.z],
      },
    })),
    ...Array.from({ length: slats }).map<Part>((_, index) => ({
      id: `${code}/carport/slat-${index}`,
      group: "carport",
      material: "timberDark",
      shape: {
        kind: "box",
        size: [spec.width + 0.9, 0.12, 0.14],
        position: [spec.x, height + 0.01, spec.z - roof / 2 + 0.45 + (index * (roof - 0.9)) / Math.max(1, slats - 1)],
      },
    })),
    ...[-1, 1].map<Part>((side) => ({
      id: `${code}/carport/post-${side}`,
      group: "carport",
      material: "timber",
      shape: {
        kind: "box",
        size: [0.17, height, 0.17],
        position: [spec.x + side * (spec.width / 2 - 0.16), height / 2, spec.z + spec.depth / 2 + 0.2],
      },
    })),
  ];

  if (spec.walled) {
    parts.push(
      ...[-1, 1].map<Part>((side) => ({
        id: `${code}/carport/wall-${side}`,
        group: "carport",
        material: "render",
        shape: {
          kind: "box",
          size: [0.18, 3.0, spec.depth - 0.1],
          position: [spec.x + side * (spec.width / 2), 1.5, spec.z - 0.1],
        },
      })),
      {
        id: `${code}/carport/lintel`,
        group: "carport",
        material: "charcoal",
        shape: {
          kind: "box",
          size: [spec.width - 0.6, 0.34, 0.15],
          position: [spec.x, height - 0.44, spec.z + spec.depth / 2 - 0.05],
        },
      },
    );
  } else {
    parts.push({
      id: `${code}/carport/side-panel`,
      group: "carport",
      material: "timber",
      shape: { kind: "box", size: [0.12, 2.9, spec.depth - 0.5], position: [spec.x + spec.width / 2, 1.45, spec.z] },
    });
  }

  // Real cars, by name: the single bay takes a Roma; the double bay a Purosangue
  // and a 12Cilindri. Each is shrunk uniformly (never in one axis) when its
  // published length exceeds the bay, so wheels stay round and the proportions
  // survive.
  const models: CarModel[] = spec.bays === 2 ? ["purosangue", "12cilindri"] : ["roma"];
  const bayOffset = 1.45;
  const paints: PartMaterial[] = ["carPaint0", "carPaint1", "carPaint2"];
  const bayXs = spec.bays === 2 ? [-bayOffset, bayOffset] : [0];
  bayXs.forEach((offset, index) => {
    const model = models[index] ?? "roma";
    const fit = Math.min(1, (spec.depth - 0.35) / carSpec(model).length);
    const paint = paints[(seed + index) % paints.length] ?? "carPaint0";
    parts.push(
      ...carParts(code, index, spec.x + offset, paint, model, fit, lowQuality).map((part) => ({
        ...part,
        shape: {
          ...part.shape,
          position: [part.shape.position[0], part.shape.position[1], spec.z + part.shape.position[2]] as [number, number, number],
        },
      })),
    );
  });

  return parts;
}

function poolParts(code: string, pool: PoolSpec): Part[] {
  const deckWidth = pool.width + pool.deck * 2;
  const deckDepth = pool.depth + pool.deck * 2;
  const coping = 0.34;
  const loungerX = pool.width / 2 + pool.deck * 0.55;
  const parts: Part[] = [
    {
      id: `${code}/pool/deck`,
      group: "deck",
      material: "deck",
      shape: { kind: "box", size: [deckWidth, 0.1, deckDepth], position: [pool.x, 0.05, pool.z] },
    },
    ...[
      { x: -(pool.width / 2 + coping / 2), z: 0, w: coping, d: pool.depth + coping * 2 },
      { x: pool.width / 2 + coping / 2, z: 0, w: coping, d: pool.depth + coping * 2 },
      { x: 0, z: -(pool.depth / 2 + coping / 2), w: pool.width, d: coping },
      { x: 0, z: pool.depth / 2 + coping / 2, w: pool.width, d: coping },
    ].map<Part>((rim, index) => ({
      id: `${code}/pool/coping-${index}`,
      group: "pool",
      material: "stone",
      shape: { kind: "box", size: [rim.w, 0.1, rim.d], position: [pool.x + rim.x, 0.11, pool.z + rim.z] },
    })),
    {
      id: `${code}/pool/basin`,
      group: "pool",
      material: "poolTile",
      shape: { kind: "box", size: [pool.width, 0.52, pool.depth], position: [pool.x, -0.2, pool.z] },
    },
    {
      id: `${code}/pool/water`,
      group: "pool",
      material: "water",
      shape: { kind: "box", size: [pool.width - 0.14, 0.12, pool.depth - 0.14], position: [pool.x, 0.08, pool.z] },
    },
    ...[0, 1, 2].map<Part>((step) => ({
      id: `${code}/pool/step-${step}`,
      group: "pool",
      material: "poolTile",
      shape: {
        kind: "box",
        size: [0.36, 0.08 + step * 0.12, 1.15],
        position: [
          pool.x - pool.width / 2 + 0.42 + step * 0.36,
          0.02 - step * 0.06,
          pool.z - pool.depth / 2 + 0.55,
        ],
      },
    })),
    ...[-0.18, 0.18].map<Part>((offset) => ({
      id: `${code}/pool/ladder-${offset}`,
      group: "pool",
      material: "metal",
      shape: {
        kind: "box",
        size: [0.05, 0.72, 0.05],
        position: [pool.x + pool.width / 2 - 0.5 + offset, 0.3, pool.z - pool.depth / 2 + 0.9],
      },
    })),
    {
      id: `${code}/pool/ladder-rail`,
      group: "pool",
      material: "metal",
      shape: {
        kind: "box",
        size: [0.46, 0.05, 0.05],
        position: [pool.x + pool.width / 2 - 0.5, 0.6, pool.z - pool.depth / 2 + 0.9],
      },
    },
  ];

  const lounger = (id: string, x: number, z: number): Part[] => [
    {
      id: `${id}/frame`,
      group: "furniture",
      material: "timber",
      shape: { kind: "box", size: [0.62, 0.1, 1.86], position: [x, 0.3, z] },
    },
    {
      id: `${id}/mattress`,
      group: "furniture",
      material: "white",
      shape: { kind: "box", size: [0.56, 0.1, 1.48], position: [x, 0.38, z + 0.08] },
    },
    {
      id: `${id}/back`,
      group: "furniture",
      material: "white",
      shape: { kind: "box", size: [0.56, 0.09, 0.72], position: [x, 0.5, z - 0.64], rotation: [-0.62, 0, 0] },
    },
  ];
  parts.push(...lounger(`${code}/pool/lounger-a`, pool.x + loungerX, pool.z + 0.95));
  parts.push(...lounger(`${code}/pool/lounger-b`, pool.x + loungerX, pool.z - 0.95));

  parts.push(
    {
      id: `${code}/pool/parasol-mast`,
      group: "furniture",
      material: "timber",
      shape: { kind: "cylinder", size: [0.05, 0.055, 2.3], position: [pool.x - (pool.width / 2 + pool.deck * 0.5), 1.15, pool.z] },
    },
    {
      id: `${code}/pool/parasol-canopy`,
      group: "furniture",
      material: "white",
      shape: { kind: "cylinder", size: [1.15, 1.15, 0.09], position: [pool.x - (pool.width / 2 + pool.deck * 0.5), 2.32, pool.z] },
    },
    ...[1, -1].map<Part>((end) => ({
      id: `${code}/pool/planter-${end}`,
      group: "furniture",
      material: "concrete",
      shape: {
        kind: "cylinder",
        size: [0.38, 0.32, 0.56],
        position: [pool.x - deckWidth / 2 + 0.6, 0.28, pool.z + end * (deckDepth / 2 - 0.65)],
      },
    })),
    ...[1, -1].map<Part>((end) => ({
      id: `${code}/pool/planter-shrub-${end}`,
      group: "furniture",
      material: "hedge",
      shape: {
        kind: "icosahedron",
        size: [0.42],
        position: [pool.x - deckWidth / 2 + 0.6, 0.75, pool.z + end * (deckDepth / 2 - 0.65)],
      },
    })),
  );

  return parts;
}

export interface PlotPartsInput {
  code: string;
  rearDepth: number;
  walls: Array<{ x: number; z: number; width: number; depth: number; height: number }>;
  garage: GarageSpec | null;
  pool: PoolSpec | null;
  seed: number;
  lowQuality?: boolean;
}

/** Every piece of a private plot, in plot-local space. */
export function plotParts({ code, walls, garage, pool, seed, lowQuality = false }: PlotPartsInput): Part[] {
  return [
    ...wallParts(code, walls),
    ...(garage ? carportParts(code, garage, seed, lowQuality) : []),
    ...(pool ? poolParts(code, pool) : []),
    ...gardenParts(code, walls, pool, lowQuality),
  ];
}


/**
 * Garden planting for one plot.
 *
 * This used to live inside `house-geometry.ts`, baked into the house mesh at
 * fixed offsets from the façade. Those offsets were computed before the plot
 * walls existed, so the trees sat 0.85 m *outside* the boundary — in the
 * neighbour's garden — and the side hedge straddled the wall. Here the rear
 * garden is measured from the plot itself, so planting can only land inside it:
 *
 *   - the hedge hugs the rear wall, inset by the wall thickness;
 *   - the trees sit in the rear band, behind the pool deck when there is one;
 *   - nothing may overlap the pool water or the deck.
 *
 * Returns nothing when the garden is too shallow to hold a plant honestly.
 */
function gardenParts(
  code: string,
  walls: PlotPartsInput["walls"],
  pool: PoolSpec | null,
  lowQuality: boolean,
): Part[] {
  const side = walls[0];
  const rear = walls[2];
  if (!side || !rear) return [];

  // Local coordinates: the house faces +Z, so the rear garden is at negative Z.
  const offsetX = Math.abs(side.x);
  const rearWallZ = rear.z; // negative
  const innerFaceZ = rearWallZ + PLOT.wallThickness / 2; // inner side of the wall
  const hedgeDepth = 0.55;
  const canopy = 1.0;
  // Centre of the tree slot: 0.2 m clearance behind the hedge plus one radius.
  const treeZ = innerFaceZ + 0.2 + canopy + 0.35;
  // Depth of the free rear band, measured from the wall to the pool deck.
  const poolRearZ = pool ? pool.z - pool.depth / 2 - pool.deck : null;
  const bandDepth = (poolRearZ ?? -rearWallZ - 99) - innerFaceZ;

  const parts: Part[] = [];

  // Rear hedge, inset from the wall and clamped to the plot's inner width.
  const hedgeWidth = Math.max(0, (offsetX - 0.7) * 2);
  if (hedgeWidth >= 2) {
    parts.push({
      id: `${code}/planting/hedge-rear`,
      group: "planting",
      material: "hedge",
      shape: {
        kind: "box",
        size: [hedgeWidth, 0.72, hedgeDepth],
        position: [0, 0.36, innerFaceZ + hedgeDepth / 2 + 0.02],
      },
    });
  }

  // Trees need a 2 m slot plus margins, and must clear the pool deck.
  const fitsBand = (poolRearZ === null ? Number.POSITIVE_INFINITY : bandDepth) >= canopy * 2 + 0.6;
  const fitsPool = !pool || poolRearZ === null || poolRearZ - (treeZ + canopy) > 0.25;
  if (!fitsBand || !fitsPool) return parts;

  const slots = lowQuality ? [1] : [-1, 1];
  const variant = Math.abs(hashCode(code)) % 3;
  for (const sign of slots) {
    const x = sign * (offsetX - 1.75);
    if (Math.abs(x) + canopy > offsetX - 0.15) continue;
    const name = `${code}/planting/tree-${sign > 0 ? "east" : "west"}`;
    parts.push({
      id: `${name}/trunk`,
      group: "planting",
      material: "trunk",
      shape: { kind: "cylinder", size: [0.07, 0.11, 1.9], position: [x, 0.95, treeZ] },
    });
    parts.push({
      id: `${name}/canopy`,
      group: "planting",
      material: `foliage${variant}` as PartMaterial,
      shape: { kind: "icosahedron", size: [canopy], position: [x, 2.85, treeZ] },
    });
    parts.push({
      id: `${name}/crown`,
      group: "planting",
      material: `foliage${(variant + 1) % 3}` as PartMaterial,
      shape: {
        kind: "icosahedron",
        size: [canopy],
        position: [x + 0.45, 3.3, treeZ + 0.26],
        scale: [0.62, 0.5, 0.62],
      },
    });
  }
  return parts;
}

function hashCode(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) | 0;
  return hash;
}

export function partCentre(bounds: PartBounds): { x: number; z: number } {
  return { x: (bounds.minX + bounds.maxX) / 2, z: (bounds.minZ + bounds.maxZ) / 2 };
}

/** Rough triangle budget of a part collection — used by the performance report. */
export function partTriangleBudget(parts: Part[]): number {
  let total = 0;
  for (const part of parts) {
    switch (part.shape.kind) {
      case "box":
        total += 12;
        break;
      case "cylinder":
        total += 44;
        break;
      case "icosahedron":
        total += 80;
        break;
      case "torus":
        total += 160;
        break;
      case "loft": {
        // Computed, not estimated: a loft's cost is (sections − 1) rings of quads
        // plus two caps. Leaving it out of this switch made the cars' bodies cost
        // nothing in the audit, which under-reported the scene.
        const sections = part.shape.sections?.length ?? 0;
        const segments = part.shape.segments ?? 16;
        total += Math.max(0, sections - 1) * segments * 2 + segments * 2;
        break;
      }
    }
  }
  return total;
}

export { TAU };
