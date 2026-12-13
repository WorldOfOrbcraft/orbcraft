# 从种子生成区域

[当前指南 · 区域拓扑与离散网格](guides/geometry.md) · [手册](README.md)

先固定不可修改的区域，再对可分配空间设置距离和掩膜。明确处理等距情况。

**验收方法**　检查未分配面、重复覆盖和孤立小块，记录生成参数。

## 相关入口

[`./content/seeds`](guides/geometry.md#content-seeds) · [`./content/seed-distance`](guides/geometry.md#content-seed-distance) · [`./content/union`](guides/geometry.md#content-union)

<details>
<summary>历史资料 · Partitions and region geometry (0.19.0)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Line `lib-geometry-0190`, from `next` at 72473b7. Backlog #130, #150, #142, #125, #123, #154, #149 (teyvat, hyborian,
snaiad, serina, dune, westeros), merged into general capabilities:

| Capability | Backlog | Where |
|---|---|---|
| Holes nested by containment at any depth (fix) | #130 | `dissolveTopologyLayer`, `dissolveRegions`, `unionRegions`, `unionRegionGroups`; `seedPartition` and `splitAtAntimeridian` hardened; `nestRings` (`/content/union`, new) |
| Seed cells under any distance (weights, warps, walls) as a pluggable strategy | #150 | `SeedPartitionOptions.cells`, `PartitionCells`; `distanceCells`, `weightedDistance`, `warpedDistance`, `barrierDistance` (`/content/seed-distance`, new entry) |
| Seed fields go into their regions | #142 | `PartitionSeed.kind`, `.props`, `.weight`; `PartitionBlock.props` |
| Polar caps round a chosen pole, or a choice per geometry | #125 | `PolarRings` = `'nearer' \| 'd3' \| 'north' \| 'south' \| false \| (geometry) => mode` on `woundForSphere`, `drawRegions`, `createRegionPainter`, `warmRegionPaths`, `featurePaths` |
| No cut needed before the sphere painters | #123 | measured: the uncut layer with `polar: 'd3'` (0.18.0) is the lazy form |
| Region maps drawn whole in a Worker | #154 | `serveRegionRaster` (`/raster/regions`, new entry), `RegionRasterParams` (`./raster`, types), `MapRasterService.pick` |
| Cylindrical charts as frames | #149 | `FrameLink` `{kind: 'cylindrical'}`: equirectangular, Mercator, equal-area, Miller, with a standard parallel |

Without the new options every function draws and returns what it did in 0.18.0, except where #130 was wrong.

## #130 Holes nested by containment (correctness)

`dissolveTopologyLayer` gave a hole to the smallest outline that held a point inside the hole. With land, a lake in it
and an island in the lake, that point can lie on the island, so the lake became a hole of the island; d3 then filled
the rest of the sphere round the island (the "whole ring" stroke teyvat saw). The owner is now the smallest outline
*larger than the hole* that holds the point: an island of the group inside the hole is always smaller than it. This
holds at any depth (land, lake, island, pond, islet, …), on the plane and in lon/lat.

The same rule was checked in the other functions that regroup rings:

| Function | Before | Now |
|---|---|---|
| `dissolveTopologyLayer` (→ `dissolveRegions`, `unionRegions`, `unionRegionGroups`) | wrong (point of the hole, smallest outline) | fixed |
| `seedPartition` (mask output) | probe on the hole's first edge, no size test: right in practice | size test added |
| `splitAtAntimeridian` | probe on a hole vertex, no size test: right in practice | size test added |
| `repairRegionLayer`, `/data` contours and shapefile | size test present | unchanged |
| `src/simulation/hydrology.ts` drainage basins (`find` of the first outline holding a hole vertex) | same disease possible for a pond on an island in a lake | **not changed: outside this line's files**; noted for the simulation line |

`nestRings(geometry | rings)` (`/content/union`) is the general form, for rings that come from elsewhere: depth by
containment, even depth an exterior, odd a hole of the ring round it, exteriors counter-clockwise and holes clockwise,
whatever the input winding or grouping. It replaces teyvat-atlas's `nestHoles` (which needed consistent winding).

Evidence (`tests/unit/geometry-0190.spec.mjs`): nested layers 3, 4, 5 and 7 rings deep, `dissolveRegions`,
`unionRegions` and `unionRegionGroups` give one polygon per member, each with only the ring inside it as its hole,
areas equal to the members' sum (1e-9); against `next`'s `topology.ts` five of these tests fail. On the sphere a
continent across the antimeridian with lake, island and pond is drawn by d3 as the land (< 1/10 of the sphere), cut or
not. `seedPartition` with land, lake, island and pond in one region keeps the pond on the island.

## #150 Seed cells under any distance (`cells`, `/content/seed-distance`)

```ts
import {seedPartition} from '@dajiaohuang/orbcraft/content/seeds'
import {barrierDistance, distanceCells, warpedDistance, weightedDistance} from '@dajiaohuang/orbcraft/content/seed-distance'
const distance = barrierDistance(walls, {penalty: 1000, base: weightedDistance({base: warpedDistance(noise)})})
seedPartition({surface: 'plane', masks, seeds, layer, cells: distanceCells(distance, {resolution: 256})})
```

- `PartitionDistance` is `(point, seed, index, base) => number`; `base` is the plain distance (Euclidean, or the
  great-circle angle in degrees on the sphere). A point goes to the seed of its mask at the least distance; where every
  seed is at Infinity the ground is a gap.
- `distanceCells` samples each mask's box on a grid, finds a border point on each grid edge whose ends differ by
  bisection on the two seeds' distances (to 1/16384 of a cell, at least 1/1000 of a cell from a node), and joins
  squares by marching squares (three or more seeds, or a saddle, meet at the square's middle). Its outline closes the
  subdivision. Everything after the cells (masks with lakes and islands, blocks, ring tracing) is the existing code.
- Ready hooks: `weightedDistance` (multiplicative, or `additive`), `warpedDistance` (plane or sphere; the warp runs once
  per point however many seeds are measured), `barrierDistance` (polylines in frame coordinates, indexed by box; a
  line touching a wall at its end is not stopped).
- **Extension point**: `PartitionCells` is `{borders(input) => Iterable<{points, left, right}>}`. A third party adds a
  strategy (an exact power diagram, cells from a raster, a flood fill with friction) without changing the library: it
  returns border paths with the seed on each side and a closing outline. `seedPartition` holds only the call; the grid
  code is in the new entry, so `seedPartition` importers do not carry it.

Evidence: the plain distance through the grid gives the exact Voronoi areas within 0.6 units² of 6000 (cells of 0.39);
weights (Apollonius circle), additive weights, walls (a seed next to a wall owns nothing past it; without the far seed
that ground is a gap; a finite penalty reaches past it), warps on the plane and the sphere (24 seeds, areas sum to 4π,
`checkRegionTopology` clean); every layer is a clean partition.

## #142 Seed fields into regions

`PartitionSeed` takes `kind`, `weight` and `props` (name, ref, attributes, placement, claims…); `PartitionBlock` takes
`props`. Seeds of a region merge in seed order, the first that gives a field winning (attributes key by key), then the
blocks' props; `kind` is the block's, then the seeds', then the mask's; `SeedPartitionOptions.region` still overrides
all.

## #125 Caps round a chosen pole

`polar: 'north' | 'south'` reads a lone ring round the pole axis as the cap round that pole whichever is nearer and
whichever way it runs (a polar sea reaching past the equator). Two such rings stay a band. `polar` may also be a
function `(geometry) => mode`, to choose per geometry (serina: one region's cap south, the rest `nearer`); the
painters key their caches per function. Plain rings are wound as before in every mode.

Evidence (`tests/unit/geometry-polar-0190.spec.mjs`): rings at ±60°, ±20° and 0°, both ways, two starts: `north` and
`south` give the analytic cap areas (1e-2 sr), `nearer` the smaller as before; bands; per-geometry functions; five
readings give five separate `featurePaths` paths and one function finds its path again.

## #123 The first sphere frame without a cut

Since 0.18.0 the painters read rings round a pole themselves (`polar: 'd3'` reads them as `splitAtAntimeridian(…,
{caps: 'd3'})` does), and an uncut layer has no seam to hide, so the cut is no longer needed for fills or strokes. That
is the lazy form #123 asked for: nothing is cut at all. dune-atlas can write

```ts
createRegionPainter(layerOnSphere(layer), {polar: 'd3'})   // instead of splitLayerAtAntimeridian(…, {caps: 'd3'}) + seams
```

A build-time cut remains possible (a cut layer is an ordinary layer: `encodeRegionTopology` it and pass `isSeamStep`).
No new code: the benchmark below measures the two ways on a dune-like chart.

## #154 Region maps drawn whole in a Worker (`/raster/regions`)

`serveRegionRaster(options)` is `serveMapRaster` with decode (`decodeRegionTopology`, with its detail levels), draw
and pick written: the page sends plain `RegionRasterParams` (`layers: [{data, layer, depth, fill, stroke, selected,
hovered, labels, pickable}]`, `background`, `labelKeepOut`) with each request; the Worker makes one painter per file
and layer on first use, draws the layers bottom first (labels of upper layers keep clear of lower ones), returns the
label boxes, and answers `pick` with the painter's own pick in the topmost pickable layer (no paths kept).
Extension points: `painter(name, layer, topology)` gives painter options (`polar`, `seams`, `detail`); `style(layer,
base, frame)` gives what needs functions (fills by attribute, border classes, a label layout); `decode` reads other
files; `projection` registers maps. `MapRasterService.pick` (new, optional) lets any Worker service answer `pick`
itself. Evidence: `tests/unit/geometry-raster-0190.spec.mjs` (two layers, plain and Worker styles, labels apart,
picks by the page's projection, `pickable: false`).

## #149 Cylindrical FrameLink

```ts
parent: {frame: 'known-world', position: [0, 0], link: {kind: 'cylindrical', projection: 'equirectangular', standardParallel: 35}}
```

`equirectangular`, `mercator`, `equal-area` (Lambert; Behrmann or Gall–Peters by their parallel) and `miller`, true to
scale on `standardParallel`, with `centralMeridian`, `origin` and `unitsPerDegree` (default 1: plane units are degrees,
no radius needed, as westeros's unknown radius requires). `frameConverter` chains it with the other links. Evidence:
westeros's `worldToChart`/`chartToWorld` reproduced to 1e-12; every projection there and back at three standard
parallels with origin, central meridian and units (1e-9); Mercator, Miller and plate carrée match d3's shapes; poles
of Mercator and values outside equal-area give null.

## Benchmarks (`tools/perf/geometry-0190.mjs`, medians, ms)

Run with `next` at 72473b7 as base; "before" is the site's own code or 0.18.0, "after" this line. The machine ran other
agents' builds meanwhile: rows were run twice and agree in direction; the second run is shown.

| What | Scale | Before | After | Ratio |
|---|---|---:|---:|---:|
| #130 `unionRegionGroups`: 0.18 + teyvat's `nestHoles` → fixed union, no post-pass | 1,500 provinces, 25 nations, 40 lake islands | 3.32 | 2.80 | 0.84 |
| #130 `nestRings` vs teyvat's `nestHoles` on the 25 unions (when rings come from elsewhere; general nesting costs a little more) | 41 polygons | 0.20 | 0.26 | 1.28 |
| #150 hyborian's weighted, warped, walled partition: its jittered grid + dissolve → `seedPartition` + `distanceCells` (vertices 5,022 → 4,580, borders smooth instead of stair steps) | 40 seeds, 200×120 grid, 3 walls | 84.96 | 60.70 | 0.71 |
| #150 cost of the grid: exact Voronoi → plain-distance hook | 40 seeds, 200×120 | 0.79 | 25.15 | 32 |
| #150 the same on the sphere, resolution 360 | 200 seeds | 29.05 | 296.84 | 10 |
| #149 westeros `chartToWorld` → `frameConverter` (cylindrical; the site's rounding through `toFixed` is the cost there) | 1,000,000 points | 129.23 | 38.09 | 0.29 |
| #125 `woundForSphere` polar caps: 0.18 `nearer` → `north` | 400 × 361 points | 2.31 | 2.03 | 0.88 |
| #125 0.18 `nearer` → 0.19 `nearer` (5 alternated rounds) | 400 × 361 points | 2.25 | 2.06 | 0.92 |
| #123 dune-like first sphere frame: cut (`caps: 'd3'`) + painter + draw → painter of the uncut layer (`polar: 'd3'`) + draw | 300 regions, 2,756 points | 2.32 | 2.10 | 0.91 |
| #154 region painter frame (orthographic, turned each frame) that `serveRegionRaster` takes off the page's thread | 40 regions, 4,580 points | — | 0.82 | — |

The grid rows say when not to use `distanceCells`: for plain Voronoi cells the exact default is 30× faster.

## Sizes

`tools/perf/entry-sizes.mjs`, base `next` 72473b7 built, minified bytes (gzip):

| Entry or probe | Before | After | Why |
|---|---:|---:|---|
| `./content/seed-distance` (new) | — | 4,498 (2,091) | grid cells and the three hooks |
| `./raster/regions` (new) | — | 72,904 (29,437) | the region painter and decoder, in the Worker only |
| `/content/union nestRings` (new probe) | — | 1,680 (868) | |
| `/content/union unionRegions` | 9,360 (3,814) | 9,400 (3,839) | the size test of #130 |
| `/content/seeds seedPartition` | 19,165 (8,096) | 19,917 (8,449) | #142 props merging and the `cells` call (the grid is not in it) |
| `/content/frames frameConverter` | 3,824 (1,455) | 5,482 (1,934) | the cylindrical link: links are data, so every converter can meet one |
| `/overlays woundForSphere` | 1,288 (698) | 1,352 (733) | `north`/`south`, functions |
| `/overlays featurePaths` | 2,653 (1,339) | 2,869 (1,418) | cache keys of functions |
| `/overlays drawRegions` | 35,336 (14,529) | 35,557 (14,597) | as above |
| `/overlays createRegionPainter` | 62,277 (25,406) | 62,341 (25,341) | |
| `/raster/worker serveMapRaster` | 5,820 (2,703) | 5,927 (2,741) | `MapRasterService.pick` |
| `/content/antimeridian splitAtAntimeridian` | 4,104 (1,879) | 4,137 (1,892) | the size test of #130 |
| `./content` | 156,714 (58,043) | 156,754 (58,064) | #130 |

`tests/unit/shaking-0190-geometry.spec.mjs`: `seedPartition` carries nothing of `/content/seed-distance`,
`unionRegions` nothing of `nestRings`, `serveMapRaster` nothing of the region painter.

## Checks

`bun run check` 0; `bun run build:lib` 0; `bun run test:unit` 1851 pass, 1 fail: `content-audit-0160` "lovecraft-atlas:
quotations and works", which reads D:\repo\lovecraft-atlas's pack and fails the same on `next` (the site's data changed;
not this line). Tests that timed out in a first run under load pass alone. Package entries
(`tests/browser/package.spec.mjs`) pass. The painters' winding and `featurePaths` keys changed, so: frame corpus, 20
seeds, maps, `FRAMELESS=1` and canvas: 0 wrong; `node tools/weakenings.mjs`: 83 weakenings, 83 caught, tests pass
without one.

## Not done

- `src/simulation/hydrology.ts` hole assignment (same disease as #130): outside this line's files.
- A seed partition whose distance hook costs less than the grid: the grid labels every node with every seed of its
  mask (no pruning is possible for an arbitrary distance); for plain Voronoi cells the exact default stays.
- Painters that cut per region lazily (#123): not needed once the uncut layer is drawn right; not built.

## What sites can drop

- teyvat-atlas: `nestHoles` in `scripts/build-map.ts` (the union is right now; `nestRings` if rings come from elsewhere).
- hyborian-atlas: the jittered-grid partition, `hash`/`crosses`/weighted nearest in `scripts/build-map.ts`
  (→ `seedPartition` with `distanceCells`; borders come out smooth, the dissolve is not needed); the page's draw can
  move to a Worker with `serveRegionRaster`.
- snaiad-atlas: the `region` callback that rebuilds name, kind and attributes from the seed's records (→ `props` on the
  seeds).
- serina-atlas: the restriction that a polar shape's pole be the nearer one (`polarPolygon` ignores its `_pole`; its tests
  check the authored shapes) → a `polar` function that returns each shape's pole.
- dune-atlas: `splitLayerAtAntimeridian` and `seams` in `src/map/sphere.ts` (→ `polar: 'd3'` on the uncut layer).
- westeros-atlas: `worldToChart`/`chartToWorld` in `src/world/frames.ts` (→ a cylindrical link and `frameConverter`).

</details>
