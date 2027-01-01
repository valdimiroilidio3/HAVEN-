"use client";

import * as React from "react";
import * as THREE from "three";
import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { getFloorPlan, type FloorPlan, type PlanRoom } from "@/lib/domain/floorplans";
import { deriveOpenings, deriveWalls } from "@/lib/domain/plan-geometry";
import type { Typology } from "@/lib/domain/types";
import { getInteriorMaterials } from "./materials";
import type { PoolSpec } from "@/lib/3d/site";
import { Furniture3D } from "./Furniture3D";
import { isLitTime, type TimeOfDay } from "./site/environment";

/**
 * Real interior geometry: carved walls, glazing, doors, floors and furniture
 * generated from the same plan specification as the 2D drawing. No camera
 * trickery — the walls have genuine openings, and the prototype is open above
 * for the dollhouse view.
 */

export interface InteriorPalette {
  background: string;
  fog: [string, number, number];
  ambient: number;
  ambientColor: string;
  hemisphereSky: string;
  hemisphereGround: string;
  hemisphere: number;
  sunColor: string;
  sunIntensity: number;
  fillIntensity: number;
  /** Interior point-light intensity scale: daylight 1, dusk/night ~2. */
  glowScale: number;
}

/** Interior light follows the same preset as the masterplan sun. */
export function interiorPaletteFor(time: TimeOfDay): InteriorPalette {
  switch (time) {
    case "morning":
      return {
        background: "#d8ddd4", fog: ["#d8ddd4", 60, 150], ambient: 0.5, ambientColor: "#f4ecdc",
        hemisphereSky: "#dfe8ec", hemisphereGround: "#8b826d", hemisphere: 0.58,
        sunColor: "#ffd9ac", sunIntensity: 2.8, fillIntensity: 0.55, glowScale: 1,
      };
    case "golden":
      return {
        background: "#e6cdb0", fog: ["#e6cdb0", 55, 145], ambient: 0.42, ambientColor: "#ecd2ae",
        hemisphereSky: "#f5d7b4", hemisphereGround: "#7a6a55", hemisphere: 0.5,
        sunColor: "#ffb36b", sunIntensity: 3.2, fillIntensity: 0.3, glowScale: 1.4,
      };
    case "dusk":
      return {
        background: "#8d7f88", fog: ["#8d7f88", 45, 135], ambient: 0.28, ambientColor: "#a7a0b8",
        hemisphereSky: "#5a6d94", hemisphereGround: "#3d3529", hemisphere: 0.32,
        sunColor: "#ff9a63", sunIntensity: 1.1, fillIntensity: 0.15, glowScale: 2,
      };
    case "night":
      return {
        background: "#141a22", fog: ["#141a22", 40, 130], ambient: 0.2, ambientColor: "#94a6c4",
        hemisphereSky: "#2f3a52", hemisphereGround: "#241f18", hemisphere: 0.24,
        sunColor: "#9fb4d8", sunIntensity: 0.55, fillIntensity: 0.18, glowScale: 2.2,
      };
    case "day":
    default:
      return {
        background: "#cfd6d2", fog: ["#cfd6d2", 60, 160], ambient: 0.55, ambientColor: "#f3efe6",
        hemisphereSky: "#dfe6ea", hemisphereGround: "#8b826d", hemisphere: 0.6,
        sunColor: "#ffe7c4", sunIntensity: 3.1, fillIntensity: 0.6, glowScale: 1,
      };
  }
}

function InteriorLighting({ plan, quality, time }: { plan: FloorPlan; quality: "low" | "high"; time: TimeOfDay }) {
  const palette = interiorPaletteFor(time);
  const lit = isLitTime(time);
  return (
    <>
      <ambientLight intensity={palette.ambient} color={palette.ambientColor} />
      <hemisphereLight args={[palette.hemisphereSky, palette.hemisphereGround, palette.hemisphere]} />
      <directionalLight
        position={[plan.widthM * 0.8, 22, -plan.depthM * 1.2]}
        intensity={palette.sunIntensity}
        color={palette.sunColor}
        castShadow
        shadow-mapSize-width={quality === "high" ? 2048 : 1024}
        shadow-mapSize-height={quality === "high" ? 2048 : 1024}
        shadow-camera-left={-plan.widthM}
        shadow-camera-right={plan.widthM}
        shadow-camera-top={plan.depthM}
        shadow-camera-bottom={-plan.depthM}
        shadow-camera-near={1}
        shadow-camera-far={80}
        shadow-bias={-0.0002}
        shadow-normalBias={0.03}
      />
      <directionalLight position={[-14, 12, 10]} intensity={palette.fillIntensity} color="#cfd9e0" />
      <pointLight position={[plan.widthM * 0.2, 2.6, -plan.depthM * 0.2]} intensity={6 * palette.glowScale} distance={lit ? 12 : 9} color="#ffd9a8" />
      <pointLight position={[-plan.widthM * 0.25, 2.6, plan.depthM * 0.2]} intensity={4 * palette.glowScale} distance={lit ? 11 : 8} color="#ffe2b8" />
      {lit && <pointLight position={[0, 2.4, plan.depthM * 0.35]} intensity={5 * palette.glowScale} distance={9} color="#ffcf9a" />}
    </>
  );
}

function RoomFloors({ plan, materials }: { plan: FloorPlan; materials: ReturnType<typeof getInteriorMaterials> }) {
  return (
    <group>
      {plan.rooms.map((room) => {
        const w = room.x2 - room.x1;
        const d = room.z2 - room.z1;
        const material =
          room.kind === "bathroom" || room.kind === "wc" || room.kind === "laundry" || room.kind === "storage"
            ? materials.tile
            : room.kind === "kitchen"
              ? materials.stone
              : materials.oak;
        return (
          <mesh key={room.id} position={[(room.x1 + room.x2) / 2, -0.03, (room.z1 + room.z2) / 2]} material={material} receiveShadow>
            <boxGeometry args={[w, 0.06, d]} />
          </mesh>
        );
      })}
      {plan.terraces.map((terrace) => {
        const w = terrace.x2 - terrace.x1;
        const d = terrace.z2 - terrace.z1;
        return (
          <mesh
            key={terrace.id}
            position={[(terrace.x1 + terrace.x2) / 2, 0.02, (terrace.z1 + terrace.z2) / 2]}
            material={terrace.deck === "timber" ? materials.oak : materials.stone}
            receiveShadow
          >
            <boxGeometry args={[w, 0.1, d]} />
          </mesh>
        );
      })}
    </group>
  );
}

function Walls({ plan, cutaway, materials }: { plan: FloorPlan; cutaway: boolean; materials: ReturnType<typeof getInteriorMaterials> }) {
  const walls = React.useMemo(() => deriveWalls(plan), [plan]);
  const cutHeight = 1.15;
  return (
    <group>
      {walls.map((wall) =>
        wall.components.map((component, i) => {
          if (cutaway && component.bottom > cutHeight - 0.05) return null;
          const top = cutaway ? Math.min(component.top, cutHeight) : component.top;
          const height = top - component.bottom;
          const span = component.end - component.start;
          if (height <= 0.01 || span <= 0.01) return null;
          const position: [number, number, number] =
            wall.orientation === "h"
              ? [(component.start + component.end) / 2, component.bottom + height / 2, wall.at]
              : [wall.at, component.bottom + height / 2, (component.start + component.end) / 2];
          const size: [number, number, number] =
            wall.orientation === "h" ? [span, height, wall.thickness] : [wall.thickness, height, span];
          // Skirting: a 9 cm walnut board at the foot of every wall face the
          // room actually sees — the inside face of exterior walls, both
          // faces of internal ones. Only where the component reaches the floor.
          const skirtingSides = component.bottom < 0.05 ? (wall.exterior ? [wall.at > 0 ? -1 : 1] : [-1, 1]) : [];
          return (
            <React.Fragment key={`${wall.id}-${i}`}>
              <mesh position={position} material={wall.exterior ? materials.wallWarm : materials.wall} castShadow receiveShadow>
                <boxGeometry args={size} />
              </mesh>
              {skirtingSides.map((side) =>
                wall.orientation === "h" ? (
                  <mesh
                    key={side}
                    position={[(component.start + component.end) / 2, 0.045, wall.at + side * (wall.thickness / 2 + 0.009)]}
                    material={materials.walnut}
                    receiveShadow
                  >
                    <boxGeometry args={[span, 0.09, 0.018]} />
                  </mesh>
                ) : (
                  <mesh
                    key={side}
                    position={[wall.at + side * (wall.thickness / 2 + 0.009), 0.045, (component.start + component.end) / 2]}
                    material={materials.walnut}
                    receiveShadow
                  >
                    <boxGeometry args={[0.018, 0.09, span]} />
                  </mesh>
                ),
              )}
            </React.Fragment>
          );
        }),
      )}
    </group>
  );
}

function Openings({ plan, cutaway, materials }: { plan: FloorPlan; cutaway: boolean; materials: ReturnType<typeof getInteriorMaterials> }) {
  const openings = React.useMemo(() => deriveOpenings(plan), [plan]);
  return (
    <group>
      {openings.map((opening) => {
        const isH = opening.orientation === "h";
        const height = opening.top - opening.bottom;
        const midY = (opening.top + opening.bottom) / 2;
        const width = opening.end - opening.start;
        const position: [number, number, number] = isH
          ? [(opening.start + opening.end) / 2, midY, opening.at]
          : [opening.at, midY, (opening.start + opening.end) / 2];
        const rotation: [number, number, number] = isH ? [0, 0, 0] : [0, Math.PI / 2, 0];

        if (opening.glass) {
          return (
            <group key={opening.id} position={position} rotation={rotation}>
              <mesh material={materials.glass}>
                <boxGeometry args={[width - 0.04, height - 0.04, 0.02]} />
              </mesh>
              <mesh position={[0, height / 2, 0]} material={materials.charcoal} castShadow receiveShadow>
                <boxGeometry args={[width, 0.05, 0.08]} />
              </mesh>
              <mesh position={[0, -height / 2, 0]} material={materials.charcoal} castShadow receiveShadow>
                <boxGeometry args={[width, 0.05, 0.08]} />
              </mesh>
              <mesh position={[-width / 2, 0, 0]} material={materials.charcoal} castShadow receiveShadow>
                <boxGeometry args={[0.05, height, 0.08]} />
              </mesh>
              <mesh position={[width / 2, 0, 0]} material={materials.charcoal} castShadow receiveShadow>
                <boxGeometry args={[0.05, height, 0.08]} />
              </mesh>
              {[0.33, 0.66].map((t) => (
                <mesh key={t} position={[-width / 2 + width * t, 0, 0]} material={materials.charcoal} castShadow receiveShadow>
                  <boxGeometry args={[0.03, height, 0.06]} />
                </mesh>
              ))}
              {/* Linen curtains on tall glazing: two panels drawn to the sides
                  on the room face, plus the rail they hang from. The inward
                  side is away from the exterior, whichever wall this is. */}
              {height > 1.4 &&
                (() => {
                  const inward = opening.at > 0 ? -1 : 1;
                  const panelW = Math.min(0.42, width * 0.18);
                  const zOff = inward * 0.16;
                  return (
                    <>
                      <mesh rotation={[0, 0, Math.PI / 2]} position={[0, height / 2 + 0.06, zOff]} material={materials.steel} castShadow={false} receiveShadow>
                        <cylinderGeometry args={[0.012, 0.012, width + 0.24, 8]} />
                      </mesh>
                      {[-1, 1].map((side) => (
                        <mesh
                          key={side}
                          position={[side * (width / 2 - panelW / 2 - 0.03), 0, zOff]}
                          material={materials.linen}
                          castShadow={false}
                          receiveShadow
                        >
                          <boxGeometry args={[panelW, height - 0.08, 0.035]} />
                        </mesh>
                      ))}
                    </>
                  );
                })()}
            </group>
          );
        }

        const isEntry = opening.id.includes("entry");
        const doorHeight = Math.min(2.15, height);
        const doorWidth = width - 0.06;
        const sign = isH ? (opening.at > 0 ? 1 : -1) : opening.at > 0 ? -1 : 1;
        return (
          <group key={opening.id}>
            {/* frame */}
            <group position={position} rotation={rotation}>
              <mesh position={[-width / 2, doorHeight / 2 - midY + 0.01, 0]} material={materials.walnut} castShadow receiveShadow>
                <boxGeometry args={[0.06, doorHeight, 0.2]} />
              </mesh>
              <mesh position={[width / 2, doorHeight / 2 - midY + 0.01, 0]} material={materials.walnut} castShadow receiveShadow>
                <boxGeometry args={[0.06, doorHeight, 0.2]} />
              </mesh>
              <mesh position={[0, doorHeight + 0.03 - midY, 0]} material={materials.walnut} castShadow receiveShadow>
                <boxGeometry args={[width, 0.08, 0.2]} />
              </mesh>
            </group>
            {/* leaf, opened into the room */}
            <group
              position={isH ? [opening.start + 0.03, 0, opening.at] : [opening.at, 0, opening.start + 0.03]}
              rotation={[0, isH ? (Math.PI / 2) * 0.78 * sign : Math.PI / 2 + (Math.PI / 2) * 0.78 * sign, 0]}
            >
              <mesh position={[doorWidth / 2, doorHeight / 2, 0]} material={isEntry ? materials.walnut : materials.oak} castShadow receiveShadow>
                <boxGeometry args={[doorWidth, doorHeight, 0.045]} />
              </mesh>
              <mesh position={[doorWidth * 0.86, doorHeight * 0.5, 0.045]} material={materials.steel} castShadow={false} receiveShadow>
                <boxGeometry args={[0.02, 0.2, 0.02]} />
              </mesh>
            </group>
          </group>
        );
      })}
      {!cutaway && null}
    </group>
  );
}

function Ceilings({ plan, materials }: { plan: FloorPlan; materials: ReturnType<typeof getInteriorMaterials> }) {
  return (
    <group>
      {plan.rooms.map((room) => (
        <mesh
          key={room.id}
          position={[(room.x1 + room.x2) / 2, plan.wallHeightM + 0.03, (room.z1 + room.z2) / 2]}
          material={materials.wall}
          receiveShadow
        >
          <boxGeometry args={[room.x2 - room.x1 + 0.02, 0.06, room.z2 - room.z1 + 0.02]} />
        </mesh>
      ))}
    </group>
  );
}

function Garden({
  plan,
  materials,
  pool,
  time,
}: {
  plan: FloorPlan;
  materials: ReturnType<typeof getInteriorMaterials>;
  pool: PoolSpec | null;
  time: TimeOfDay;
}) {
  const night = time === "night";
  const lit = isLitTime(time);
  const grassColor = night ? "#3d462f" : time === "dusk" ? "#556044" : "#7c8c5e";
  const grass = React.useMemo(() => new THREE.MeshStandardMaterial({ color: grassColor, roughness: 1 }), [grassColor]);
  const water = React.useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: night ? "#12333d" : "#4f9fae",
        emissive: night ? new THREE.Color("#1d7c93") : new THREE.Color("#000000"),
        emissiveIntensity: lit ? 0.5 : 0,
        roughness: 0.07,
        metalness: 0.55,
        transparent: true,
        opacity: 0.92,
      }),
    [lit],
  );
  const light = React.useMemo(
    () => new THREE.MeshBasicMaterial({ color: "#8ee0ff", toneMapped: false }),
    [],
  );
  React.useEffect(
    () => () => {
      grass.dispose();
      water.dispose();
      light.dispose();
    },
    [grass, water, light],
  );
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.1, 0]} material={grass} receiveShadow>
        <planeGeometry args={[160, 160]} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (plan.widthM / 2 + 5), 0.7, -plan.depthM / 2 - 3]} material={materials.plant} castShadow receiveShadow>
          <boxGeometry args={[2.2, 1.5, 9]} />
        </mesh>
      ))}
      {pool && (
        <group position={[pool.x, 0, pool.z]}>
          <mesh position={[0, -0.03, 0]} material={materials.stone} receiveShadow>
            <boxGeometry args={[pool.width + pool.deck * 2, 0.14, pool.depth + pool.deck * 2]} />
          </mesh>
          <mesh position={[0, 0.06, 0]} material={water}>
            <boxGeometry args={[pool.width, 0.08, pool.depth]} />
          </mesh>
          {[0, 1, 2].map((step) => (
            <mesh key={step} position={[-pool.width / 2 + 0.35 + step * 0.32, 0.02 - step * 0.05, -pool.depth / 2 + 0.5]} material={materials.stone} receiveShadow>
              <boxGeometry args={[0.32, 0.05 + step * 0.1, 1.0]} />
            </mesh>
          ))}
          {lit && (
            <>
              <mesh position={[-pool.width / 2 + 0.05, 0.02, 0]} material={light}>
                <boxGeometry args={[0.04, 0.1, pool.depth * 0.55]} />
              </mesh>
              <mesh position={[pool.width / 2 - 0.05, 0.02, 0]} material={light}>
                <boxGeometry args={[0.04, 0.1, pool.depth * 0.55]} />
              </mesh>
            </>
          )}
        </group>
      )}
      <mesh position={[plan.widthM * 0.3, 2.6, -plan.depthM * 0.9]} material={materials.plant} castShadow receiveShadow>
        <icosahedronGeometry args={[2.2, 1]} />
      </mesh>
      <mesh position={[plan.widthM * 0.3, 1.2, -plan.depthM * 0.9]} material={materials.walnut} castShadow receiveShadow>
        <cylinderGeometry args={[0.14, 0.22, 2.4, 7]} />
      </mesh>
    </group>
  );
}

function CameraRig({
  plan,
  focus,
  walkMode,
  controlsRef,
}: {
  plan: FloorPlan;
  focus: { x: number; z: number; key: number };
  walkMode: boolean;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
}) {
  const { camera } = useThree();
  const destination = React.useRef(new THREE.Vector3());
  const lookAt = React.useRef(new THREE.Vector3());
  const animating = React.useRef(true);

  React.useEffect(() => {
    if (walkMode) {
      lookAt.current.set(focus.x, 1.35, focus.z);
      destination.current.set(focus.x + plan.widthM * 0.28, 2.05, focus.z + Math.max(3.2, plan.depthM * 0.32));
    } else {
      lookAt.current.set(0, 0.4, 0);
      destination.current.set(plan.widthM * 0.72, plan.widthM * 0.95 + 7, plan.depthM * 0.9 + 5);
    }
    animating.current = true;
  }, [focus, walkMode, plan.widthM, plan.depthM]);

  useFrame((_, delta) => {
    if (!animating.current) return;
    const controls = controlsRef.current;
    const alpha = 1 - Math.exp(-4.2 * Math.min(delta, 0.1));
    camera.position.lerp(destination.current, alpha);
    if (controls) {
      controls.target.lerp(lookAt.current, alpha);
      controls.update();
    }
    if (camera.position.distanceTo(destination.current) < 0.12) animating.current = false;
  });

  return null;
}

export interface InteriorSceneProps {
  typology: Typology;
  focusRoomId: string | null;
  walkMode: boolean;
  showFurniture: boolean;
  showAppliances?: boolean;
  /** Continuous 360° orbit around the selected focus. */
  spin?: boolean;
  timeOfDay?: TimeOfDay;
  /** Private pool of this unit, rendered in the garden when present. */
  pool?: PoolSpec | null;
  quality?: "low" | "high";
  onRoomSelect?: (room: PlanRoom) => void;
}

export function InteriorScene({
  typology,
  focusRoomId,
  walkMode,
  showFurniture,
  showAppliances = true,
  spin = false,
  timeOfDay = "day",
  pool = null,
  quality = "high",
}: InteriorSceneProps) {
  const plan = React.useMemo(() => getFloorPlan(typology), [typology]);
  const materials = getInteriorMaterials();
  const controlsRef = React.useRef<OrbitControlsImpl | null>(null);
  const [focus, setFocus] = React.useState({ x: 0, z: 0, key: 0 });

  React.useEffect(() => {
    const room = plan.rooms.find((r) => r.id === focusRoomId);
    if (room) {
      setFocus({
        x: (room.x1 + room.x2) / 2,
        z: (room.z1 + room.z2) / 2,
        key: Date.now(),
      });
    } else {
      setFocus({ x: 0, z: 0, key: Date.now() });
    }
  }, [focusRoomId, plan.rooms]);

  const cutaway = !walkMode;
  const palette = interiorPaletteFor(timeOfDay);

  return (
    <>
      <color attach="background" args={[palette.background]} />
      <fog attach="fog" args={palette.fog} />
      <InteriorLighting plan={plan} quality={quality} time={timeOfDay} />
      <Garden plan={plan} materials={materials} pool={pool} time={timeOfDay} />
      <RoomFloors plan={plan} materials={materials} />
      <Walls plan={plan} cutaway={cutaway} materials={materials} />
      <Openings plan={plan} cutaway={cutaway} materials={materials} />
      {!cutaway && <Ceilings plan={plan} materials={materials} />}
      {showFurniture && (
        <group>
          {plan.furniture.map((piece) => (
            <Furniture3D key={piece.id} piece={piece} showAppliances={showAppliances} />
          ))}
        </group>
      )}
      <OrbitControls
        ref={controlsRef}
        enableDamping
        dampingFactor={0.08}
        minDistance={walkMode ? 1.2 : 6}
        maxDistance={walkMode ? 9 : 48}
        maxPolarAngle={walkMode ? 1.52 : Math.PI / 2.2}
        minPolarAngle={walkMode ? 0.9 : 0.15}
        target={[0, walkMode ? 1.35 : 0.4, 0]}
        autoRotate={spin}
        autoRotateSpeed={1.1}
        makeDefault
      />
      <CameraRig plan={plan} focus={focus} walkMode={walkMode} controlsRef={controlsRef} />
    </>
  );
}
