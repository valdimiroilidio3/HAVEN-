import * as THREE from "three";

export interface HavenMaterials {
  stone: THREE.MeshStandardMaterial;
  render: THREE.MeshStandardMaterial;
  renderWarm: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  timber: THREE.MeshStandardMaterial;
  timberDark: THREE.MeshStandardMaterial;
  charcoal: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  /** Dark matte plane behind the glazing: gives windows depth, not a decal. */
  interior: THREE.MeshStandardMaterial;
  glassRail: THREE.MeshStandardMaterial;
  asphalt: THREE.MeshStandardMaterial;
  grass: THREE.MeshStandardMaterial;
  gravel: THREE.MeshStandardMaterial;
  deck: THREE.MeshStandardMaterial;
  lawn: THREE.MeshStandardMaterial;
  hedge: THREE.MeshStandardMaterial;
  trunk: THREE.MeshStandardMaterial;
  foliage: THREE.MeshStandardMaterial[];
  white: THREE.MeshStandardMaterial;
  sand: THREE.MeshStandardMaterial;
  water: THREE.MeshStandardMaterial;
  /** Warmly lit glazing used at night. */
  glassNight: THREE.MeshStandardMaterial;
  waterNight: THREE.MeshStandardMaterial;
  lampGlass: THREE.MeshStandardMaterial;
  poolLight: THREE.MeshStandardMaterial;
  /** Aqua mosaic used inside the pool basin. */
  poolTile: THREE.MeshStandardMaterial;
  /** Sports park surfaces and fences. */
  pitch: THREE.MeshStandardMaterial;
  courtClay: THREE.MeshStandardMaterial;
  courtLine: THREE.MeshStandardMaterial;
  fence: THREE.MeshStandardMaterial;
  net: THREE.MeshStandardMaterial;
  park: THREE.MeshStandardMaterial;
  flowers: THREE.MeshStandardMaterial;
  /** Communal pool water: deeper and greener than a private plunge pool. */
  poolWater: THREE.MeshStandardMaterial;
  /** Car paint variants for the parking bays. */
  carPaint: THREE.MeshStandardMaterial[];
  carGlass: THREE.MeshStandardMaterial;
  /** Stage 01 wheel hardware (fallback cars): brake disc steel and caliper. */
  brakeDisc: THREE.MeshStandardMaterial;
  caliper: THREE.MeshStandardMaterial;
}

let cached: HavenMaterials | null = null;

function standard(params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial(params);
}

/**
 * Tileable PBR sets generated in Blender (`blender/build_textures.py` ->
 * `public/textures/<name>-{albedo.jpg,normal.png,roughness.png}`). Albedo
 * averages are calibrated to the flat colours these materials had before, so
 * `color: #ffffff` keeps the palette; variants that shared one texture carry
 * a tint derived from their old colour over the measured bake average.
 * Textures load async (no suspense): materials render flat until they land.
 */
interface PbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

const pbrCache = new Map<string, PbrSet>();

function pbrSet(name: string, repeat: number): PbrSet {
  const cachedSet = pbrCache.get(name);
  if (cachedSet) return cachedSet;
  const loader = new THREE.TextureLoader();
  const make = (suffix: string, ext: string, srgb: boolean): THREE.Texture => {
    const tex =
      typeof document === "undefined"
        ? new THREE.Texture()
        : loader.load(`/textures/${name}-${suffix}.${ext}`);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat, repeat);
    tex.anisotropy = 8;
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  const set: PbrSet = {
    map: make("albedo", "jpg", true),
    normalMap: make("normal", "png", false),
    roughnessMap: make("roughness", "png", false),
  };
  pbrCache.set(name, set);
  return set;
}

function ns(scale: number): THREE.Vector2 {
  return new THREE.Vector2(scale, scale);
}

/** Shared PBR material set — created once, reused by all 13 houses. */
export function getMaterials(): HavenMaterials {
  if (cached) return cached;

  // Repeat values mirror the old canvas textures (finish() in textures.ts).
  const plasterSet = pbrSet("plaster", 2);
  const timberSet = pbrSet("timber", 2);
  const stoneSet = pbrSet("stone", 2);
  const concreteSet = pbrSet("concrete", 3);
  const asphaltSet = pbrSet("asphalt", 12);
  const grassSet = pbrSet("grass", 26);
  const gravelSet = pbrSet("gravel", 8);
  const poolTileSet = pbrSet("pooltile", 6);
  const carpaintSet = pbrSet("carpaint", 6);

  cached = {
    stone: standard({ ...stoneSet, color: new THREE.Color("#ffffff"), roughness: 1, metalness: 0.02, normalScale: ns(1) }),
    render: standard({ ...plasterSet, color: new THREE.Color("#ffffff"), roughness: 1, metalness: 0.0, normalScale: ns(0.5) }),
    renderWarm: standard({ ...plasterSet, color: new THREE.Color("#eff1f1"), roughness: 1, normalScale: ns(0.5) }),
    concrete: standard({ ...concreteSet, color: new THREE.Color("#ffffff"), roughness: 1, normalScale: ns(0.7) }),
    timber: standard({ ...timberSet, color: new THREE.Color("#ffffff"), roughness: 1, normalScale: ns(0.6) }),
    timberDark: standard({ ...timberSet, color: new THREE.Color("#7b787a"), roughness: 1, normalScale: ns(0.6) }),
    charcoal: standard({ color: new THREE.Color("#23251f"), roughness: 0.55, metalness: 0.28 }),
    metal: standard({ color: new THREE.Color("#2a2c27"), roughness: 0.32, metalness: 0.82 }),
    // Architectural glazing, not a mirror. metalness near 0 keeps the glass
    // reading as glass (a dielectric reflects 4% at normal incidence); the old
    // 0.92 made every window a black mirror with no depth. Reflections come from
    // the environment lightformers, which the low roughness keeps sharp.
    glass: standard({
      color: new THREE.Color("#243433"),
      roughness: 0.045,
      metalness: 0.12,
      transparent: true,
      opacity: 0.5,
      envMapIntensity: 2.1,
      depthWrite: false,
    }),
    interior: standard({
      color: new THREE.Color("#151612"),
      roughness: 1,
      metalness: 0,
    }),
    glassRail: standard({
      color: new THREE.Color("#aebdb7"),
      roughness: 0.12,
      metalness: 0.1,
      transparent: true,
      opacity: 0.26,
      envMapIntensity: 1,
    }),
    asphalt: standard({ ...asphaltSet, color: new THREE.Color("#ffffff"), roughness: 1, normalScale: ns(0.4) }),
    grass: standard({ ...grassSet, color: new THREE.Color("#ffffff"), roughness: 1, normalScale: ns(0.35) }),
    lawn: standard({ ...grassSet, color: new THREE.Color("#e7ece1"), roughness: 1, normalScale: ns(0.35) }),
    gravel: standard({ ...gravelSet, color: new THREE.Color("#ffffff"), roughness: 1, normalScale: ns(1) }),
    deck: standard({ ...timberSet, color: new THREE.Color("#ffffff"), roughness: 1, normalScale: ns(0.6) }),
    hedge: standard({ color: new THREE.Color("#4d5e3a"), roughness: 0.86, envMapIntensity: 1.05 }),
    trunk: standard({ color: new THREE.Color("#5d4a37"), roughness: 0.95 }),
    // Softer roughness with a touch of environment response so canopies catch
    // the sun instead of reading as flat matte blobs.
    foliage: [
      standard({ color: new THREE.Color("#5b7742"), roughness: 0.78, metalness: 0.02, flatShading: true, envMapIntensity: 1.2 }),
      standard({ color: new THREE.Color("#6b8749"), roughness: 0.76, metalness: 0.02, flatShading: true, envMapIntensity: 1.2 }),
      standard({ color: new THREE.Color("#7b9552"), roughness: 0.74, metalness: 0.02, flatShading: true, envMapIntensity: 1.25 }),
    ],
    white: standard({ color: new THREE.Color("#f1eee5"), roughness: 0.9 }),
    sand: standard({ color: new THREE.Color("#c7a77a"), roughness: 0.8 }),
    water: standard({
      color: new THREE.Color("#4f9fae"),
      roughness: 0.06,
      metalness: 0.55,
      transparent: true,
      opacity: 0.9,
      envMapIntensity: 1.5,
    }),
    glassNight: standard({
      color: new THREE.Color("#2b2417"),
      emissive: new THREE.Color("#ffbf7a"),
      emissiveIntensity: 0.95,
      roughness: 0.28,
      metalness: 0.35,
      transparent: true,
      opacity: 0.94,
    }),
    waterNight: standard({
      color: new THREE.Color("#12333d"),
      emissive: new THREE.Color("#1d7c93"),
      emissiveIntensity: 0.55,
      roughness: 0.08,
      metalness: 0.6,
      transparent: true,
      opacity: 0.92,
      envMapIntensity: 1.1,
    }),
    lampGlass: standard({
      color: new THREE.Color("#fff3d6"),
      emissive: new THREE.Color("#ffc987"),
      emissiveIntensity: 0.25,
      roughness: 0.35,
    }),
    poolLight: standard({
      color: new THREE.Color("#bff0ff"),
      emissive: new THREE.Color("#7fdcff"),
      emissiveIntensity: 2.4,
      toneMapped: false,
    }),
    poolTile: standard({
      ...poolTileSet,
      color: new THREE.Color("#ffffff"),
      roughness: 1,
      metalness: 0.06,
      envMapIntensity: 1.15,
      normalScale: ns(0.9),
    }),
    pitch: standard({ ...grassSet, color: new THREE.Color("#adfad1"), roughness: 1, normalScale: ns(0.35) }),
    courtClay: standard({ ...concreteSet, color: new THREE.Color("#c77458"), roughness: 1, normalScale: ns(0.7) }),
    courtLine: standard({ color: new THREE.Color("#f4f6f3"), roughness: 0.6, emissive: new THREE.Color("#22301f"), emissiveIntensity: 0.05 }),
    fence: standard({
      color: new THREE.Color("#2c3230"),
      roughness: 0.7,
      metalness: 0.2,
      transparent: true,
      opacity: 0.26,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    net: standard({
      color: new THREE.Color("#e8ece8"),
      roughness: 0.9,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    park: standard({ ...grassSet, color: new THREE.Color("#e7faed"), roughness: 1, normalScale: ns(0.35) }),
    flowers: standard({ color: new THREE.Color("#ffffff"), roughness: 0.85, emissive: new THREE.Color("#3a2233"), emissiveIntensity: 0.12 }),
    poolWater: standard({
      color: new THREE.Color("#3f96a8"),
      roughness: 0.05,
      metalness: 0.45,
      transparent: true,
      opacity: 0.94,
      envMapIntensity: 1.45,
    }),
    // The three colours the cars are painted in: Ferrari's Rosso Corsa, Grigio
    // Titanio and Blu Tour de France. Three materials, not ten — each extra paint
    // is another draw call on every plot.
    // Stage 02: physical paint — clearcoat over a metallic-flake base. The
    // roughness map carries the absolute base roughness (0.30-0.38, matching
    // the GLB export), so `roughness: 1` here is the multiplier, not the look.
    carPaint: ["#8f1216", "#8d9094", "#1d3050"].map(
      (hex) =>
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(hex),
          metalness: 0.25,
          roughness: 1.0,
          clearcoat: 1.0,
          clearcoatRoughness: 0.05,
          envMapIntensity: 1.4,
          map: carpaintSet.map,
          roughnessMap: carpaintSet.roughnessMap,
          normalMap: carpaintSet.normalMap,
          normalScale: ns(0.5),
        }),
    ),
    carGlass: new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#0e1418"),
      roughness: 0.04,
      metalness: 0.72,
      clearcoat: 0.6,
      clearcoatRoughness: 0.03,
      envMapIntensity: 1.5,
      transparent: true,
      opacity: 0.9,
    }),
    brakeDisc: standard({ color: new THREE.Color("#9aa0a4"), roughness: 0.38, metalness: 0.9 }),
    caliper: new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#a81f1f"),
      roughness: 0.42,
      metalness: 0.2,
      clearcoat: 0.5,
      clearcoatRoughness: 0.25,
    }),
  };
  return cached;
}

export interface InteriorMaterials {
  wall: THREE.MeshStandardMaterial;
  wallWarm: THREE.MeshStandardMaterial;
  oak: THREE.MeshStandardMaterial;
  walnut: THREE.MeshStandardMaterial;
  marble: THREE.MeshStandardMaterial;
  porcelain: THREE.MeshStandardMaterial;
  tile: THREE.MeshStandardMaterial;
  linen: THREE.MeshStandardMaterial;
  boucle: THREE.MeshStandardMaterial;
  charcoal: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial;
  ceramic: THREE.MeshStandardMaterial;
  plant: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  mirror: THREE.MeshStandardMaterial;
  rug: THREE.MeshStandardMaterial;
  duvet: THREE.MeshStandardMaterial;
  stone: THREE.MeshStandardMaterial;
}

let cachedInterior: InteriorMaterials | null = null;

export function getInteriorMaterials(): InteriorMaterials {
  if (cachedInterior) return cachedInterior;
  const plasterSet = pbrSet("plaster", 2);
  const timberSet = pbrSet("timber", 2);
  cachedInterior = {
    wall: standard({ ...plasterSet, color: new THREE.Color("#ffffff"), roughness: 1, normalScale: ns(0.5) }),
    wallWarm: standard({ ...plasterSet, color: new THREE.Color("#f7f8fd"), roughness: 1, normalScale: ns(0.5) }),
    oak: standard({ ...timberSet, color: new THREE.Color("#ffffff"), roughness: 1, normalScale: ns(0.6) }),
    walnut: standard({ ...timberSet, color: new THREE.Color("#84808d"), roughness: 1, normalScale: ns(0.6) }),
    marble: standard({ color: new THREE.Color("#e8e3d8"), roughness: 0.28, metalness: 0.05 }),
    porcelain: standard({ color: new THREE.Color("#f4f2ec"), roughness: 0.35 }),
    tile: standard({ color: new THREE.Color("#d9d4c8"), roughness: 0.55 }),
    linen: standard({ color: new THREE.Color("#e2dbcb"), roughness: 0.95 }),
    boucle: standard({ color: new THREE.Color("#d6d0c0"), roughness: 1 }),
    charcoal: standard({ color: new THREE.Color("#33352f"), roughness: 0.8 }),
    steel: standard({ color: new THREE.Color("#9aa0a0"), roughness: 0.35, metalness: 0.8 }),
    ceramic: standard({ color: new THREE.Color("#f0ede5"), roughness: 0.25 }),
    plant: standard({ color: new THREE.Color("#4c6337"), roughness: 0.9, flatShading: true }),
    glass: standard({
      color: new THREE.Color("#b8c8c6"),
      roughness: 0.05,
      metalness: 0.4,
      transparent: true,
      opacity: 0.18,
      envMapIntensity: 1,
    }),
    mirror: standard({ color: new THREE.Color("#cfd8d5"), roughness: 0.03, metalness: 0.95 }),
    rug: standard({ color: new THREE.Color("#cfc6b3"), roughness: 1 }),
    duvet: standard({ color: new THREE.Color("#f0ece1"), roughness: 0.95 }),
    stone: standard({ color: new THREE.Color("#c9c1b0"), roughness: 0.8 }),
  };
  return cachedInterior;
}

export function disposeSharedMaterials(): void {
  if (cached) {
    for (const value of Object.values(cached)) {
      if (Array.isArray(value)) value.forEach((m) => m.dispose());
      else value.dispose();
    }
    cached = null;
  }
  if (cachedInterior) {
    for (const value of Object.values(cachedInterior)) value.dispose();
    cachedInterior = null;
  }
}
