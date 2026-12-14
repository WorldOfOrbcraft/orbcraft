# 0.23.0 sphere line: angles, great circles, winding and the stream probe

Groups 1, 2, 6, 7 and 20 of the 2026-12-14 duplicate audit. Each concept now has one implementation in a named
module; the other places import it or are thin aliases of it. `bun tools/check-definitions.ts` (the first step of
`bun run check`) refuses a new copy.

| Concept | The one implementation | Copies before | After |
| --- | --- | --- | --- |
| `RAD`, `DEG` | `src/core/angles.ts` | 45 local constants | 1 (the last 3, in `editor/validate`, `production/textures` and `terrain/render`, moved over at the merge) |
| Longitude wrap, shorter turn | `core/angles`: `wrapLongitude(value, seam)`, `shorterTurn(from, to)` | 2 public `wrapLongitude` with different meanings, 14 local wraps and signed differences | 1 (`./geodesy`'s name is an alias; `view/gestures.ts` keeps its own seam handling; `data/mvt.ts` lost its copy in the runtime line) |
| Unit vectors, central angle, bearing, destination, interpolation | `src/core/sphereMath.ts` (new, no d3) | `geodesy/sphere`, `editor/sphere`, `content/{placing,nearest,frames,world,dispersal}`, `geodesy/locate`, `editor/{topology,brush}`, `adapters/thematic`, `projections/bounds`, `core/sphere`, `guides/terminator`: about 20 | 1 (`content/sphereSurface`'s portable copy and three's Y-up `unitPosition` kept on purpose; `content/seeds` belongs to the planar line) |
| Winding for d3 | `src/geodesy/sphereWinding.ts` `windPolygonForD3(polygon, copy, polar)` | 5 strategies (sphereWinding, `overlays/regions` windPolar, `editor/validate` fixRings, evo's `orientRing`, `labels/visible`) | 1 (`labels/visible` belongs to the planar line) |
| Stream probe | `src/core/streamProbe.ts` `streamPointProbe`, `streamProbe` | 6 (`visiblePointProjector`, `labelProjector`, `guides/distortion`, `guides/graticule`, `view/extent`, `overlays/caps`) | 1 (`overlays/caps` asks another question, with the postclip swapped out, and is an exception in the check) |
| Graticule ranking and seam nudge | `src/guides/graticuleRank.ts` (internal) | 2 (`guides/graticule`, `labels/graticule`) | 1 |

Lines in `src/`: +270 −347 in existing files, +187 in the three new modules (net about +110, most of it doc comments
of the new modules); the code itself shrank.

## Aliases and their removal

- `wrapLongitude` of `./geodesy` is `wrapLongitude(lon, 'east')` of the main entry, marked `@deprecated`; removal
  planned for 0.25.0.
- `editor/sphere`'s `toVector`, `toLonLat`, `cross`, `dot`, `slerp`, `angleBetween` are names for `core/sphereMath`
  (`slerp` is `interpolateGreatCircle`); kept, they are the editor's public names.
- `geodesy/sphere` re-exports `centralAngle`, `initialBearing`, `interpolateGreatCircle` from `core/sphereMath` (the
  same functions; no removal planned).
- `visiblePointProjector` is `streamPointProbe(projection).project`; `labelProjector` is
  `streamProbe(project, {offCanvas}).project` (both kept).
- `overlays/regions`' `windPolar` is a one-line call of `windPolygonForD3(polygon, false, pole)`.

## Behaviour changes

| Where | Before | Since 0.23.0 | Old behaviour |
| --- | --- | --- | --- |
| `fixWinding` (`/editor`), `createEditState` commands | a ring was turned when `geoArea > 2π`: a band between two rings round the pole came out empty (area 0, measured on 0.22.0) | the library's rule: planar figure, a ring round the pole bounds the nearer cap, two such rings the band | none offered: the old result was wrong; a page that wants d3's own orientation keeps the rings it drew and does not call `fixWinding` |
| `sphericalMapCollection` (main entry, from evo) | each ring alone turned to enclose less than a hemisphere (`geoArea`): the same empty band; a hole read by itself | `windPolygonForD3` on the source ring, then the seam/pole nudge | as above |
| `slerp` (`/editor`), placing `between` | acos: arcs under ~1e-8 rad (6 cm on the Earth) returned the start; antipodal ends gave a point picked by rounding | atan2: short arcs interpolate; antipodal ends give `[NaN, NaN]` (`slerp`) or a placing problem ("antipodal") | none: both old results were wrong |
| `windForSphere`, `rewindForD3`, `ringWinding`, `woundForSphere` | sphereWinding read a ring closed along a pole (−180 → 180 at ±90, as `splitAtAntimeridian` closes a cut cap) as once round the pole, and ignored the closing edge of an open ring | a step along a pole is taken as written (a planar figure, as `/overlays` read it before), and an open ring counts its closing edge | none needed: the areas of the closed-cap figures are the same, and every ring the library writes is closed |
| `woundForSphere(…, 'north' / 'south')` | a ring was "round the pole" when it travelled more than 180° | when it travels a whole turn (to 1e-8°), as in the rest of the library | — |
| `sphereDestination`, `destinationByAngle`, thematic flow, content frames | asin/atan2 form (0/0 at a pole) | rotation in the tangent frame (from `adapters/thematic`): equal to 1e-12 rad away from the poles, the limit at a pole | — |
| `solarAltitude` | 90 − acos of the dot product | 90 − `centralAngle` (atan2): the same but near the zenith and the nadir, where acos lost digits | — |
| `surfaceDistanceM` (main entry), `frameDistanceM`, `sphericalMetric.distance` | d3 `geoDistance` | `centralAngle` (same results to 1e-12 rad; `sphericalMetric.distance` is no longer d3's function object) | — |
| `streamProbe` users | `visiblePointProjector` returned a pixel d3 emitted even if not finite | not finite is not drawn (as `labelProjector` always did) | — |

Public signatures are unchanged except for the added optional `seam` of `wrapLongitude` (`windPolygonForD3` and its
new `polar` argument are internal). Calling `wrapLongitude` as an array callback is safe (the index is not a seam).

## New exports (main entry, tree-shakeable)

`RAD`, `DEG`, `LongitudeSeam`, `shorterTurn`; `toUnitVector` (optional `into` for no allocation), `fromUnitVector`,
`cross3`, `dot3`, `length3`, `vectorAngle`, `centralAngle`, `initialBearing`, `destinationByAngle`,
`greatCircleInterpolator`, `interpolateGreatCircle`, `Vec3`; `streamProbe`, `streamPointProbe` and their types.

## Extension points

- `streamProbe(projection, {offCanvas})` takes any function of a position (a polar chart, a camera model) as well as a
  d3 projection; `shown` allocates nothing, `x`/`y` hold the pixel.
- `woundForSphere(geometry, polar)` of `/overlays` still takes a `PolarRings` function that chooses the reading per
  geometry; all readings now go through the one `windPolygonForD3`.
- `tools/check-definitions.ts` holds the rules as a table (`pattern`, `home`, `allowed` with a reason); a new concept
  adds a row. An exception that is no longer needed fails the check, so the list only shrinks.

## Profile and targets (maximize brief)

Hot paths of this line, measured with `tools/perf/sphere-0230.ts` (Bun 1.4.4, Windows 10, shared with other agents'
browsers and tests): the raster inversion (`invertPoint` per pixel, through the probe), the terrain brush (a central
angle per cell), graticule labels (a probe per candidate), winding of polar regions (per geometry, cached by the
painters) and the great-circle primitives. Targets were: no regression on the probe paths, the brush at least 1.2×,
winding of polar rings at least 2× in the editor.

The script loads the 0.22.0 checkout's `src` in the same process (`--baseline <checkout>`) and runs old and new in
alternation, the order flipped each round; medians of 21 rounds. Separate processes differed by up to 20% on an
unchanged control (d3's `geoDistance`), so only the in-process numbers are given.

| Workload | Size | 0.22.0 | 0.23.0 | |
| --- | --- | --- | --- | --- |
| `centralAngle` | 200 000 pairs | 16.49 ms | 17.13 ms | 0.96× (noise: same formula; control 0.95×) |
| d3 `geoDistance` (control) | 200 000 pairs | 31.15 ms | 32.79 ms | 0.95× |
| editor `slerp` | 200 000 pairs | 37.07 ms | 30.22 ms | 1.23× |
| `sphereDestination` | 200 000 starts | 18.66 ms | 17.92 ms | 1.04× |
| `paintTerrain` | 2048 × 1024 grid, r = 2000 km | 7.70 ms | 5.83 ms | 1.32× |
| `invertPoint` | 512 × 512 orthographic | 88.38 ms | 84.11 ms | 1.05× |
| `graticuleLabelRequests` | 107 lines, globe 800 × 800 | 2.56 ms | 2.58 ms | 0.99× |
| `graticuleLabels` | 107 lines, `minSpacingPx` 30 | 0.31 ms | 0.31 ms | 1.00× |
| `woundForSphere` | 64 polar polygons × 3600 points | 7.10 ms | 6.91 ms | 1.03× (1.6–3× in other runs) |
| editor `fixWinding` | 64 polar polygons × 3600 points | 20.10 ms | 5.38 ms | 3.74× (3.7–8× in other runs) |

What made the differences: `Math.sqrt` of the sum of squares in place of `Math.hypot` in `core/sphereMath` (hypot
measured five times slower in Bun 1.4; the operands are unit-vector components, nowhere near overflow or underflow);
the brush's `centralAngle` with a reused position array in place of d3's `geoDistance` and a new array per cell; the
editor's winding by one pass over the ring in place of d3's `geoArea` stream. The probe's `project` writes the stream
call out rather than calling `shown`, and tests with `Number.isFinite`, so the probe paths stay at 0.22.0's speed.

Not done, under 5% or not worth it: precomputing per-row sines in the brush (the trigonometry is 4 of 6 calls per
cell, but the dab is already 6 ms for 290 000 cells, and `centralAngle` stays the one formula); moving any of these to
Rust/WASM or a GPU (each is a handful of floating-point operations per call; the WASM crossing would cost more than
the call, and the batch workloads of this line — winding, the brush — are far below a frame); a Worker pool (same
reason). No upstream bottleneck was found; d3's `geoDistance` is slower than `centralAngle`, but by design (haversine
for d3's spherical math) and no longer used on the library's hot paths, so no upstream change is proposed.

## Entry sizes (`tools/perf/entry-sizes.ts`, minified / gzip bytes, d3 external)

Of 343 probes (one, `./production/node`, does not bundle for the browser in either), 217 are unchanged; the larger
changes:

| Probe | 0.22.0 | 0.23.0 | Why |
| --- | --- | --- | --- |
| `.` (whole entry) | 35 974 / 11 790 | 38 823 / 12 883 | sphereMath and streamProbe exported from it; `sphericalMapCollection` winds by the library's rule instead of d3's `geoArea` |
| `/editor createEditState, execute, undo, redo` | 8 032 / 2 932 | 9 215 / 3 541 | `fixWinding` by `windPolygonForD3` (d3's `geoArea` was external and so free in this count; with d3 bundled, Rollup's first screen of `/editor` holds 4.2 kB of d3 in place of 6.1 kB) |
| `./adapters` | 4 042 / 1 925 | 5 957 / 2 737 | great circles of `core/sphereMath` in place of d3's `geoInterpolate`/`geoDistance` (external here) |
| `/overlays drawRegions` | 35 557 / 14 597 | 36 159 / 14 873 | the full `windPolygonForD3` in place of the overlays' shorter copy |
| `/overlays woundForSphere` | 1 352 / 731 | 1 873 / 989 | the same |
| `/view viewExtent` | 3 274 / 1 560 | 3 946 / 1 807 | `streamProbe` (also plain functions and `offCanvas`) |
| `. normalizeCamera, invertPoint` | 1 191 / 668 | 1 437 / 759 | `streamPointProbe` and the `seam` argument of `wrapLongitude` |
| `/projections measureUnitBounds` | 1 631 / 923 | 2 056 / 1 144 | `destinationByAngle` and the probe |
| `/content frameConverter` | 5 497 / 1 942 | 5 691 / 2 108 | `destinationByAngle`, `centralAngle`, `initialBearing` |
| `/geodesy sphereArea, sphereCentroid` | 377 / 272 | 345 / 249 | smaller |
| `./simulation`, `./worlds`, `/content parseContentPack…` | | 18–139 B smaller | `RAD` as a literal that bundlers drop where unused |

`RAD` and `DEG` are written as literals (exactly `Math.PI / 180` and `180 / Math.PI`, held by a test): Bun keeps an
unused `Math.PI / 180`, so the literal is dropped where the constant is not used, at the cost of 4–9 B gzip where it
is (the three by-id projection modules that use it). The size tests that hold older budgets were raised by these
amounts, each with a comment naming this document; `tests/unit/bundler-split.spec.ts` now expects less d3 in
`/editor` (4.2 kB, its winding no longer `geoArea`) and `package-layout.spec.ts` no d3 in `dispersalFrames`.

## Tests

- `tests/unit/sphere-0230.spec.ts`: the constants; both seams of `wrapLongitude` against the two old formulas over
  random and seam values; `shorterTurn`; central angle at 1e-12 rad and 1e-10 rad from antipodal (acos returns 0);
  agreement with d3's `geoDistance` (1e-12) and `geoInterpolate` (1e-9 rad); short-arc and antipodal interpolation;
  destination against the textbook form (1e-12 rad) and at a pole; placing between antipodes; the probe (far side,
  `offCanvas`, plain functions); the band, cap and named-pole winding in the editor, the evo module and the overlays.
- The geodesy and guides import lists now allow core's leaf modules (`angles`, `sphereMath`, `streamProbe`).

## Left for other lines or later

- `content/seeds.ts`, `content/spatial.ts` (planar line), `view/gestures.ts` (interact line), `data/mvt.ts` (runtime
  line) keep their local `RAD`, wrap and acos; the check lists them as exceptions to delete when those lines merge.
  `labels/visible.ts`'s planar winding (group 6) is the planar line's.
- `graticuleLabels` as a thin wrapper of `graticuleLabelRequests` plus a layout (group 20, "medium term"): not done;
  the two now share ranking, seam and probe, and their outputs differ in form (positions vs. requests).
- `geodesy/locate`'s vector-form bearing and move stay: they work on vectors inside an optimiser and have no
  longitude/latitude counterpart to share.
- `mulberry32` in the check: the random module is the runtime line's.

## Code sites can delete

- Evo: `src/utils/mapProjection.ts` `wrapLongitude` → the main entry's `wrapLongitude`.
- Solar: the local `RAD`/`DEG_TO_RAD` constants (`engine/ephemeris/catalogPoints.ts`, `orbitCovariance.ts`,
  `lib/ephemeris.ts`, `lib/gaiaChunks.ts`) → `RAD` from the main entry; note `orbitCovariance.ts` calls its radians
  per degree `DEG`, the opposite of the library's `DEG`.
- Arda atlas: `src/map/replay.ts` `radians` → `RAD`.
- Any site code that writes a haversine, an acos great-circle angle or its own slerp → `centralAngle`,
  `interpolateGreatCircle` or `greatCircleInterpolator`; its own d3 stream probe → `streamProbe`.
