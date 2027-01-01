"use client";

import * as React from "react";
import { Sky, Stars } from "@react-three/drei";
import { getMaterials } from "./materials";
import { HouseExterior } from "./HouseExterior";
import { SportsPark } from "./SportsPark";
import { Roads, Driveways } from "./site/Roads";
import { Footpaths } from "./site/Footpaths";
import { BedBorders, Flowers, Shrubs, Trees } from "./site/Landscape";
import { Lagoon } from "./site/Lagoon";
import { Boundary } from "./site/Boundary";
import { Exposure, isLitTime, Lighting, Moon, StreetLamps, THEMES, type TimeOfDay } from "./site/environment";
import { Plot } from "./site/Plot";
import { Residents } from "./site/Residents";
import { CommunalParking } from "./site/CommunalParking";
import { Clouds } from "./site/Clouds";
import type { SceneEntry } from "./site/types";
import { garagePlan, parkingExclusions, plotFootprints, plotRearDepth, poolFor, SITE } from "@/lib/3d/site";

export type { SceneEntry } from "./site/types";
export type { TimeOfDay } from "./site/environment";

/**
 * The masterplan, composed. This file owns no geometry and no coordinates of
 * its own: every object is a component fed from `lib/3d/site` (placement) and
 * `lib/3d/parts` (plot geometry), so the spatial validator can describe the
 * scene the viewer is actually looking at.
 *
 *   site/Roads        carriageways and driveways
 *   site/Footpaths    the pedestrian network (verge walks and marked crossings)
 *   site/Landscape    planting beds, trees, shrubs, flowers
 *   site/Plot         walls, carport, cars, pool, furniture (merged meshes)
 *   site/Lagoon       lagoon deck, water, pavilion, sun loungers
 *   site/Residents    the people who live here: 20 articulated figures on the footpaths
 *   site/Boundary     perimeter wall and gate
 *   site/environment  day/night themes, sun rig, street lamps
 *   site/Clouds       drifting procedural cumulus dome over the physical sky
 */

export interface SiteSceneProps {
  entries: SceneEntry[];
  selectedId: string | null;
  hoveredId: string | null;
  visibleIds: Set<string>;
  lowQuality: boolean;
  /** Day/night presentation. Defaults to day. */
  timeOfDay?: TimeOfDay;
  assetIndex?: Record<string, unknown>;
  /** How many residents to populate the site with. Defaults to 20. */
  residents?: number;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}


export function SiteScene({
  entries,
  selectedId,
  hoveredId,
  visibleIds,
  lowQuality,
  timeOfDay = "day",
  residents = 20,
  onSelect,
  onHover,
}: SiteSceneProps) {
  const m = getMaterials();
  const theme = THEMES[timeOfDay];
  const night = timeOfDay === "night";
  // Dusk keeps the sun in the sky but switches the artificial lighting on:
  // lamps, lit glazing and pool lights behave as they do at night.
  const lit = isLitTime(timeOfDay);

  // One placement pass. Gardens are clipped to the perimeter, so each house gets
  // its own rear depth and keeps a pool only when the water and deck fit.
  const plots = React.useMemo(
    () =>
      entries.map((entry) => {
        const rearDepth = plotRearDepth(entry.position, entry.rotationY, entry.property.typology);
        const { garage } = garagePlan(entry.position, entry.rotationY, entry.property.typology);
        return {
          rearDepth,
          pool: poolFor(entry.property.code, entry.property.typology, rearDepth),
          garage,
        };
      }),
    [entries],
  );

  // Private plots exclude planting and street lighting. Same numbers the
  // validator uses, so "nothing grows inside a plot" is true by construction.
  const footprints = React.useMemo(
    () =>
      plotFootprints(
        entries.map((entry) => ({
          position: entry.position,
          rotationY: entry.rotationY,
          typology: entry.property.typology,
        })),
      ),
    [entries],
  );

  // The communal parking court excludes planting and street lighting exactly
  // like a private plot does — the grove bed is carved around it.
  const vegetationExclude = React.useMemo(
    () => [...footprints, ...parkingExclusions()],
    [footprints],
  );

  return (
    <>
      <color attach="background" args={[theme.background]} />
      <fog attach="fog" args={theme.fog} />
      <Exposure value={theme.exposure} />
      {night ? (
        <>
          <Stars radius={260} depth={70} count={lowQuality ? 900 : 2200} factor={4.5} saturation={0} fade speed={0.4} />
          <Moon />
        </>
      ) : (
        <>
          <Sky
            distance={20000}
            sunPosition={theme.sun}
            turbidity={theme.skyTurbidity}
            rayleigh={theme.skyRayleigh}
            mieCoefficient={theme.mieCoefficient}
            mieDirectionalG={theme.mieDirectionalG}
          />
          <Clouds time={timeOfDay} lowQuality={lowQuality} sunPosition={theme.sun} />
        </>
      )}
      <Lighting lowQuality={lowQuality} time={timeOfDay} />

      {/* ground */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[SITE.center.x, 0, SITE.center.z]} material={m.grass} receiveShadow>
        <planeGeometry args={[300, 280, 1, 1]} />
      </mesh>

      <Roads />
      <Footpaths entries={entries} night={lit} />
      <Driveways entries={entries} plots={plots} />
      <CommunalParking lowQuality={lowQuality} night={lit} />
      <BedBorders exclude={vegetationExclude} lowQuality={lowQuality} />
      <Trees entries={entries} plots={plots} exclude={vegetationExclude} lowQuality={lowQuality} night={lit} />
      <Shrubs entries={entries} exclude={vegetationExclude} lowQuality={lowQuality} />
      <Flowers exclude={vegetationExclude} lowQuality={lowQuality} />
      <StreetLamps night={lit} lowQuality={lowQuality} exclude={vegetationExclude} />
      <Lagoon night={lit} lowQuality={lowQuality} />
      <SportsPark night={lit} lowQuality={lowQuality} />
      <Boundary />
      <Residents count={residents} />

      {entries.map((entry, index) => (
        <Plot
          key={`plot-${entry.property.id}`}
          entry={entry}
          pool={plots[index]?.pool ?? null}
          garage={plots[index]?.garage ?? null}
          rearDepth={plots[index]?.rearDepth ?? 11}
          night={lit}
          lowQuality={lowQuality}
        />
      ))}

      {entries.map((entry) => {
        const ghosted = !visibleIds.has(entry.property.id);
        return (
          <HouseExterior
            key={entry.property.id}
            property={entry.property}
            position={entry.position}
            rotationY={entry.rotationY}
            selected={selectedId === entry.property.id}
            hovered={hoveredId === entry.property.id}
            ghosted={ghosted}
            lowQuality={lowQuality}
            night={lit}
            onSelect={onSelect}
            onHover={onHover}
          />
        );
      })}
    </>
  );
}
