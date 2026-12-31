/**
 * Exports the authoritative TS car specifications to `blender/car-spec.json`.
 *
 * The Blender build (`blender/build_cars.py`) reads that JSON instead of
 * re-declaring dimensions in Python: `src/lib/3d/car.ts` stays the single
 * source for length/width/height/wheelbase/tyre sizes and station data, and
 * `tests/blender-cars.test.ts` fails if the JSON and the TS specs drift.
 *
 * Run: npm run blender:spec
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { CAR_MODELS, carSpec } from "../src/lib/3d/car";

const specs = Object.fromEntries(CAR_MODELS.map((model) => [model, carSpec(model)]));
const out = join(process.cwd(), "blender", "car-spec.json");
writeFileSync(out, `${JSON.stringify(specs, null, 2)}\n`);
console.log(`wrote ${out} (${CAR_MODELS.length} models)`);
