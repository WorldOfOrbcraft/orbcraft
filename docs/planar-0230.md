# lib-planar-0230: planar rings, ring assembly and simplification

Line B of the 0.23.0 dedup round (audit groups 3, 4, 5, 21 and the `labels/visible` part of group 6), plus the
editor's self-intersection test. Every planar ring concept now has one implementation; the old places call it.

## Where each concept lives

| Concept | Module | Notes |
| --- | --- | --- |
| Signed area (`ringArea2`, `ringArea`, `ringArea2Local`, `flatRingArea2`) | `src/geometry/planar.ts` | Shoelace, CCW positive with y up; closing edge added last, so closed and open rings give the same sum. `ringArea2Local` is the translation-safe form `/content/spatial` uses for `regionArea`. |
| Even-odd point tests (`pointInRing`, `pointInRings`, `pointInFlatRing`, `pointInFlatRings`) | `src/geometry/planar.ts` | One crossing formula everywhere. `pointInFlatRings` skips rings by their cached box. |
| Boxes (`ringBox`, `flatBox`) | `src/geometry/planar.ts` | `flatBox` keeps one WeakMap for every module: `pickLine`, `pickArea` and `insideRings` now share it (before, a run's box was computed and cached twice). |
| Point-to-segment distance (`segmentDistance2`) | `src/geometry/planar.ts` | The exact cross-product form of `content/levels` (accurate beside long segments). |
| Signed distance, centre of area, pole of inaccessibility (`signedDistance`, `flatRingCentroid`, `poleOfInaccessibility`) | `src/geometry/planar.ts` | Flat rings (`FlatRings`: `xy` + `start`). Options `box: 'first' \| 'all'`, `maxCells`. |
| Inner points (`scanlinePoint`, `innerPoint`) | `src/geometry/planar.ts` | Linear-time point strictly inside. Which inner point to use: `poleOfInaccessibility` for labels (farthest from the outline), `scanlinePoint` for grouping rings (cheap, strictly inside), `interiorPoint` of `/content/regions` (centroid of the largest earcut triangle) where a triangulation exists anyway. |
| Douglas–Peucker (`douglasPeucker`, `douglasPeuckerWeights`, `maskOfWeights`, `keepThirdCorner`, `keptPoints`) | `src/geometry/simplify.ts` | `keep` callback for points that must stay (they split the line first); `ring: true` for rings (anchors: first vertex and the farthest from it). Weights: the largest tolerance that keeps each point, for many scales at once. |
| Rings from directed edges (`linkDirectedEdges`, `loopsOf`) | `src/content/nestRings.ts` | Exact-coordinate vertex ids (a hash on the bits of x, y; −0 is 0) and CSR edge lists instead of string keys. |
| Holes at any depth (`nestRings`) | `src/content/nestRings.ts` | `trust: 'containment'` (default, as before) or `'orientation'` (shapefile, traced rings); `orphans: 'drop' \| 'exterior'`, `onOrphan`, `order: 'area' \| 'input'`. |

New entries: `./geometry/planar` and `./geometry/simplify` (pure functions, no dependencies). `./content/union` also
exports `linkDirectedEdges` and `NestRingsOptions`.

Kept on purpose (not duplicates):
- The Rust `significance` kernel and `rankRegionTopology` (`/content/simplify`): topology-aware ranking that keeps
  arcs apart, a different algorithm from Douglas–Peucker.
- The banded crossing test of the region index in `/content/spatial` (edges bucketed by y): an accelerated variant
  for repeated queries, with the same crossing rule.
- `planeBoxOf` of `overlays/plane`: a box per geometry object that turns NaN when a coordinate is not finite.
- The hole assignment of `/content/antimeridian` (probe vertex chosen off the exterior's corners) and of
  `buildRegionTopology` (works on arc references); both now use `pointInRing`.

### Aliases

| Alias | Of | Removal |
| --- | --- | --- |
| `ringArea2` of `./editor` (`editor/plane.ts`) | `ringArea2` of `./geometry/planar` (re-export) | public API: kept through 0.x, removed at 1.0 |
| `ringsContain(rings, p)` of `./editor` | `pointInRings(rings, p[0], p[1])` | as above |
| `insideRings` of `./overlays/pick` | `pointInFlatRings` | as above |
| `piecePole` of `./labels` | `poleOfInaccessibility(…, {box: 'all', maxCells: 4096})` | as above |

Removed internal copies: `signedArea` and `openRingArea` of `content/kernel.ts` (not exported), `scanPoint` of
`content/regions.ts` (`@internal`; `content/topology.ts` now imports `scanlinePoint`).

### Regression check

`bun run check` runs `tools/lint/planar.ts`: it fails when a module of `src` other than `geometry/planar.ts`,
`geometry/simplify.ts` and `content/nestRings.ts` defines `ringArea`, `area2`, `signedArea`, `pointInRing(s)`,
`inRing`, `innerPoint`, `scanPoint`, `signedDistance`, `segmentDistance2`, `polylabel`, `douglasPeucker`, `thin`,
`simplifyRing`, `insideRings`, `boxOf`, `loopsOf`…, or writes the even-odd crossing test inline. The allowlist names
the files other lines own this round (`data/mvt.ts`, `content/placing.ts`) and the definitions that are something
else under the same name (ellipsoidal and triaxial `ringArea`).

## Before and after, per group

| Group | Before | After |
| --- | --- | --- |
| 3 signed area | 11 copies (kernel ×2, repair, contours, shapefile, spatial, labels/regions, labels/visible, editor/plane, antimeridian, hydrology, nestRings inline) | 1 (`ringArea2` + `ringArea2Local` for the translation-safe form) |
| 3 point in ring | 14 copies (repair, contours, shapefile, nestRings, hydrology, antimeridian, regions, pickShape, seeds ×2, simplify `inPocket`, editor/plane, topology inline, labels ×2 inside distances) | 1 per layout (nested, flat) |
| 3 box cache | 2 WeakMaps over the same runs (pick, pickShape) | 1 |
| 3 segment distance | 6 (spatial, simplify `near2`, pick `runDistance`, labels ×2, levels inline) | 1 |
| 4 inner point | 4 identical + `scanPoint` | 1 (`scanlinePoint`) |
| 4 edge walk | 2 (contours `rings`, repair `linkEdges` + `loopsOf`) | 1 (`linkDirectedEdges`) |
| 4 hole assignment | 4 (repair `assemble`, contours `polygons`, shapefile `polygonOf`, seeds) + nestRings | 1 (`nestRings`) |
| 5 Douglas–Peucker | 4 TS (coast, mapDisplayDetail, levels `thin`/`thinRing`, spatial `simplifyRing`) | 1 (`geometry/simplify`) |
| 21 pole / signed distance / centroid | 2 / 3 / 2 | 1 / 1 / 1 | |

`src` diff: 24 files, 871 insertions, 906 deletions, including the two new modules (445 lines) and the new
capabilities (orientation mode, weights, the sweep). Outside the two new modules: 426 insertions, 906 deletions (480 lines fewer).

## Behaviour changes

- **Polar regions in `visibleRegionPieces` / `visibleRegionLabelCandidates`** (group 6): rings are wound by
  `windPolygonForD3` (the nearer pole bounds a ring round the pole axis) instead of by their planar area, which
  picked the wrong side for a ring round a pole. Correct now; no switch (the old answer was a bug).
- **`mapDisplayDetail` seam vertices**: vertices at |lon| ≥ 179.999 are fixed anchors that split the line before
  Douglas–Peucker; before, they were taken greedily inside the search, so which other vertices stayed depended on
  where seam vertices fell in a range. Both keep every seam vertex; the other kept vertices may differ. Display only;
  no switch.
- **Distances**: `signedDistance`, the pole search and the label simplification use the exact cross-product distance;
  results may differ in the last bits (`regionLabelPoint` returns the same point in the benchmark case).
- **`piecePole`** also tries the centre of area as a starting guess, as `regionLabelPoint` did; same precision bound.
- **`nestRings` probe**: the point tested for a ring is `scanlinePoint` (a span of positive width, strictly inside);
  before, a zero-width span could be taken. Differs only for degenerate rings.
- **`readShapefile`**: a polygon part with no area is dropped; before it went through the hole path and usually came
  out as an orphan exterior counted in `orphanHoles`. Migration: none expected (such parts draw nothing).
- **`seedPartition`**: holes are placed by `nestRings` (probe strictly inside the hole) instead of by the midpoint of
  the hole's first edge. Same output in every test; more robust where that midpoint lies on a shared boundary.
- Repair, contours (lines, areas, bands) and shapefile output are unchanged in the existing tests: their
  orientation-trusting assembly already handled any depth; it now also culls by box and sorts by area, and the
  multi-level cases are covered by `tests/unit/planar-0230.spec.ts`.

## Profiling and targets

Hot paths of this line, found with `bun --cpu-prof` and `tools/perf/planar-0230.ts`:

| Path | Before: where the time went | Target | Reached |
| --- | --- | --- | --- |
| `contourAreas`/`contourBands`/`contourLines` | 60–65 % in string vertex keys and Map lookups (`keyOf`, edge cancellation), 8 % in `splitAt` scanning whole grid lines | ≥ 2× | 2.9× / 4.7× / 5.1× |
| `selfIntersection` (editor) | all n² arc or segment tests, each allocating vectors | ≥ 10× at 1000+ vertices | 6.6–26× |
| `readShapefile` polygons | holes × exteriors containment, no box cull | ≥ 3× | 5.0× |
| `mapDisplayDetail` over zoom levels | a full Douglas–Peucker per ring per level | ≥ 3× over 9 levels | 6.0× |
| `regionLabelPoint`, `piecePole` | pole search (signed distance) | no regression | 1.2× / 1.15× |
| `pickArea` hover | ray casts; box cache duplicated with `pickLine` | no regression | 1.0× (one cache instead of two) |

### Benchmarks

`bun tools/perf/planar-0230.ts --rounds 5` (each case in its own process; old and new alternate, median of 5 rounds,
each round a median of 3–7 runs). Intel Core i9-14900KF, 32 GB, Windows 10, Bun 1.4.4; other agents were running
tests on the machine, so absolute times are noisy and the ratios are the result.

| Case | Before ms | After ms | Ratio |
| --- | ---: | ---: | ---: |
| selfIntersection plane 200 vertices | 0.32 | 0.13 | 2.4× |
| selfIntersection sphere 200 vertices | 3.21 | 0.26 | 12.2× |
| selfIntersection plane 1000 vertices | 7.85 | 1.18 | 6.6× |
| selfIntersection sphere 1000 vertices | 144.48 | 5.78 | 25.0× |
| selfIntersection plane 4000 vertices | 123.37 | 11.86 | 10.4× |
| selfIntersection sphere 4000 vertices | 2947.70 | 111.10 | 26.5× |
| contourAreas 512² rough, 3 thresholds | 175.37 | 61.29 | 2.9× |
| contourLines 512² rough, 3 levels | 218.92 | 42.60 | 5.1× |
| contourBands 512² rough, 4 thresholds | 396.94 | 84.08 | 4.7× |
| readShapefile 3000 exteriors + 3000 holes | 157.79 | 31.75 | 5.0× |
| mapDisplayDetail 250k vertices, zooms 0..8 | 1220.04 | 204.83 | 6.0× |
| simplifyCoast 200k vertices, 5 tolerances | 397.65 | 227.87 | 1.7× |
| regionLabelPoint 22k vertices | 4.72 | 4.01 | 1.2× |
| piecePole 3000 px vertices | 0.91 | 0.79 | 1.15× |
| pickArea 2000 areas × 2000 pixels | 47.33 | 48.09 | 1.0× |

What made the difference:
- Ring assembly: exact vertex ids by hashing coordinate bits, CSR lists of leaving edges, reused loop marks
  (`linkDirectedEdges`); numeric directed-edge keys for the band cancellation; sorted cut lists bisected in
  `splitAt`; `nestRings` sorts by area and culls by box before the containment test.
- Editor: a sweep over edge boxes on the axis with the widest spread; on the sphere the box of the ball with the chord
  as diameter, which holds the minor arc. The first meeting pair in the old scan order is kept, so answers match
  the O(n²) scan (tested on 600 random rings, valid and tangled, both surfaces).
- Simplification: the split tree of Douglas–Peucker does not depend on the tolerance, so `douglasPeuckerWeights`
  gives every point the largest tolerance that keeps it; `mapDisplayDetail` caches the weights per source ring and
  each zoom level only thresholds them (same points as a fresh `douglasPeucker`, tested at five tolerances).

Not done, with reasons:
- **WASM/SIMD, workers, GPU**: after the algorithmic changes the remaining time is in building GeoJSON output
  (nested arrays) and in `arcsMeet`'s vector allocations (`editor/sphere.ts`, outside this line). Moving the walks to
  WASM would add marshalling of nested positions in and out that costs about what the walk now takes.
- **Weights cache for `simplifyCoast`**: it simplifies projected points, which change with the projection on every
  call, so a cache keyed by line would rarely hit. Not measured further.
- **A spatial index for `pickArea`**: not tried; rings are already culled by their cached boxes and the case is on par.

## Entry sizes

`tools/perf/entry-sizes.ts` (gzip, bytes) and a source-level comparison with Bun.build (minified, gzip 9):

| Probe | Before | After | Why |
| --- | ---: | ---: | --- |
| `/geometry/planar pointInRings, ringArea` | — | 260 | new |
| `./geometry/planar` (all) | — | 2162 | new |
| `./geometry/simplify` (all) | — | 911 | new |
| `/content/union nestRings` | 873 | 1145 | orientation mode, orphans, input order |
| `/data/shapefile readShapefile` | 2614 | 3181 | assembly through `nestRings` (any depth, box cull) |
| `/data/contours contourLines, contourAreas, contourBands` | 14309 | 15566 | `linkDirectedEdges` with vertex ids, bisected `splitAt` (JS without the kernel: under 3000 before, 3720 after) |
| `/content/seeds seedPartition` | 8456 | 9320 | holes through `nestRings` |
| `/labels visibleRegionLabelCandidates` | 1780 | 2524 | `windPolygonForD3` (polar fix, ~600 B) and the shared pole search |
| `/labels regionLabelAnchors, regionLabelCandidates` | 3271 | 3199 | smaller |
| `/content/spatial regionLabelPoint` | 2053 | 2117 | |
| `mapDisplayDetail` | 902 | 1298 | weights cache and the shared Douglas–Peucker |
| `/editor createEditState, execute, undo, redo` (raw) | 8032 | 8071 | box sweep of `selfIntersection` |
| `/editor pickFeature, snapPointer` (raw) | 5046 | 5067 | `ringsContain` over `pointInRings` |

The size budgets of `shaking-0155-edit-labels`, `shaking-0156-labels`, `shaking-0160-data` (contours JS 3000 → 3800,
contours with kernel 15500 → 15900), `shaking-0160-worlds` and `shaking-0190-labels` are raised by these amounts, each with a comment pointing here. Importers that use none of
the changed functions are unchanged.

## Extension points

- `douglasPeucker(points, tolerance, {keep})`: any rule for points that must stay (seams, shared corners, named
  places) without a change in the library; `douglasPeuckerWeights` + `maskOfWeights` for multi-scale callers.
- `nestRings(rings, {trust, orphans, onOrphan, order})`: data sources choose how far to trust ring orientation and
  what to do with stray holes.
- `poleOfInaccessibility(flat, precision, {box, maxCells})` and the flat-ring helpers (`flatRingsOf`,
  `flatRingsOfRuns`) for label placement on any ring layout.

## Upstream

No dependency was a bottleneck on these paths (d3-geo only enters through the projection streams of
`visibleRegionPieces` and `screenShape`, which this line does not change; earcut is untouched). No issue or PR filed.

## Files outside the audit's list

- `src/content/topology.ts`: two lines (it imported the removed `scanPoint`; its inline crossing test is now
  `pointInRing`).
- Size budgets of five shaking tests (see Entry sizes).

## Left for other lines

- `data/mvt.ts` `ringArea` (y-down tile area): lib-runtime-0230.
- `content/placing.ts` point-in-ring and boxes, `overlays/regions.ts` `ringTurn`: lib-sphere-0230.
- `editor/sphere.ts` `arcsMeet` allocates vectors per call; an allocation-free version would speed up the sphere
  self-intersection test further (sphere line).

## Site code that can go

- Hand-written ray casts, shoelace sums, polylabel and Douglas–Peucker copies in sites: import from
  `./geometry/planar` and `./geometry/simplify`.
- Homo's `simplifyCoast` and Evo's `mapDisplayDetail` call sites need no change (same API); Evo gets the per-ring
  weights cache when it upgrades.
