import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CLOUD_FRAGMENT_SHADER,
  CLOUD_PARAMS,
  CLOUD_VERTEX_SHADER,
  cloudParamsFor,
} from "../src/components/three/site/Clouds";

/**
 * The cloud dome is a fullscreen shader, so it cannot be rendered in this
 * environment (no GPU). What can be pinned without one: the theme contract
 * (day clouds visible, night fully clear), the shader structure (FBM field,
 * sun-lit rim, horizon fade, pipeline-matched output), and the wiring into
 * the day sky of SiteScene. Visual proof happens in the browser preview.
 */

describe("cloud theme params", () => {
  it("shows drifting cumulus by day and none at night", () => {
    expect(cloudParamsFor("day").opacity).toBeGreaterThan(0.8);
    expect(cloudParamsFor("night").opacity).toBe(0);
    expect(CLOUD_PARAMS.day.coverage).toBeGreaterThan(0.3);
    expect(CLOUD_PARAMS.day.coverage).toBeLessThan(0.7);
    expect(CLOUD_PARAMS.day.windSpeed).toBeGreaterThan(0);
  });

  it("keeps lit tops brighter than shadowed undersides", () => {
    const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    for (let i = 0; i < 3; i++) {
      expect(channel(CLOUD_PARAMS.day.litColor, i)).toBeGreaterThan(channel(CLOUD_PARAMS.day.shadowColor, i));
    }
  });
});

describe("cloud shader structure", () => {
  it("vertex shader passes the dome direction to the fragment stage", () => {
    expect(CLOUD_VERTEX_SHADER).toContain("varying vec3 vDir");
    expect(CLOUD_VERTEX_SHADER).toContain("vDir = position");
    expect(CLOUD_VERTEX_SHADER).toContain("gl_Position");
  });

  it("fragment shader builds density from multi-octave noise", () => {
    expect(CLOUD_FRAGMENT_SHADER).toContain("float fbm(");
    expect(CLOUD_FRAGMENT_SHADER).toContain("for (int i = 0; i < 5; i++)");
    expect(CLOUD_FRAGMENT_SHADER).toContain("smoothstep(uCoverage");
  });

  it("lights the sun-facing rim and adds forward scatter", () => {
    expect(CLOUD_FRAGMENT_SHADER).toContain("fbm(uv + sunUv");
    expect(CLOUD_FRAGMENT_SHADER).toContain("pow(mu, 48.0)");
    expect(CLOUD_FRAGMENT_SHADER).toContain("uSunDir");
  });

  it("fades at the horizon and discards empty sky", () => {
    expect(CLOUD_FRAGMENT_SHADER).toContain("horizon");
    expect(CLOUD_FRAGMENT_SHADER).toContain("discard");
  });

  it("outputs through the renderer's tone mapping and colour space", () => {
    expect(CLOUD_FRAGMENT_SHADER).toContain("#include <tonemapping_fragment>");
    expect(CLOUD_FRAGMENT_SHADER).toContain("#include <colorspace_fragment>");
    expect(CLOUD_FRAGMENT_SHADER).toContain("gl_FragColor");
  });

  it("declares every uniform the component drives", () => {
    for (const name of ["uTime", "uCoverage", "uOpacity", "uSunDir", "uLitColor", "uShadowColor", "uSunTint", "uWind"]) {
      expect(CLOUD_FRAGMENT_SHADER, name).toContain(`uniform` + " " + (name.includes("Color") || name.includes("Tint") ? "vec3" : name === "uWind" ? "vec2" : name === "uSunDir" ? "vec3" : "float") + ` ${name};`);
    }
  });
});

describe("scene wiring", () => {
  it("renders the cloud dome in the day branch beside the physical sky", () => {
    const source = readFileSync(join(process.cwd(), "src/components/three/SiteScene.tsx"), "utf8");
    expect(source).toContain("<Clouds");
    expect(source).toContain("<Sky");
    expect(source).toContain('from "./site/Clouds"');
  });

  it("skips the dome on lowQuality instead of paying per-pixel FBM", () => {
    const source = readFileSync(join(process.cwd(), "src/components/three/site/Clouds.tsx"), "utf8");
    expect(source).toContain("if (lowQuality) return null");
  });
});
