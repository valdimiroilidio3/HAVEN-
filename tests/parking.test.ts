import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SEED_UNITS } from "../src/lib/domain/inventory";
import { carSpec } from "../src/lib/3d/car";
import { footpaths } from "../src/lib/3d/circulation";
import {
  PARKING,
  PARKING_CARS,
  parkingBays,
  parkingExclusions,
  plantingBeds,
  plotFootprints,
  pointInRect,
  pointOnRoad,
  scatterTrees,
  SITE,
  type Rect,
} from "../src/lib/3d/site";

/**
 * The communal parking court (site.ts PARKING) was sited into the only large
 * free rectangle near the gate. These tests pin why that spot is legal: clear
 * of every plot, every carriageway and every footpath — and they keep it that
 * way if the masterplan constants ever move.
 */

const entries = SEED_UNITS.map((unit) => ({
  position: unit.position,
  rotationY: unit.position.rotationY,
  typology: unit.typology,
}));
const footprints = plotFootprints(entries);
const overlaps = (a: Rect, b: Rect) => a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;

describe("communal parking siting", () => {
  it("stays inside the fence with room to spare", () => {
    for (const rect of [PARKING.pad, PARKING.access]) {
      expect(rect.minX).toBeGreaterThan(SITE.fence.minX);
      expect(rect.maxX).toBeLessThan(SITE.fence.maxX);
      expect(rect.minZ).toBeGreaterThan(SITE.fence.minZ);
      expect(rect.maxZ).toBeLessThanOrEqual(SITE.fence.maxZ);
    }
  });

  it("overlaps none of the 13 plot footprints", () => {
    expect(footprints).toHaveLength(13);
    for (const rect of [PARKING.pad, PARKING.access]) {
      expect(footprints.filter((footprint) => overlaps(rect, footprint))).toEqual([]);
    }
  });

  it("keeps the pad off every carriageway", () => {
    const { pad } = PARKING;
    for (let x = pad.minX; x <= pad.maxX; x += 0.5) {
      for (let z = pad.minZ; z <= pad.maxZ; z += 0.5) {
        expect(pointOnRoad(x, z, 0.3)).toBe(false);
      }
    }
  });

  it("keeps the pad off every footpath", () => {
    const { pad } = PARKING;
    const network = footpaths(
      SEED_UNITS.map((unit) => ({
        code: unit.code,
        position: unit.position,
        rotationY: unit.position.rotationY,
        typology: unit.typology,
      })),
    );
    for (const path of network) {
      for (const point of path.points) {
        expect(pointInRect(point.x, point.z, pad)).toBe(false);
      }
    }
  });

  it("connects the ring carriageway to the pad without crossing a plot", () => {
    // Access strip ends exactly at the pad's north edge...
    expect(PARKING.access.maxZ).toBe(PARKING.pad.minZ);
    // ...starts on the ring's south carriageway edge (outer maxZ = 44)...
    expect(PARKING.access.minZ).toBeLessThanOrEqual(SITE.ring.outer.maxZ + 0.2);
    // ...and runs east of H12, clear of its plot.
    expect(PARKING.access.minX).toBeGreaterThan(42.1);
  });
});

describe("communal parking bays", () => {
  const bays = parkingBays();

  it("marks ten bays inside the pad, four north and six south", () => {
    expect(bays).toHaveLength(10);
    expect(bays.filter((bay) => bay.row === "north")).toHaveLength(4);
    expect(bays.filter((bay) => bay.row === "south")).toHaveLength(6);
    for (const bay of bays) {
      const rect: Rect = {
        minX: bay.x - PARKING.bayWidth / 2,
        maxX: bay.x + PARKING.bayWidth / 2,
        minZ: bay.z - PARKING.bayDepth / 2,
        maxZ: bay.z + PARKING.bayDepth / 2,
      };
      expect(rect.minX).toBeGreaterThanOrEqual(PARKING.pad.minX);
      expect(rect.maxX).toBeLessThanOrEqual(PARKING.pad.maxX);
      expect(rect.minZ).toBeGreaterThanOrEqual(PARKING.pad.minZ);
      expect(rect.maxZ).toBeLessThanOrEqual(PARKING.pad.maxZ);
    }
  });

  it("keeps the entry lane free of bay markings", () => {
    // Cars enter along x 43–46.5 and turn into the aisle; no bay may sit there.
    for (const bay of bays) {
      const rect: Rect = {
        minX: bay.x - PARKING.bayWidth / 2,
        maxX: bay.x + PARKING.bayWidth / 2,
        minZ: bay.z - PARKING.bayDepth / 2,
        maxZ: bay.z + PARKING.bayDepth / 2,
      };
      const entryLane: Rect = { minX: 43, maxX: 46.5, minZ: 60, maxZ: 65 };
      expect(overlaps(rect, entryLane)).toBe(false);
    }
  });

  it("faces north-row cars north and south-row cars south", () => {
    for (const bay of bays) {
      expect(bay.rotationY).toBe(bay.row === "north" ? 180 : 0);
    }
  });

  it("parks real models that fit the 5 m bays after the uniform shrink", () => {
    const seen = new Set<number>();
    for (const car of PARKING_CARS) {
      expect(car.bay).toBeGreaterThanOrEqual(0);
      expect(car.bay).toBeLessThan(bays.length);
      expect(seen.has(car.bay)).toBe(false);
      seen.add(car.bay);
      const length = carSpec(car.model).length;
      const scale = Math.min(1, Math.max(0.7, Math.min(1, (PARKING.bayDepth - 0.35) / length)));
      expect(length * scale).toBeLessThanOrEqual(PARKING.bayDepth);
    }
    expect(PARKING_CARS.length).toBeGreaterThanOrEqual(3);
  });
});

describe("parking vegetation exclusion", () => {
  it("carves the pad and access out of every planting bed", () => {
    const beds = plantingBeds(parkingExclusions());
    for (const bed of beds) {
      expect(overlaps(bed, PARKING.pad)).toBe(false);
      expect(overlaps(bed, PARKING.access)).toBe(false);
    }
  });

  it("plants no tree inside the court or the access strip", () => {
    const houses = SEED_UNITS.map((unit) => ({
      position: unit.position,
      typology: unit.typology,
      rotationY: unit.position.rotationY,
    }));
    const trees = scatterTrees({
      houses,
      count: 96,
      keepOut: [],
      exclude: [...footprints, ...parkingExclusions()],
    });
    expect(trees.length).toBeGreaterThan(0);
    for (const tree of trees) {
      expect(pointInRect(tree.x, tree.z, PARKING.pad)).toBe(false);
      expect(pointInRect(tree.x, tree.z, PARKING.access)).toBe(false);
    }
  });
});

describe("shadow coverage regression", () => {
  it("leaves no mesh explicitly opting out of receiving shadows", () => {
    const root = join(process.cwd(), "src", "components", "three");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (name.endsWith(".tsx")) files.push(path);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      expect(readFileSync(file, "utf8"), file).not.toContain("receiveShadow={false}");
    }
  });
});
