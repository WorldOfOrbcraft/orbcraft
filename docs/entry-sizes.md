# Entry sizes: 0.15.0 and 0.15.1

Every entry of `package.json` and the imports below, bundled from 0.15.0 as installed from its
release tarball (`dajiaohuang-orbcraft-0.15.0.tgz`, built at f1cc5a5) and from 0.15.1 (next at
3e1f2ff, `bun run build:lib`), with `bun tools/perf/entry-sizes.mjs <package root>` and the method
of the section below. The two probes `placeMapLabels` and `createRegionPainter` were added to the
tool for this release. kB minified / kB gzip; the difference is in gzip bytes.

| Entry or import | 0.15.0 | 0.15.1 | Δ gzip, bytes | Why |
| --- | ---: | ---: | ---: | --- |
| `./overlays` | 83.0 / 33.3 | 85.6 / 34.3 | +990 | runs and groups of lines in `viewGeometry`, keep-outs |
| `./view` | 10.0 / 4.3 | 10.2 / 4.4 | +84 | `keepOut` in `placeMapLabels`, which `/view` re-exports |
| `/overlays` viewGeometry | 27.6 / 11.1 | 29.9 / 12.0 | +860 | caps of lines, runs of 8 stretches and 10° groups (`capOfCaps`) |
| `/overlays` placeMapLabels | 0.5 / 0.3 | 0.7 / 0.4 | +77 | `keepOut` |
| `/overlays` createRegionPainter | 54.9 / 22.5 | 55.0 / 22.5 | +36 | `labelKeepOut` |
| `/overlays` drawRegions | 28.8 / 11.9 | 28.8 / 11.9 | −2 | same bytes minified |
| `./react` | 77.4 / 33.7 | 77.4 / 33.7 | +1 | same bytes minified |

Every other entry and import is the same size to the byte. `drawRegions` does not judge stretches
of lines, so it carries none of the new caps.

## 0.14.4 and 0.15.0

Every entry of `package.json` and a few imports that sites make, bundled on 9dc971d (0.14.4) and on
0.15.0 (next at 28060ce, after the cull parity fixes of `docs/cull-exact.md`), with
`bun tools/perf/entry-sizes.mjs <checkout>` on each checkout's own `vite build`:

- each entry bundled alone as `export * from '<entry>'`, an import as `export {…} from '<entry>'`;
- `Bun.build` (Bun 1.4.4), `minify: true`, target browser (`/server`: Node), ESM;
- every dependency and peer dependency external (`d3-geo`, `d3-geo-projection`, `earcut`,
  `@mapbox/martini`, `diff`, React, Three and the engines), so the numbers are orbcraft's own code;
- gzip at zlib level 9; workers, WASM and other assets an entry points at by URL are not counted,
  WASM inlined in a script is (`/graph`, `/graph/kernel`).

Sizes are kB minified / kB gzip (1 kB = 1,000 bytes); the difference is in gzip bytes. Where an
entry grew, the growth was split between the lines by measuring at 7381896 (the five merges before
the cull line), 620c9a8 (after it) and c705f53 (before the cull parity fixes).

| Entry | 0.14.4 | 0.15.0 | Δ gzip, bytes | Why |
| --- | ---: | ---: | ---: | --- |
| `.` | 12.7 / 5.3 | 14.1 / 6.0 | +738 | projection registry and the core definitions (names, families, properties) |
| `./graph/kernel` | 253.5 / 97.5 | 253.5 / 97.5 | 0 |  |
| `./graph` | 256.9 / 99.0 | 256.9 / 99.0 | 0 |  |
| `./react` | 76.0 / 33.0 | 77.4 / 33.7 | +719 | projection registry, through createProjection |
| `./react/hooks` | 1.5 / 0.7 | 1.5 / 0.7 | 0 |  |
| `./react/content` | 27.3 / 10.7 | 27.6 / 10.8 | +103 | TimeAxis wheel listener |
| `./react/popup` | 1.2 / 0.7 | 1.2 / 0.7 | 0 |  |
| `./react/editor` | new | 18.3 / 6.8 |  | new |
| `./worlds/fantasy` | 4.8 / 2.3 | 4.8 / 2.3 | 0 |  |
| `./worlds/stellaris` | 34.5 / 11.1 | 34.5 / 11.1 | 0 |  |
| `./simulation/worker` | 0.5 / 0.3 | 0.5 / 0.3 | +2 | two job kinds |
| `./terrain/martini` | 0.2 / 0.2 | 0.2 / 0.2 | 0 |  |
| `./terrain/grid` | 2.6 / 1.3 | 2.6 / 1.3 | 0 |  |
| `./terrain` | 67.5 / 30.3 | 68.8 / 31.1 | +771 | projection registry, through the terrain raster |
| `./three` | 36.2 / 13.6 | 37.3 / 14.2 | +561 | projection registry |
| `./data` | 14.0 / 5.7 | 14.0 / 5.7 | 0 |  |
| `./content` | 147.4 / 54.9 | 147.4 / 54.9 | 0 |  |
| `./data/geotiff` | 12.3 / 5.0 | 12.3 / 5.0 | 0 |  |
| `./data/pmtiles` | 0.3 / 0.2 | 0.3 / 0.2 | 0 |  |
| `./data/xyz` | 1.0 / 0.6 | 1.0 / 0.6 | 0 |  |
| `./data/mvt` | new | 7.0 / 3.0 |  | new |
| `./data/topojson` | new | 3.8 / 1.5 |  | new |
| `./data/terrain-tiles` | new | 3.5 / 1.7 |  | new |
| `./data/points` | new | 9.4 / 3.8 |  | new |
| `./data/cache` | 14.3 / 5.1 | 14.3 / 5.1 | 0 |  |
| `./data/persistent` | 8.5 / 3.1 | 8.5 / 3.1 | 0 |  |
| `./data/verified` | 11.0 / 4.0 | 11.0 / 4.0 | 0 |  |
| `./data/concurrency` | 12.6 / 4.2 | 12.6 / 4.2 | 0 |  |
| `./data/shards` | 1.7 / 0.8 | 1.7 / 0.8 | 0 |  |
| `./server` | 5.1 / 2.4 | 5.1 / 2.4 | 0 |  |
| `./data/stream` | 6.7 / 2.6 | 6.7 / 2.6 | 0 |  |
| `./render/worker` | 7.8 / 2.6 | 7.8 / 2.6 | 0 |  |
| `./view` | 8.7 / 3.6 | 10.0 / 4.3 | +681 | projection registry, through createProjection |
| `./overlays` | 74.8 / 30.0 | 83.0 / 33.3 | +3336 | projection registry 0.59 kB, culling on more maps 1.07 kB, polygons round a pole and drawPlaneRegions 1.09 kB, cull parity fixes 0.59 kB (gzip) |
| `./canvas` | 5.4 / 2.4 | 6.5 / 3.0 | +628 | projection registry 0.55 kB, the view option of paintMapGeometry 0.08 kB (gzip) |
| `./three/planet` | 19.1 / 7.4 | 19.1 / 7.4 | 0 |  |
| `./three/stellar` | 7.6 / 2.9 | 7.6 / 2.9 | 0 |  |
| `./three/geometry` | 3.6 / 1.6 | 3.6 / 1.6 | 0 |  |
| `./three/atmosphere` | 0.7 / 0.4 | 0.7 / 0.4 | 0 |  |
| `./three/react` | 26.8 / 10.5 | 27.9 / 11.0 | +559 | projection registry |
| `./editor` | 7.5 / 3.2 | 27.3 / 10.2 | +7048 | vector editing (new modules) and the catalogue ids in isProjectionId |
| `./simulation` | 56.4 / 25.0 | 75.3 / 33.0 | +8011 | drainage, insolation, climate and biomes (new modules) |
| `./worlds` | 39.2 / 13.2 | 39.2 / 13.2 | 0 |  |
| `./integrations` | 1511.1 / 474.2 | 1511.1 / 474.2 | 0 |  |
| `./integrations/engines` | 1510.6 / 474.0 | 1510.6 / 474.0 | 0 |  |
| `./integrations/maplibre` | 737.4 / 240.7 | 737.4 / 240.7 | 0 |  |
| `./integrations/cesium` | 3.9 / 1.8 | 3.9 / 1.8 | 0 |  |
| `./integrations/openglobus` | 2.3 / 1.1 | 2.3 / 1.1 | 0 |  |
| `./integrations/itowns` | 767.5 / 231.3 | 767.5 / 231.3 | 0 |  |
| `./integrations/procedural` | 3.4 / 1.7 | 3.4 / 1.7 | 0 |  |
| `./integrations/three-globe` | 4.1 / 1.9 | 4.1 / 1.9 | 0 |  |
| `./integrations/tiles` | 0.6 / 0.3 | 0.6 / 0.3 | 0 |  |
| `./adapters` | 4.2 / 2.0 | 5.2 / 2.5 | +538 | projection registry, through the thematic helpers |
| `./projections` | new | 7.7 / 3.1 |  | new |
| `./procedural` | 2.0 / 1.0 | 2.0 / 1.0 | 0 |  |
| `./geodesy` | new | 14.1 / 6.5 |  | new |
| `./guides` | new | 6.5 / 2.9 |  | new |

| Import | 0.14.4 | 0.15.0 | Δ gzip, bytes | Why |
| --- | ---: | ---: | ---: | --- |
| `.` createProjection, normalizeCamera, invertPoint | 1.6 / 0.8 | 3.0 / 1.5 | +687 | projection registry |
| `/overlays` drawRegions | 22.5 / 9.5 | 28.8 / 11.9 | +2430 | culling on more maps 1.15 kB, polygons round a pole 1.04 kB, cull parity fixes 0.25 kB (gzip) |
| `/overlays` viewGeometry | 21.1 / 8.6 | 27.6 / 11.1 | +2491 | culling on more maps 1.04 kB, polygons round a pole 0.96 kB, cull parity fixes 0.50 kB (gzip) |
| `/overlays` planeGeometry | 5.5 / 2.4 | 5.5 / 2.4 | 0 |  |
| `/overlays` drawPlaneRegions | new | 9.0 / 4.0 |  | new |
| `/canvas` paintMapGeometry | 3.1 / 1.5 | 3.2 / 1.6 | +74 | view option |
| `/view` mountMapView | 6.3 / 2.7 | 7.6 / 3.4 | +681 | projection registry |
| `/content` parseContentPack, indexChronoScale | 32.6 / 12.2 | 32.6 / 12.2 | 0 |  |
| `/react/content` TimeAxis | 9.5 / 4.0 | 9.8 / 4.2 | +127 | wheel listener |
| `/editor` createEditState, execute, undo, redo | new | 7.4 / 2.7 |  | new |
| `/editor` decodeProject, encodeProject | 4.0 / 1.7 | 4.7 / 2.0 | +350 | catalogue ids in isProjectionId |
| `/simulation` diffuseTerrain, runSimulation | 53.2 / 23.7 | 53.2 / 23.7 | -1 |  |

### Where the growth from 0.14.4 to 0.15.0 comes from

- **The projection registry** (about 0.7 kB gzip). `createProjection` now looks a definition up in
  a registry that holds the five core definitions with their names in English and Chinese,
  families and properties, where 0.14.4 had a chain of conditionals. Every entry that creates a
  projection carries it: `.`, `/view`, `/canvas`, `/terrain`, `/three`, `/three/react`, `/react`,
  `/adapters` and `/overlays`. The 45 further projections are only in `/projections`.
- **Culling on more maps** (about 1.1 kB gzip on `drawRegions` and `viewGeometry`): the formulas
  of thirteen maps instead of three.
- **Polygons round a pole under a clip circle** (about 1.0 kB gzip on the same imports):
  `circleHeld`, which follows d3's `clipCircle` and `clipRejoin`. A page that draws regions on
  plane frames only can import `drawPlaneRegions` (9.0 / 4.0), which leaves the sphere out.
- **The cull parity fixes** (0.25 kB gzip on `drawRegions`, 0.50 on `viewGeometry`, 0.59 on all
  of `/overlays`): `onCut` where a part of a line would start, `chordFree` and `lineChordFree` for
  edges along the meridian of the centre of a clip circle, the border arcs of
  `createRegionPainter`, and the clearance of every point in `circleHeld`.
- **`/editor` and `/simulation`** grew by whole new modules; the imports sites made from them in
  0.14.4 are the same size, except `decodeProject`, which now knows the 50 catalogue ids (+0.35 kB
  gzip).
- **`TimeAxis`**: the non-passive wheel listener (+0.1 kB gzip).

Nothing else changed size.
