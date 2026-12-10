# Entry sizes: 0.15.2 and the split frames

What a site's chunks loaded on demand put into its first chunk (d3-geo and d3-array are one file
each) is measured in `docs/bundling.md`, with the configuration that keeps it out (`/bundler`).

The formulas by which the view culling knows a map, registered one map at a time
(`docs/cull-split.md`), measured on 0.15.2 (its `dist`, built at 25a56b3) and on the branch
`t3/split-projection-frames` (`bun run build:lib`) with `bun tools/perf/entry-sizes.mjs <package root>`
as in the sections below, and again with `--d3`, which bundles d3-geo and d3-geo-projection as a
site bundles them. The frame probes import `drawRegions` or `viewGeometry` from `/overlays` and
register the frames of some maps (`registerProjectionFrame`, the core frames from `.` and the
others from `/projections`); 0.15.2 has nothing to register and carries all thirteen formulas, so
its column is the function alone. Bytes minified / gzip; the difference is in gzip bytes.

| Import | 0.15.2 | split | Δ gzip | 0.15.2, d3 bundled | split, d3 bundled | Δ gzip |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `drawRegions`, frames: Equal Earth + orthographic | 28,847 / 11,899 | 27,939 / 11,456 | −443 | 44,572 / 17,732 | 43,749 / 17,347 | −385 |
| `drawRegions`, frames: equirectangular | 28,847 / 11,899 | 27,902 / 11,445 | −454 | 44,572 / 17,732 | 43,712 / 17,333 | −399 |
| `drawRegions`, frames: all thirteen | 28,847 / 11,899 | 30,709 / 12,663 | +764 | 44,572 / 17,732 | 45,451 / 18,136 | +404 |
| `viewGeometry`, frames: Equal Earth + orthographic | 29,899 / 11,983 | 28,987 / 11,539 | −444 | 40,945 / 16,286 | 40,122 / 15,909 | −377 |
| `viewGeometry`, frames: equirectangular | 29,899 / 11,983 | 28,950 / 11,532 | −451 | 40,945 / 16,286 | 40,085 / 15,892 | −394 |
| `viewGeometry`, frames: all thirteen | 29,899 / 11,983 | 31,759 / 12,750 | +767 | 40,945 / 16,286 | 41,822 / 16,689 | +403 |
| `drawRegions`, no frame | 28,847 / 11,899 | 27,759 / 11,376 | −523 | 44,572 / 17,732 | 43,569 / 17,280 | −452 |
| `.` createProjection, `/overlays` drawRegions, viewGeometry (as Azeroth imports them) | 41,421 / 16,577 | 40,676 / 16,156 | −421 | 66,202 / 25,825 | 65,547 / 25,463 | −362 |

With d3 external, an import of the frames from `/projections` keeps the names of every
d3-geo-projection import of that entry (Bun leaves an unused import of an external module in
place), which is most of the +764 of all thirteen; with d3 bundled the cost of registering all
thirteen is the thirteen frame objects, the registry and the call, +404. The formulas themselves
were about 1.0 kB minified, 0.45 kB gzip of `drawRegions` with d3 bundled; the rest of the growth
of `/overlays` since 0.14.4 is the culling, not the formulas.

Entries that change (d3 external; with d3 bundled in brackets):

| Entry or import | 0.15.2 | split | Δ gzip | Why |
| --- | ---: | ---: | ---: | --- |
| `.` | 14,474 / 6,097 | 15,213 / 6,326 | +229 (+180) | the five core frames, the registry |
| `./projections` | 8,147 / 3,184 | 10,811 / 4,270 | +1,086 (+886) | the eight catalogue frames, with the four formulas written here |
| `./overlays` | 84,505 / 33,743 | 83,413 / 33,234 | −509 (−471) | no formula |
| `./react` | 77,717 / 33,770 | 78,222 / 33,935 | +165 (+125) | createProjection registers the frame of its map |
| `./terrain` | 69,140 / 31,169 | 69,648 / 31,350 | +181 (+125) | the same |
| `./view` | 10,478 / 4,410 | 10,985 / 4,566 | +156 (+112) | the same |
| `.` createProjection, normalizeCamera, invertPoint | 3,273 / 1,562 | 3,768 / 1,725 | +163 (+112) | the same |
| `/view` mountMapView | 7,910 / 3,417 | 8,415 / 3,572 | +155 (+108) | the same |
| `/overlays` viewGeometry | 29,899 / 11,983 | 28,809 / 11,467 | −516 (−452) | no formula |
| `/overlays` createRegionPainter | 54,994 / 22,495 | 53,902 / 21,988 | −507 (−431) | no formula |

Every other entry and import is the same size to the byte. `tests/unit/frame-split.spec.mjs`
bundles `drawRegions` with the Equal Earth and orthographic frames and fails if another formula
comes with it.

## 0.15.1 and 0.15.2

Every entry of `package.json` and the imports below, bundled from 0.15.1 as installed from its
release tarball (`dajiaohuang-orbcraft-0.15.1.tgz`, built at 0d79e97) and from 0.15.2 (next at
e770445, `bun run build:lib`), with `bun tools/perf/entry-sizes.mjs <package root>` and the method
of the section "0.14.4 and 0.15.0" below. The probes `wrapSigned`, `normalizeCamera, invertPoint`
and `/projections measureUnitBounds` were added to the tool for this release; the 0.14.4 column is
the 0.14.4 tarball measured the same way. kB minified / kB gzip; the difference is 0.15.2 − 0.15.1
in gzip bytes.

| Entry or import | 0.14.4 | 0.15.1 | 0.15.2 | Δ gzip, bytes | Why |
| --- | ---: | ---: | ---: | ---: | --- |
| `.` | 12.7 / 5.3 | 14.1 / 6.0 | 14.5 / 6.1 | +70 | core definitions written as plain literals, Mercator's range written out |
| `./react` | 76.0 / 33.0 | 77.4 / 33.7 | 77.7 / 33.8 | +36 | the same, through createProjection |
| `./react/editor` | new | 18.3 / 6.8 | 17.3 / 6.2 | −564 | no core definitions where no projection is created |
| `./terrain` | 67.5 / 30.3 | 68.8 / 31.1 | 69.1 / 31.2 | +50 | the same as `.`, through the terrain raster |
| `./three` | 36.2 / 13.6 | 37.3 / 14.2 | 36.5 / 13.8 | −446 | no core definitions (normalizeCamera only) |
| `./view` | 8.7 / 3.6 | 10.2 / 4.4 | 10.5 / 4.4 | +41 | the same as `.`, through createProjection |
| `./overlays` | 74.8 / 30.0 | 85.6 / 34.3 | 84.5 / 33.7 | −579 | no core definitions (visiblePointProjector only) |
| `./canvas` | 5.4 / 2.4 | 6.5 / 3.0 | 5.5 / 2.5 | −548 | the same |
| `./three/react` | 26.8 / 10.5 | 27.9 / 11.0 | 27.1 / 10.6 | −454 | the same as `./three` |
| `./editor` | 7.5 / 3.2 | 27.3 / 10.2 | 26.3 / 9.7 | −513 | the same as `./overlays` |
| `./adapters` | 4.2 / 2.0 | 5.2 / 2.5 | 4.0 / 1.9 | −596 | wrapLongitude from the angle module |
| `./projections` | new | 7.7 / 3.1 | 8.1 / 3.2 | +127 | `/*#__PURE__*/` marks kept in the output for the application's bundler |
| `.` createProjection, normalizeCamera, invertPoint | 1.6 / 0.8 | 3.0 / 1.5 | 3.3 / 1.6 | +44 | as `.` |
| `.` wrapSigned | 0.2 / 0.2 | 1.2 / 0.8 | 0.1 / 0.1 | −645 | the angle module, with nothing at its top that runs |
| `.` normalizeCamera, invertPoint | 1.0 / 0.5 | 2.0 / 1.1 | 1.2 / 0.6 | −456 | latitude ranges of the core five without their definitions |
| `/projections` measureUnitBounds | new | 7.4 / 2.9 | 1.9 / 1.0 | −1955 | the catalogue no longer built where nothing reads it |
| `/view` mountMapView | 6.3 / 2.7 | 7.6 / 3.4 | 7.9 / 3.4 | +46 | as `.` |
| `/editor` decodeProject, encodeProject | 4.0 / 1.7 | 4.7 / 2.0 | 4.7 / 2.0 | +4 | catalogue ids built on first use |

Every other entry and import is the same size to the byte.

These numbers keep d3-geo and d3-geo-projection external, so they understate what the regression
cost an application, whose bundle takes d3 in. Bundled as an application bundles it (Vite 8.3.6, `build.lib`,
minified, d3 bundled, peers external, the comments naming each module's path removed; brotli at its
default quality; each version installed from its release tarball):

| Import | 0.14.4 | 0.15.1 | 0.15.2 |
| --- | ---: | ---: | ---: |
| `.` wrapSigned | 122 B | 8,155 B | 122 B |
| `.` normalizeCamera, invertPoint | 483 B | 8,481 B | 617 B |

`tests/unit/shaking-0152.spec.mjs` bundles these and other imports from `dist` with Bun and Vite,
d3 bundled, and fails if one of them carries a d3 projection or outgrows its bound.

## 0.15.0 and 0.15.1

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
