import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildCanopies } from "../src/components/three/vegetation";
import { CLOUD_PARAMS } from "../src/components/three/site/Clouds";
import { THEMES, TIME_PRESETS, isLitTime, isNightTime } from "../src/components/three/site/environment";
import { interiorPaletteFor } from "../src/components/three/InteriorScene";
import { PLANTING_BEDS, TREE_KINDS } from "../src/lib/3d/site";

/**
 * The photorealism slice: selectable lighting presets driven by one theme
 * (sun position/colour, physical sky, fog, exposure, environment), dusk
 * behaviour, a cork-oak species in the Mediterranean mix, and the wiring
 * that connects presets/viewpoints/doors to the viewers. Pixel proof needs
 * a GPU browser; these tests pin the contracts the renderer consumes.
 */

const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
const sunElevation = (id: keyof typeof THEMES) => {
  const [x, y, z] = THEMES[id].sun;
  return y / Math.hypot(x, y, z);
};

describe("lighting presets", () => {
  it("offers morning, midday, golden hour, dusk and night", () => {
    expect(TIME_PRESETS.map((preset) => preset.id)).toEqual(["morning", "day", "golden", "dusk", "night"]);
  });

  it("walks the sun down from midday through golden hour to dusk", () => {
    expect(sunElevation("day")).toBeGreaterThan(sunElevation("morning"));
    expect(sunElevation("morning")).toBeGreaterThan(sunElevation("golden"));
    expect(sunElevation("golden")).toBeGreaterThan(sunElevation("dusk"));
    expect(sunElevation("dusk")).toBeGreaterThan(0);
  });

  it("warms the sun colour toward golden hour and dusk", () => {
    for (const id of ["morning", "golden", "dusk"] as const) {
      const color = THEMES[id].sunColor;
      expect(channel(color, 0), id).toBeGreaterThan(channel(color, 1));
      expect(channel(color, 1), id).toBeGreaterThan(channel(color, 2));
    }
  });

  it("keeps every exposure inside a photographic band (no blown facades)", () => {
    for (const theme of Object.values(THEMES)) {
      expect(theme.exposure).toBeGreaterThanOrEqual(0.9);
      expect(theme.exposure).toBeLessThanOrEqual(1.25);
    }
  });

  it("switches lamps and lit glazing on only at dusk and night", () => {
    expect(isLitTime("morning")).toBe(false);
    expect(isLitTime("day")).toBe(false);
    expect(isLitTime("golden")).toBe(false);
    expect(isLitTime("dusk")).toBe(true);
    expect(isLitTime("night")).toBe(true);
    expect(isNightTime("dusk")).toBe(false);
    for (const [id, theme] of Object.entries(THEMES)) {
      expect(theme.lit, id).toBe(isLitTime(id as keyof typeof THEMES));
    }
  });

  it("gives dusk a low, long-shadow sun and a dimmer fill than midday", () => {
    expect(THEMES.dusk.sunIntensity).toBeLessThan(THEMES.golden.sunIntensity);
    expect(THEMES.dusk.fillIntensity).toBeLessThan(THEMES.day.fillIntensity);
    expect(THEMES.golden.sunIntensity).toBeGreaterThan(THEMES.day.sunIntensity);
  });
});

describe("clouds follow the preset", () => {
  it("keeps visible clouds from morning through dusk and none at night", () => {
    for (const id of ["morning", "day", "golden", "dusk"] as const) {
      expect(CLOUD_PARAMS[id].opacity, id).toBeGreaterThan(0.7);
      for (let i = 0; i < 3; i++) {
        expect(channel(CLOUD_PARAMS[id].litColor, i), id).toBeGreaterThan(channel(CLOUD_PARAMS[id].shadowColor, i));
      }
    }
    expect(CLOUD_PARAMS.night.opacity).toBe(0);
  });
});

describe("interior palette follows the preset", () => {
  it("warms the interior sun at golden hour and raises glow after dark", () => {
    expect(interiorPaletteFor("golden").sunIntensity).toBeGreaterThan(interiorPaletteFor("day").sunIntensity);
    expect(interiorPaletteFor("golden").sunColor).toBe(THEMES.golden.sunColor);
    expect(interiorPaletteFor("dusk").glowScale).toBeGreaterThan(interiorPaletteFor("day").glowScale);
    expect(interiorPaletteFor("night").glowScale).toBeGreaterThan(interiorPaletteFor("dusk").glowScale);
    expect(interiorPaletteFor("night").background).toBe("#141a22");
  });
});

describe("Mediterranean planting", () => {
  it("plants cork oak alongside olive and poplar in the authored beds", () => {
    expect(TREE_KINDS).toContain("cork");
    const mix = PLANTING_BEDS.flatMap((bed) => bed.mix);
    expect(mix).toContain("cork");
    expect(mix).toContain("olive");
    expect(mix).toContain("poplar");
  });

  it("builds the cork canopy as a wide umbrella, wider than it is tall", () => {
    const canopies = buildCanopies();
    try {
      const box = new THREE.Box3().setFromObject(new THREE.Mesh(canopies.cork.geometry));
      const size = box.getSize(new THREE.Vector3());
      expect(size.x).toBeGreaterThan(size.y * 1.8);
      expect(canopies.cork.radius).toBeGreaterThan(canopies.broadleaf.radius);
    } finally {
      for (const build of Object.values(canopies)) build.geometry.dispose();
    }
  });
});

describe("viewer wiring", () => {
  const read = (relative: string) => readFileSync(join(process.cwd(), relative), "utf8");

  it("drives the physical sky and clouds from the active theme", () => {
    const scene = read("src/components/three/SiteScene.tsx");
    expect(scene).toContain("sunPosition={theme.sun}");
    expect(scene).toContain("theme.skyRayleigh");
    expect(scene).toContain("isLitTime(timeOfDay)");
  });

  it("offers lighting presets and house viewpoints in the masterplan viewer", () => {
    const viewer = read("src/components/viewer/CondominiumExperience.tsx");
    expect(viewer).toContain("TIME_PRESETS.map");
    expect(viewer).toContain("HOUSE_VIEW_OPTIONS");
    expect(viewer).toContain("screenSpacePanning={false}");
    expect(viewer).toContain("usePrefersReducedMotion");
  });

  it("honours per-tree variants so neighbouring crowns differ", () => {
    expect(read("src/components/three/site/Landscape.tsx")).toContain("variantScale");
  });

  it("adds skirting boards and linen curtains to the interiors", () => {
    const interior = read("src/components/three/InteriorScene.tsx");
    expect(interior).toContain("skirtingSides");
    expect(interior).toContain("Linen curtains");
    expect(interior).toContain("interiorPaletteFor");
  });

  it("names the commercial status in the 3D label, not colour alone", () => {
    expect(read("src/components/three/HouseExterior.tsx")).toContain("PROPERTY_STATUS_LABELS[property.status]");
  });

  it("explains the 13-home composition vs the published subset", () => {
    expect(read("src/app/page.tsx")).toContain("Composition counts above (13 homes)");
    const properties = read("src/app/properties/page.tsx");
    expect(properties).toContain("withheld from the public listing");
    expect(properties).toContain("are demonstration details, not confirmed commercial contacts");
  });
});
