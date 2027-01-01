"use client";

import * as React from "react";
import * as THREE from "three";
import { useGLTF } from "@react-three/drei";
import { carSpec, type CarModel } from "@/lib/3d/car";
import { PARKING, PARKING_CARS, parkingBays, type GarageSpec } from "@/lib/3d/site";
import { getMaterials } from "../materials";

/**
 * The Blender-built cars.
 *
 * Source: `blender/build_cars.py` (run via `npm run blender:cars`) exports
 * `public/models/ferrari-{roma,12cilindri,purosangue}.glb`. Dimensions come
 * from `blender/car-spec.json`, generated from `src/lib/3d/car.ts` — the TS
 * specs stay authoritative and `tests/blender-cars.test.ts` guards the sync.
 *
 * Blender space (x lateral, -y forward, z up) exports to glTF Y-up with the
 * nose at +z, which is exactly the parts-space convention, so a car drops
 * into its bay with no rotation. The paint material is white in the GLB and
 * tinted here per plot paint index using the same colours as the procedural
 * cars (materials.ts), so plots keep their Rosso Corsa / Grigio / Blu mix.
 *
 * Fallback: Plot.tsx renders the procedural cars instead when quality is low
 * or the GLB fails to load (AssetBoundary). The GLB is a rendering swap only;
 * layout and validation still use the TS parts.
 */
export const BLENDER_CAR_URLS: Record<CarModel, string> = {
  roma: "/models/ferrari-roma.glb",
  "12cilindri": "/models/ferrari-12cilindri.glb",
  purosangue: "/models/ferrari-purosangue.glb",
};

const PAINT_MATERIAL = "carPaint";

interface BlenderCarProps {
  model: CarModel;
  paintIndex: number;
  position: [number, number, number];
  scale: number;
  /** Yaw in degrees; GLB nose faces +z at 0. */
  rotationY?: number;
}

function BlenderCar({ model, paintIndex, position, scale, rotationY = 0 }: BlenderCarProps) {
  const gltf = useGLTF(BLENDER_CAR_URLS[model]);
  const paint = getMaterials().carPaint[paintIndex]!;

  const { scene, tinted } = React.useMemo(() => {
    const cloned = gltf.scene.clone(true);
    const tinted: THREE.Material[] = [];
    cloned.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.castShadow = true;
      object.receiveShadow = true;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      const mapped = materials.map((material) => {
        if (material.name !== PAINT_MATERIAL) return material;
        const copy = material.clone();
        if (copy instanceof THREE.MeshStandardMaterial) {
          copy.color.copy(paint.color);
          copy.envMapIntensity = paint.envMapIntensity;
        }
        // Keep GLB and fallback paint in lockstep: the GLB carries its own
        // clearcoat (KHR_materials_clearcoat), the fallback paint defines the
        // values both paths should render with.
        if (copy instanceof THREE.MeshPhysicalMaterial && paint instanceof THREE.MeshPhysicalMaterial) {
          copy.clearcoat = paint.clearcoat;
          copy.clearcoatRoughness = paint.clearcoatRoughness;
        }
        tinted.push(copy);
        return copy;
      });
      object.material = Array.isArray(object.material) ? mapped : mapped[0]!;
    });
    return { scene: cloned, tinted };
  }, [gltf, paint]);

  React.useEffect(
    () => () => {
      tinted.forEach((material) => material.dispose());
    },
    [tinted],
  );

  return (
    <primitive
      object={scene}
      position={position}
      rotation={[0, (rotationY * Math.PI) / 180, 0]}
      scale={scale}
    />
  );
}

/**
 * Places the bay cars exactly where parts.ts places the procedural ones:
 * single bay = Roma; double bay = Purosangue + 12Cilindri at ±1.45 m, each
 * uniformly shrunk (never per-axis) when its length exceeds the bay.
 */
export function BlenderCars({ garage, seed }: { garage: GarageSpec; seed: number }) {
  React.useEffect(() => {
    Object.values(BLENDER_CAR_URLS).forEach((url) => useGLTF.preload(url));
  }, []);

  const models: CarModel[] = garage.bays === 2 ? ["purosangue", "12cilindri"] : ["roma"];
  const bayXs = garage.bays === 2 ? [-1.45, 1.45] : [0];

  return (
    <>
      {bayXs.map((offset, index) => {
        const model = models[index] ?? "roma";
        const fit = Math.min(1, (garage.depth - 0.35) / carSpec(model).length);
        const scale = Math.min(1, Math.max(0.7, fit));
        return (
          <BlenderCar
            key={index}
            model={model}
            paintIndex={(seed + index) % 3}
            position={[garage.x + offset, 0, garage.z]}
            scale={scale}
          />
        );
      })}
    </>
  );
}

/**
 * The occupied bays of the communal parking court (`site.ts` PARKING).
 * Same models, paints and uniform fit-shrink as the plot cars; bays are
 * 5 m deep, so a Purosangue shrinks slightly, exactly as in a carport.
 */
export function CommunalBlenderCars() {
  React.useEffect(() => {
    Object.values(BLENDER_CAR_URLS).forEach((url) => useGLTF.preload(url));
  }, []);

  const bays = parkingBays();

  return (
    <>
      {PARKING_CARS.map((car) => {
        const bay = bays[car.bay];
        if (!bay) return null;
        const fit = Math.min(1, (PARKING.bayDepth - 0.35) / carSpec(car.model).length);
        const scale = Math.min(1, Math.max(0.7, fit));
        return (
          <BlenderCar
            key={car.bay}
            model={car.model}
            paintIndex={car.paintIndex}
            position={[bay.x, 0, bay.z]}
            scale={scale}
            rotationY={bay.rotationY}
          />
        );
      })}
    </>
  );
}
