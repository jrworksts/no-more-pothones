// MapLibre loads its web worker from a URL next to its own module, which bundlers break.
// Copy the worker files into /public so the app can point MapLibre at them directly.
import { copyFileSync, mkdirSync } from "fs";
const src = "node_modules/maplibre-gl/dist";
const out = "public/maplibre";
mkdirSync(out, { recursive: true });
for (const f of ["maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"]) copyFileSync(`${src}/${f}`, `${out}/${f}`);
