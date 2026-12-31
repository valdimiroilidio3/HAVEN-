"use client";

import * as React from "react";
import * as THREE from "three";
import { Environment, Lightformer } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { lampPositions, plotFootprints } from "@/lib/3d/site";
import { getMaterials } from "../materials";

/** Every sixth lamp casts light; the rest are emissive meshes only. */
const LIT_LAMPS = 6;

/**
 * Light and atmosphere: the day/night themes, the sun rig, the moon, and the
 * street lighting that has to agree with the lamp placement rules.
 */

export const SUN_POSITION: [number, number, number] = [-70, 55, -90];
const MOON_POSITION: [number, number, number] = [-58, 46, 74];

export type TimeOfDay = "morning" | "day" | "golden" | "dusk" | "night";

export interface TimePreset {
  id: TimeOfDay;
  label: string;
  description: string;
}

/** Selectable architectural lighting environments. `day` is kept as the
 *  neutral midday state the scene was first tuned under. */
export const TIME_PRESETS: TimePreset[] = [
  { id: "morning", label: "Morning", description: "Low warm sun, clear air" },
  { id: "day", label: "Midday", description: "Neutral high daylight" },
  { id: "golden", label: "Golden hour", description: "Long shadows and warm grazing light" },
  { id: "dusk", label: "Dusk", description: "Last light with lamps and interiors lit" },
  { id: "night", label: "Night", description: "Moonlight, street lamps and lit glazing" },
];

/** Lamps, lit glazing and interior glow are on at dusk and at night. */
export function isLitTime(time: TimeOfDay): boolean {
  return time === "dusk" || time === "night";
}

export function isNightTime(time: TimeOfDay): boolean {
  return time === "night";
}

export interface SceneTheme {
  background: string;
  fog: [string, number, number];
  ambient: number;
  ambientColor: string;
  hemisphere: number;
  hemisphereSky: string;
  hemisphereGround: string;
  sun: [number, number, number];
  sunIntensity: number;
  sunColor: string;
  /** Secondary cool fill, strongest by day and almost gone at dusk. */
  fillIntensity: number;
  exposure: number;
  /** drei Sky parameters, driven by the same preset as the light rig. */
  skyTurbidity: number;
  skyRayleigh: number;
  mieCoefficient: number;
  mieDirectionalG: number;
  /** Environment-map lightformers: key follows the sun side, fill is sky bounce. */
  envBackground: string;
  envKeyColor: string;
  envKeyIntensity: number;
  envFillColor: string;
  envFillIntensity: number;
  /** Street lamps, lit glazing and porch lights are visible. */
  lit: boolean;
}

export const THEMES: Record<TimeOfDay, SceneTheme> = {
  morning: {
    background: "#d6ddd3",
    fog: ["#d9dfd4", 170, 450],
    ambient: 0.34,
    ambientColor: "#f2ead8",
    hemisphere: 0.66,
    hemisphereSky: "#e3ebee",
    hemisphereGround: "#77705c",
    sun: [95, 42, -65],
    sunIntensity: 2.55,
    sunColor: "#ffd9ac",
    fillIntensity: 0.55,
    exposure: 1.0,
    skyTurbidity: 4,
    skyRayleigh: 1.1,
    mieCoefficient: 0.005,
    mieDirectionalG: 0.8,
    envBackground: "#d3ddd8",
    envKeyColor: "#ffe3ba",
    envKeyIntensity: 2.0,
    envFillColor: "#dbe7ea",
    envFillIntensity: 0.9,
    lit: false,
  },
  day: {
    background: "#cfd6d1",
    fog: ["#cfd6d1", 180, 460],
    ambient: 0.3,
    ambientColor: "#f0ece0",
    hemisphere: 0.72,
    hemisphereSky: "#dfe7ea",
    hemisphereGround: "#6f6a54",
    sun: SUN_POSITION,
    sunIntensity: 2.75,
    sunColor: "#ffe4bd",
    fillIntensity: 0.6,
    exposure: 1.04,
    skyTurbidity: 5,
    skyRayleigh: 1.4,
    mieCoefficient: 0.006,
    mieDirectionalG: 0.82,
    envBackground: "#cdd6d8",
    envKeyColor: "#fff0d6",
    envKeyIntensity: 2.2,
    envFillColor: "#dbe7ea",
    envFillIntensity: 1.1,
    lit: false,
  },
  golden: {
    background: "#e7c9a5",
    fog: ["#e9cda9", 150, 430],
    ambient: 0.26,
    ambientColor: "#e8c9a8",
    hemisphere: 0.52,
    hemisphereSky: "#f2d5b4",
    hemisphereGround: "#6f6250",
    sun: [-115, 24, -45],
    sunIntensity: 3.05,
    sunColor: "#ffb36b",
    fillIntensity: 0.35,
    exposure: 0.98,
    skyTurbidity: 6,
    skyRayleigh: 2.3,
    mieCoefficient: 0.008,
    mieDirectionalG: 0.85,
    envBackground: "#e3c8a8",
    envKeyColor: "#ffc07a",
    envKeyIntensity: 2.4,
    envFillColor: "#b7c4cc",
    envFillIntensity: 0.55,
    lit: false,
  },
  dusk: {
    background: "#b99b93",
    fog: ["#c7a08d", 130, 390],
    ambient: 0.18,
    ambientColor: "#8d94ad",
    hemisphere: 0.34,
    hemisphereSky: "#7283a6",
    hemisphereGround: "#4a4438",
    sun: [-125, 8, -25],
    sunIntensity: 1.05,
    sunColor: "#ff8f5e",
    fillIntensity: 0.12,
    exposure: 1.02,
    skyTurbidity: 8,
    skyRayleigh: 3,
    mieCoefficient: 0.01,
    mieDirectionalG: 0.88,
    envBackground: "#6f7284",
    envKeyColor: "#ff9a63",
    envKeyIntensity: 1.0,
    envFillColor: "#33415e",
    envFillIntensity: 0.5,
    lit: true,
  },
  night: {
    background: "#0b1016",
    fog: ["#0b1016", 150, 400],
    ambient: 0.14,
    ambientColor: "#8fa0bd",
    hemisphere: 0.22,
    hemisphereSky: "#33415c",
    hemisphereGround: "#1b1d17",
    sun: MOON_POSITION,
    sunIntensity: 0.7,
    sunColor: "#b9cbe8",
    fillIntensity: 0.22,
    exposure: 1.18,
    skyTurbidity: 3,
    skyRayleigh: 0.6,
    mieCoefficient: 0.002,
    mieDirectionalG: 0.7,
    envBackground: "#0e1622",
    envKeyColor: "#3d5170",
    envKeyIntensity: 0.35,
    envFillColor: "#2b3a52",
    envFillIntensity: 0.22,
    lit: true,
  },
};


export function Exposure({ value }: { value: number }) {
  const gl = useThree((state) => state.gl);
  React.useEffect(() => {
    gl.toneMappingExposure = value;
  }, [gl, value]);
  return null;
}

export function Moon() {
  return (
    <group position={[-90, 96, -150]}>
      <mesh>
        <sphereGeometry args={[7.5, 32, 24]} />
        <meshBasicMaterial color="#e9eef8" toneMapped={false} />
      </mesh>
      <mesh scale={2.4}>
        <sphereGeometry args={[7.5, 24, 18]} />
        <meshBasicMaterial color="#8097c4" transparent opacity={0.12} toneMapped={false} />
      </mesh>
    </group>
  );
}

export function StreetLamps({
  night,
  lowQuality,
  exclude,
}: {
  night: boolean;
  lowQuality: boolean;
  exclude: ReturnType<typeof plotFootprints>;
}) {
  const m = getMaterials();
  const lamps = React.useMemo(() => lampPositions(exclude), [exclude]);
  const globe = m.lampGlass;
  React.useEffect(() => {
    globe.emissiveIntensity = night ? 2.4 : 0.2;
    globe.needsUpdate = true;
  }, [globe, night]);
  return (
    <group>
      {lamps.map((lamp, i) => (
        <group key={i} position={[lamp.x, 0, lamp.z]}>
          <mesh position={[0, 2.1, 0]} material={m.metal} castShadow receiveShadow>
            <cylinderGeometry args={[0.05, 0.07, 4.2, 8]} />
          </mesh>
          <mesh position={[0, 4.25, 0]} material={globe}>
            <sphereGeometry args={[0.16, 12, 10]} />
          </mesh>
          {night && !lowQuality && i % LIT_LAMPS === 0 && (
            <pointLight position={[0, 4.1, 0]} intensity={3.4} distance={14} decay={2} color="#ffbe83" />
          )}
        </group>
      ))}
    </group>
  );
}

export function Lighting({ lowQuality, time }: { lowQuality: boolean; time: TimeOfDay }) {
  const theme = THEMES[time];
  const night = isNightTime(time);
  // The environment key light sits on the same side as the sun/moon, so glass
  // and car paint reflect from where the visible light actually comes from.
  const sunDir = React.useMemo(() => new THREE.Vector3(...theme.sun).normalize(), [theme.sun]);
  return (
    <>
      <ambientLight intensity={theme.ambient} color={theme.ambientColor} />
      <hemisphereLight args={[theme.hemisphereSky, theme.hemisphereGround, theme.hemisphere]} />
      <directionalLight
        position={theme.sun}
        intensity={theme.sunIntensity}
        color={theme.sunColor}
        castShadow
        shadow-mapSize-width={lowQuality ? 1024 : 3072}
        shadow-mapSize-height={lowQuality ? 1024 : 3072}
        shadow-camera-left={-118}
        shadow-camera-right={112}
        shadow-camera-top={96}
        shadow-camera-bottom={-92}
        shadow-camera-near={1}
        shadow-camera-far={420}
        shadow-bias={-0.0002}
        shadow-normalBias={0.07}
      />
      {!night && <directionalLight position={[40, 18, -50]} intensity={theme.fillIntensity} color="#cfd9e0" />}
      {night && <directionalLight position={[40, 18, -50]} intensity={0.22} color="#6f86b6" />}
      <Environment resolution={lowQuality ? 64 : 128} frames={1}>
        <color attach="background" args={[theme.envBackground]} />
        <Lightformer intensity={theme.envKeyIntensity} position={[sunDir.x * 25, 10, sunDir.z * 25]} scale={[30, 20, 1]} color={theme.envKeyColor} />
        <Lightformer intensity={theme.envFillIntensity} position={[-25, 8, 12]} scale={[16, 10, 1]} color={theme.envFillColor} />
        <Lightformer intensity={theme.envFillIntensity * 0.65} position={[20, 5, 20]} scale={[18, 8, 1]} color={theme.envFillColor} />
      </Environment>
    </>
  );
}
