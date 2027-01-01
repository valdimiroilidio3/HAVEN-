"use client";

import * as React from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { SUN_POSITION, type TimeOfDay } from "./environment";

/**
 * Real (procedural volumetric-style) clouds over the physical sky.
 *
 * A BackSide dome whose fragment shader projects the view ray onto a cloud
 * plane overhead and shades multi-octave value noise as cumulus: density
 * thresholding for coverage, a sun-offset density sample for the bright
 * silver lining on the sun side of each puff, forward-scatter glow around
 * the sun, and a slow wind drift animated in `useFrame`. The dome sits
 * inside the drei Sky box; a horizon fade blends its edge into the sky.
 *
 * Day only (the night sky is stars + moon) and skipped on lowQuality —
 * the FBM runs per sky pixel. Clouds do not cast shadows into the scene.
 */

export interface CloudTheme {
  /** FBM level above which sky is covered (higher = clearer). */
  coverage: number;
  /** Overall alpha multiplier. */
  opacity: number;
  /** Lit cloud tops/edges (sRGB hex; converted to linear by THREE.Color). */
  litColor: string;
  /** Shadowed undersides. */
  shadowColor: string;
  /** Warm forward-scatter tint around the sun. */
  sunTint: string;
  /** Wind drift speed multiplier. */
  windSpeed: number;
}

export const CLOUD_PARAMS: Record<TimeOfDay, CloudTheme> = {
  morning: {
    coverage: 0.42,
    opacity: 0.78,
    litColor: "#fff3df",
    shadowColor: "#93a7ba",
    sunTint: "#ffcf9e",
    windSpeed: 0.8,
  },
  day: {
    coverage: 0.5,
    opacity: 0.92,
    litColor: "#f6f1e6",
    shadowColor: "#8ea3ba",
    sunTint: "#ffcf9e",
    windSpeed: 1,
  },
  golden: {
    coverage: 0.48,
    opacity: 0.88,
    litColor: "#ffe3bd",
    shadowColor: "#7f8699",
    sunTint: "#ffb36b",
    windSpeed: 0.9,
  },
  dusk: {
    coverage: 0.52,
    opacity: 0.9,
    litColor: "#f4a982",
    shadowColor: "#596276",
    sunTint: "#ff9a63",
    windSpeed: 0.7,
  },
  night: {
    coverage: 0.5,
    opacity: 0,
    litColor: "#20262e",
    shadowColor: "#10141a",
    sunTint: "#26303e",
    windSpeed: 1,
  },
};

export function cloudParamsFor(time: TimeOfDay): CloudTheme {
  return CLOUD_PARAMS[time];
}

export const CLOUD_VERTEX_SHADER = /* glsl */ `
varying vec3 vDir;

void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const CLOUD_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform float uCoverage;
uniform float uOpacity;
uniform vec3 uSunDir;
uniform vec3 uLitColor;
uniform vec3 uShadowColor;
uniform vec3 uSunTint;
uniform vec2 uWind;

varying vec3 vDir;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    v += amp * vnoise(p);
    p = rot * p * 2.03;
    amp *= 0.5;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vDir);

  // Fade out at the horizon so the dome edge melts into the physical sky.
  float horizon = smoothstep(0.015, 0.14, dir.y);
  if (horizon <= 0.0) discard;

  // Project the view ray onto the cloud plane overhead.
  float y = max(dir.y, 0.06);
  vec2 uv = dir.xz / y;
  uv = uv * 0.8 + uTime * uWind + vec2(3.7, 1.3);

  float base = fbm(uv);
  float detail = fbm(uv * 2.7 - uTime * (uWind * 0.6));
  float f = base * 0.78 + detail * 0.34;

  float dens = smoothstep(uCoverage, uCoverage + 0.22, f);
  if (dens <= 0.001) discard;

  // Silver lining: sample the same field offset toward the sun across the
  // plane. Where density falls toward the sun, that rim faces the sun and
  // lights up; where it rises, the rim is in shadow.
  vec2 sunUv = normalize(uSunDir.xz + vec2(0.00001)) / max(uSunDir.y, 0.25);
  float fSun = fbm(uv + sunUv * 0.35);
  float lit = clamp(0.5 + (f - fSun) * 2.1 - (f - 0.5) * 0.35, 0.0, 1.0);

  // Forward scattering: bright halo when looking toward the sun.
  float mu = max(dot(dir, uSunDir), 0.0);
  float glow = pow(mu, 6.0) * 0.4 + pow(mu, 48.0) * 0.7;

  vec3 col = mix(uShadowColor, uLitColor, lit);
  col += uSunTint * glow * (0.35 + 0.65 * dens);

  gl_FragColor = vec4(col, dens * uOpacity * horizon);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function Clouds({
  time,
  lowQuality,
  sunPosition = SUN_POSITION,
}: {
  time: TimeOfDay;
  lowQuality: boolean;
  /** Direction of the visible sun for this lighting preset. */
  sunPosition?: [number, number, number];
}) {
  const material = React.useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: CLOUD_VERTEX_SHADER,
        fragmentShader: CLOUD_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
        uniforms: {
          uTime: { value: 0 },
          uCoverage: { value: 0.5 },
          uOpacity: { value: 0 },
          uSunDir: { value: new THREE.Vector3(...sunPosition).normalize() },
          uLitColor: { value: new THREE.Color("#f6f1e6") },
          uShadowColor: { value: new THREE.Color("#8ea3ba") },
          uSunTint: { value: new THREE.Color("#ffcf9e") },
          uWind: { value: new THREE.Vector2(0.012, 0.005) },
        },
      }),
    [],
  );

  React.useEffect(() => {
    const params = cloudParamsFor(time);
    material.uniforms.uCoverage!.value = params.coverage;
    material.uniforms.uOpacity!.value = params.opacity;
    (material.uniforms.uLitColor!.value as THREE.Color).set(params.litColor);
    (material.uniforms.uShadowColor!.value as THREE.Color).set(params.shadowColor);
    (material.uniforms.uSunTint!.value as THREE.Color).set(params.sunTint);
    (material.uniforms.uWind!.value as THREE.Vector2).set(0.012 * params.windSpeed, 0.005 * params.windSpeed);
    (material.uniforms.uSunDir!.value as THREE.Vector3).copy(new THREE.Vector3(...sunPosition).normalize());
  }, [material, time, sunPosition]);

  React.useEffect(() => () => material.dispose(), [material]);

  useFrame((state) => {
    material.uniforms.uTime!.value = state.clock.elapsedTime;
  });

  if (lowQuality) return null;

  return (
    <mesh material={material} renderOrder={2} frustumCulled={false}>
      <sphereGeometry args={[1400, 32, 20]} />
    </mesh>
  );
}
