"use client";

import * as React from "react";
import * as THREE from "three";
import { carParts, carSpec } from "@/lib/3d/car";
import type { PartMaterial } from "@/lib/3d/parts";
import { PARKING, PARKING_CARS, parkingBays, type ParkingBay } from "@/lib/3d/site";
import { getMaterials } from "../materials";
import { AssetBoundary } from "../AssetBoundary";
import { CommunalBlenderCars } from "./BlenderCars";
import { mergePartsByMaterial } from "./plot-geometry";

/**
 * Communal visitor parking (south-east corner; geometry in `site.ts`).
 *
 * One asphalt court with ten marked bays and a single access strip from the
 * ring's south carriageway. Like every plot driveway it crosses the ring
 * footpath once, at the strip's mouth; kerbs break there so pedestrians keep
 * priority. Cars follow the same rule as the plots: Blender GLBs when assets
 * load and quality allows, merged procedural cars otherwise.
 */

interface LineSegment {
  x: number;
  z: number;
  w: number;
  d: number;
}

/** Bay divider + back lines for both rows, derived from the bay layout. */
function bayMarkings(bays: ParkingBay[]): LineSegment[] {
  const lines: LineSegment[] = [];
  const width = 0.12;
  for (const row of ["north", "south"] as const) {
    const rowBays = bays.filter((bay) => bay.row === row).sort((a, b) => a.x - b.x);
    if (!rowBays.length) continue;
    const zBack = row === "north" ? PARKING.pad.minZ : PARKING.pad.maxZ;
    const zInner = row === "north" ? PARKING.pad.minZ + PARKING.bayDepth : PARKING.pad.maxZ - PARKING.bayDepth;
    const zCentre = (zBack + zInner) / 2;
    const backZ = row === "north" ? zBack + 0.08 : zBack - 0.08;
    const boundaries = new Set<number>();
    for (const bay of rowBays) {
      boundaries.add(Math.round((bay.x - PARKING.bayWidth / 2) * 100) / 100);
      boundaries.add(Math.round((bay.x + PARKING.bayWidth / 2) * 100) / 100);
      lines.push({ x: bay.x, z: backZ, w: PARKING.bayWidth, d: width });
    }
    for (const x of boundaries) {
      lines.push({ x, z: zCentre, w: width, d: PARKING.bayDepth });
    }
  }
  return lines;
}

const BOLLARDS: Array<{ x: number; z: number }> = [
  { x: 42.7, z: 60.7 },
  { x: 57.3, z: 60.7 },
  { x: 42.7, z: 73.3 },
  { x: 57.3, z: 73.3 },
  { x: 42.85, z: 59.6 },
  { x: 46.65, z: 59.6 },
];

/** Procedural fallback cars, merged per material exactly like the plots'. */
function ProceduralCommunalCars({ lowQuality }: { lowQuality: boolean }) {
  const materials = getMaterials();
  const bays = parkingBays();

  const carSets = React.useMemo(
    () =>
      PARKING_CARS.map((car) => {
        const bay = bays[car.bay]!;
        const fit = Math.min(1, Math.max(0.7, (PARKING.bayDepth - 0.35) / carSpec(car.model).length));
        const parts = carParts(
          `PARK-${car.bay}`,
          0,
          0,
          `carPaint${car.paintIndex}` as PartMaterial,
          car.model,
          fit,
          lowQuality,
        );
        return { bay, geometries: mergePartsByMaterial(parts) };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lowQuality],
  );

  React.useEffect(
    () => () => {
      for (const set of carSets) {
        for (const geometry of Object.values(set.geometries)) geometry?.dispose();
      }
    },
    [carSets],
  );

  // Same PartMaterial → material mapping as Plot.tsx: the switch must cover
  // every key that is not a direct HavenMaterials property.
  const resolve = (key: PartMaterial): THREE.Material => {
    switch (key) {
      case "water":
        return materials.water;
      case "glass":
        return materials.glass;
      case "carPaint0":
        return materials.carPaint[0]!;
      case "carPaint1":
        return materials.carPaint[1]!;
      case "carPaint2":
        return materials.carPaint[2]!;
      case "carGlass":
        return materials.carGlass;
      case "trunk":
        return materials.trunk;
      case "foliage0":
        return materials.foliage[0]!;
      case "foliage1":
        return materials.foliage[1]!;
      case "foliage2":
        return materials.foliage[2]!;
      case "reed":
        return materials.hedge;
      case "lily":
        return materials.foliage[1]!;
      case "rock":
        return materials.gravel;
      case "lamp":
        return materials.lampGlass;
      default:
        return materials[key];
    }
  };

  return (
    <>
      {carSets.map((set, index) => (
        <group
          key={index}
          position={[set.bay.x, 0, set.bay.z]}
          rotation={[0, (set.bay.rotationY * Math.PI) / 180, 0]}
        >
          {(Object.keys(set.geometries) as PartMaterial[]).map((key) => (
            <mesh
              key={key}
              geometry={set.geometries[key]}
              material={resolve(key)}
              castShadow
              receiveShadow
            />
          ))}
        </group>
      ))}
    </>
  );
}

export function CommunalParking({ lowQuality, night }: { lowQuality: boolean; night: boolean }) {
  const m = getMaterials();
  const { pad, access } = PARKING;
  const [assetFailed, setAssetFailed] = React.useState(false);
  const useBlenderCars = !lowQuality && !assetFailed;

  const markings = React.useMemo(() => bayMarkings(parkingBays()), []);
  const padW = pad.maxX - pad.minX;
  const padD = pad.maxZ - pad.minZ;
  const accessW = access.maxX - access.minX;
  const accessD = access.maxZ - access.minZ;

  return (
    <group>
      {/* court and access strip: slab tops at 0.04 m, clearing the footpath ribbon */}
      <mesh
        position={[(pad.minX + pad.maxX) / 2, 0.02, (pad.minZ + pad.maxZ) / 2]}
        material={m.asphalt}
        receiveShadow
        castShadow
      >
        <boxGeometry args={[padW, 0.04, padD]} />
      </mesh>
      <mesh
        position={[(access.minX + access.maxX) / 2, 0.02, (access.minZ + access.maxZ) / 2]}
        material={m.asphalt}
        receiveShadow
        castShadow
      >
        <boxGeometry args={[accessW, 0.04, accessD]} />
      </mesh>

      {/* kerbs around the pad, broken at the entry mouth on the north edge */}
      <mesh position={[(pad.minX + pad.maxX) / 2, 0.07, pad.maxZ]} material={m.concrete} receiveShadow castShadow>
        <boxGeometry args={[padW, 0.14, 0.25]} />
      </mesh>
      <mesh position={[(pad.minX + access.minX) / 2, 0.07, pad.minZ]} material={m.concrete} receiveShadow castShadow>
        <boxGeometry args={[access.minX - pad.minX, 0.14, 0.25]} />
      </mesh>
      <mesh position={[(access.maxX + pad.maxX) / 2, 0.07, pad.minZ]} material={m.concrete} receiveShadow castShadow>
        <boxGeometry args={[pad.maxX - access.maxX, 0.14, 0.25]} />
      </mesh>
      <mesh position={[pad.minX, 0.07, (pad.minZ + pad.maxZ) / 2]} material={m.concrete} receiveShadow castShadow>
        <boxGeometry args={[0.25, 0.14, padD]} />
      </mesh>
      <mesh position={[pad.maxX, 0.07, (pad.minZ + pad.maxZ) / 2]} material={m.concrete} receiveShadow castShadow>
        <boxGeometry args={[0.25, 0.14, padD]} />
      </mesh>
      {/* access kerbs stop north of the footpath crossing so walkers keep priority */}
      <mesh position={[access.minX, 0.07, (47.2 + access.maxZ - 0.1) / 2]} material={m.concrete} receiveShadow castShadow>
        <boxGeometry args={[0.25, 0.14, access.maxZ - 0.1 - 47.2]} />
      </mesh>
      <mesh position={[access.maxX, 0.07, (47.2 + access.maxZ - 0.1) / 2]} material={m.concrete} receiveShadow castShadow>
        <boxGeometry args={[0.25, 0.14, access.maxZ - 0.1 - 47.2]} />
      </mesh>

      {/* bay markings: flat paint on the slab, receive-only like road dashes */}
      {markings.map((line, index) => (
        <mesh key={index} position={[line.x, 0.046, line.z]} material={m.courtLine} receiveShadow>
          <boxGeometry args={[line.w, 0.012, line.d]} />
        </mesh>
      ))}

      {/* bollards guard the court corners and the entry mouth */}
      {BOLLARDS.map((bollard, index) => (
        <group key={index} position={[bollard.x, 0, bollard.z]}>
          <mesh position={[0, 0.425, 0]} material={m.metal} receiveShadow castShadow>
            <cylinderGeometry args={[0.09, 0.09, 0.85, 12]} />
          </mesh>
          <mesh position={[0, 0.88, 0]} material={night ? m.lampGlass : m.metal} receiveShadow castShadow>
            <cylinderGeometry args={[0.095, 0.095, 0.06, 12]} />
          </mesh>
        </group>
      ))}

      {useBlenderCars ? (
        <AssetBoundary fallback={null} onError={() => setAssetFailed(true)}>
          <CommunalBlenderCars />
        </AssetBoundary>
      ) : (
        <ProceduralCommunalCars lowQuality={lowQuality} />
      )}
    </group>
  );
}
