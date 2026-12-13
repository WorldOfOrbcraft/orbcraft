# 球面掩膜与多级几何

[当前指南 · 区域拓扑与离散网格](guides/geometry.md) · [手册](README.md)

先裁切掩膜，再为共享边生成细节级别，最后编码。保留最高精度源。

**验收方法**　解码各级数据，检查环方向、洞、共享边和对象 ID。

## 相关入口

[`./content/sphere-surface`](guides/geometry.md#content-sphere-surface) · [`./content/levels`](guides/geometry.md#content-levels) · [`./content`](guides/content.md#content)

<details>
<summary>历史资料 · Spherical geometry, masks, encodings and levels (0.17.0)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Line `lib-geometry-0170`, from `next` at ad5df2f (0.16.0). Backlog #103, #104, #106, #108, #110, #111, #112 and the
rest of #83, raised by the snaiad, teyvat, dune, hyborian, serina, westeros and continent atlases. The requests were
merged into five general capabilities instead of one opening per site:

| Capability | Backlog | Where |
|---|---|---|
| Rings read by their planar figure on the sphere, poles and bands included | #103, #108, #111 (`ringWinding`) | `windForSphere` (`/geodesy`), `ringWinding`/`rewindForD3` (`.`), `splitAtAntimeridian({caps})` |
| Composite shapes and remainders in seed partitions | #106, #112, #83 | `seedPartition` masks and blocks |
| Refinement on any surface | #111 (`refineRegionLayers`) | `RefineOptions.surface`, `sphereSurface` (`/content/sphere-surface`, new) |
| Encodings that rounding cannot break | #110 | `EncodeOptions.verify`, `roundingGuard` (`/content/repair`) |
| Files per level of detail | #104 | `/content/levels` (new) |

New entries:

| Entry | What | min B | gzip B |
|---|---|---:|---:|
| `./content/levels` | `encodeDetailSet`, `regionDetailEncoder`, `recordDetailEncoder`, `chooseDetailLevel`, `createDetailLoader`, `degreesPerPixel` (#104) | 24,270 | 9,800 |
| `./content/sphere-surface` | `sphereSurface` (#111) | 2,214 | 1,100 |

Without the new options every function does what it did in 0.16.0, with the same output to the bit (the existing
tests of seeds, antimeridian, repair, encoding, refinement and winding pass unchanged).

## #103 Measures whichever way rings run (`windForSphere`, `/geodesy`)

```ts
import {sphereArea, sphereCentroid, windForSphere} from '@dajiaohuang/orbcraft/geodesy'
sphereArea(windForSphere(region.geometry), radius)      // the region, never the rest of the globe
sphereCentroid(windForSphere(featureCollection))
```

`sphereArea` and `sphereCentroid` keep d3's reading (an anticlockwise exterior is everything but its inside); they are
not changed, so an import of them carries none of this. `windForSphere(object)` is the robust version made by
composition: it returns the object with every polygon wound for d3 by its figure on the longitude/latitude plane (first
ring the outline, the others holes), whichever way the rings run. A ring once round the pole axis bounds the cap round
the nearer pole (the smaller cap, measured on the sphere, as `splitAtAntimeridian` closes it); two such rings in one
polygon bound the band between them. Features, collections and multi-polygons are walked; objects that need no
change are returned as they are (the same object), and the input is never changed. A polygon meant to cover more than
its planar figure (more than a hemisphere round a point) keeps d3's orientation and must not go through it. It works
for every d3 consumer, not only the measures (`geoContains`, `geoPath`).

The same core (`src/geodesy/sphereWinding.ts`) now serves `ringWinding` and `rewindForD3` of the root entry (#111):
`ringWinding` no longer throws for a ring round a pole (running east it turns counter-clockwise round a northern cap
and clockwise round a southern one), and `rewindForD3` winds caps and bands right. It still throws for a ring with no
area or that winds twice.

Proof (`tests/unit/geometry-0170.spec.mjs`): 1,280 polygons (Arctic and Antarctic caps, equatorial bands, squares with
and without holes; every combination of ring directions, 16 phases, 4 starting longitudes): area equals d3's area of
the polygon wound by hand within 1e-12, centroid within 1e-9 rad (a band symmetric about the axis has none: NaN from
both), input unchanged. A spherical `seedPartition` of 150 seeds (19,051 points, exteriors counter-clockwise as every
library partition): the areas add up to 4π within 1e-9 in 1.5 ms; without `windForSphere` d3 reads every region as the
rest of the globe (over 100 × 4π).

Sites: snaiad can drop the `wind` helper in `scripts/build-map.ts` (lines 129–134) and measure with
`sphereArea(windForSphere(g), radius)`; serina's `ccw` (in `src/map/geometry.ts`) now works for its polar rings.

## #108, #111 Whole-sphere fills of caps and bands

Checked against 0.16.0: the painters (`createRegionPainter`, `drawRegions`, `featurePaths`) wind each ring by its
planar turn (`woundForSphere`). For a ring that winds round a pole that turn has no meaning: closed along the
antimeridian, the ring's planar figure depends on where it starts and how it wiggles. On 96 polar polygons written as
d3 reads them (caps north and south, equatorial bands), 57 were wound wrongly by the painters (dune's pale or inverted
fills). After `splitLayerAtAntimeridian` (0.16.0, #78), 0 are: the cut polygons are planar figures, and their projected
fills under the orthographic (turned), Equal Earth and Mollweide maps equal d3's own path of the source in all 288
cases (`geoPath(projection).area`). So 0.16.0 covers it, provided the layer is split first; that is now written here
and in the test.

The gap: `splitAtAntimeridian` closed a lone polar ring along the nearer pole whatever its direction, so a cap larger
than a hemisphere (a polar region reaching past the equator, as dune's chart can make) came out as its complement.
New option `caps: 'd3'` reads such a ring as d3 does (the cap on its right: north when it runs west):

```ts
const sphere = splitLayerAtAntimeridian(layerWoundForD3, {caps: 'd3'})
createRegionPainter(buildRegionTopology(sphere), {seams: isSeamStep})
```

Proof: 256 lone polar rings at ±20° and ±60°, both directions: the painter's winding of the split polygon has d3's area
of the source within 1e-4 (the cut latitude is interpolated linearly, as in 0.16.0); the default still takes the
nearer cap. Dune can drop its own d3 painter in `src/map/sphere.ts` (`featurePaths`, `sphereLayerPainter`) and use
the library painters on `splitLayerAtAntimeridian(layerOnSphere(…), {caps: 'd3'})` (its `layerOnSphere` stays: it
moves the chart onto the sphere). Dune's library-needs note that `seedPartition` is planar is out of date:
`surface: 'sphere'` exists since 0.16.0.

Not done here: making the painters split polar rings themselves (`src/overlays` is outside this line). With
`windPolygonForD3` they could wind polar rings right without a split; that is a small change for the overlays line.

## #106, #112, #83 Composite masks and remainders in `seedPartition`

```ts
seedPartition({
  surface: 'plane', seeds, layer,
  masks: [
    {id: 'land', kind: 'land', geometry: [
      {add: mainlands},            // polygons may overlap one another
      {add: islands},
      {subtract: lakes},
      {add: islandsInLakes},
    ]},
    {id: 'sea', kind: 'water', geometry: frameRectangle},   // on the sphere: no geometry = the whole sphere
  ],
  fixed: [{id: 'tarn', mask: 'land', kind: 'water', geometry: [{add: tarn}, {subtract: tarnIslet}]}],
})
```

- A mask's or a block's `geometry` is a `PartitionShape`: polygons as before, or steps applied in order to nothing,
  each adding or taking away polygons. No polygon clipping beforehand (the atlases used polygon-clipping for it).
- The polygons of one geometry or step may overlap: a point is in them when any of them holds it (outside its holes).
- On the sphere a mask with no `geometry` is the whole sphere; since masks listed first own what they overlap, it is
  what they leave (the sea round several mainlands, #112). On the plane give the domain (the frame's rectangle), which
  does the same.
- A block (`fixed`, #83) takes `kind`: a lake kept whole in the land mask is `water`.

How: each step's rings join the planar graph as before; crossing a ring now adds or removes one turn of a winding count
of that step for the face beyond (instead of setting a flag), so overlapping polygons count as one ground, and a face
is in a shape when, of the steps whose winding is positive there, the last adds. The count is path-independent (each
ring is closed), so every face still gets one consistent owner without point-in-polygon tests near borders.

Proof (`tests/unit/geometry-0170.spec.mjs`): two overlapping mainlands, an island, a lake with an island in it, a kept
lake with an islet and the sea as the rest, 52 seeds: the audit finds nothing, the regions tile the domain to 1e-9, the
kept lake's area is its ring minus its islet to 1e-9, its kind is `water`, 4,000 random points lie in the kept lake or
in the region of the nearest seed of their mask (more than 3,900 away from borders checked); 7 ms. The same land and
sea written as clean polygons beforehand (the 0.16.0 way) give every region the same area within 1e-12. On the sphere:
7 continents with a lake and an islet, 400 seeds, the sea as a mask without geometry: audit clean, areas add up to 4π
within 1e-9 (`windForSphere`), 3,000 points in the region of their nearest seed along great circles (more than 2,500
away from borders), 90 ms. Mistakes are named (a plane mask without geometry, a step that neither adds nor subtracts).

Sites: westeros can replace the d3-delaunay + polygon-clipping partition in `scripts/build-map.ts` by one call (land
steps, islands and lakes as blocks, the sea as the domain); teyvat and continent can build their land masks as steps
and drop polygon-clipping from their mask code; toril likewise (0.16.0 left it polygon-clipping for its masks).

Limit (unchanged from 0.16.0): on the sphere each mask's cells are computed over the whole sphere, so a mask whose seeds
all sit on one side of the globe can make a cell reach 89° from its seed (refused with a `RangeError`). A test with
three continents and 260 seeds met it; seeds spread round the globe (or seeds placed outside the mask's ground, which
make empty regions) avoid it.

## #111 Refinement on the sphere (`surface`, `/content/sphere-surface`)

```ts
import {sphereSurface} from '@dajiaohuang/orbcraft/content/sphere-surface'
const refined = refineRegionLayers(layers, {maxSegment: 0.5, seed, surface: sphereSurface, lock: e => isSeamEdge(e.a, e.b)})
createEdgeRefiner(refined[0].recipe, {surface: sphereSurface})     // the recipe records surface: 'sphere'
refineLine(river, {maxSegment: 0.5, seed, surface: sphereSurface, edges: refined[0].edges})
```

The plane of longitude and latitude squeezes detail east–west near the poles (a degree of longitude at 70° is a third
of one at the equator). `sphereSurface` subdivides each edge along its great circle and displaces it at right angles on
the sphere, in the gnomonic plane about the edge's middle (great circles are straight lines there, a unit is a degree of
arc at the middle); `maxSegment`, `maxDeviation` and `EdgeInfo.length` are degrees of arc. Both sides of a shared edge
are asked with the same canonical ends and get the same points. It uses trigonometry, so its points are reproducible
on one engine and may differ in the last bits between engines (the plane uses exactly rounded operations only).

Extension point: `RefineSurface` is `{name, length(a, b), displace(a, b, maxSegment, roughness, hash, limit, cap)}`.
A third party adds a surface (an ellipsoid, a triaxial body, a frame's own plane) by writing those three, without
changing the library; the recipe records `name` and `createEdgeRefiner` refuses a recipe whose surface it was not given.
The default (no surface) is the plane, as before, and keeps its bytes but for the hook (+66 B gzip).

Proof: a spherical partition of 160 seeds, `maxSegment` 0.5, seams locked: audit clean, areas add up to 4π within 1e-9,
the recipe replays the same vertices, steps no longer than 0.500° of arc; the largest ground offset of an edge's detail
over its arc, mean above 65° over mean below 30°: 0.50 in the plane, 1.03 on the sphere. 16 ms plane, 12–20 ms sphere.
`refineLine` with the layer's edges gives the ring the layer has; a free line from (10, 80) to (100, 80) follows its
great circle (past 84° N), not the parallel. Serina can refine its polar regions this way.

## #110 Encodings that rounding cannot break (`verify`, `roundingGuard`)

```ts
import {roundingGuard, roundingGuardWith} from '@dajiaohuang/orbcraft/content/repair'
encodeRegionTopology(topology, {digits: 4, detail, verify: roundingGuard})
encodeRegionLayers(layers, {digits: 3, verify: roundingGuardWith({check: l => checkRegionTopology(l, {tolerance: 1e-6}).filter(p => p.kind === 'overlap')})})
```

`EncodeOptions.verify` is a hook: called with the bytes when `digits` is given (exact encodings are not checked), it
returns the bytes to keep or throws, and gets the source topology, the digits, the detail levels and an `encode` that
writes another topology with the same options. The library's guard, `roundingGuard` in `/content/repair`, decodes the
bytes and checks every layer at every level of detail with `checkRegionTopology`; when that finds anything, every
source layer goes through `repairRegionLayer(layer, {digits})` (0.16.0, #94: it rounds the layer itself and mends what
rounding broke), the topology is rebuilt from the repaired layers and ranked again at the same tolerances, encoded, and
checked once more. What is still found throws a `RangeError` with `problems`. When nothing is found the bytes are
exactly those of the plain encoding. `roundingGuardWith({check, repair: false, overlap, checkTolerance, …})` makes
other guards; any function of the hook's type is one (a stricter check, a repair that moves fewer vertices). The hook
keeps the encoder free of the check and the repair: `encodeRegionLayers` grows by 72 B gzip, and only an import of
`roundingGuard` brings the repair code.

Proof: 300 seeded regions refined with roughness 0.4 (outline locked on the grid), rounded to 1, 2 and 3 digits: the
plain encoding decodes with 592, 215 and 8 topology problems; with `roundingGuard` 0, the total area changes by 1e-14,
1e-4 and 5e-6 (loops the repair removed, each a few grid cells), bytes 32,871 / 85,918 / 86,154 against 35,474 /
85,343 / 86,015, in 39 / 137 / 127 ms against 8–10 ms for the plain encoding. With detail levels (two tolerances,
2 digits): the plain encoding has problems at some level, the guarded one at none, with the same tolerances. Without
problems (9 digits) the guarded bytes equal the plain ones; without `digits` the hook is not called.

Hyborian can replace its own decode-and-check loop in `scripts/build-map.ts` (lines 124–128) by `verify:
roundingGuardWith({check: …its overlap filter…})` on the `encodeRegionTopology(all, {digits: 4, detail})` call, and
gains the repair.

## #104 Coarse and full files (`/content/levels`)

```ts
import {encodeDetailSet, regionDetailEncoder, recordDetailEncoder, createDetailLoader, degreesPerPixel} from '@dajiaohuang/orbcraft/content/levels'
// build time
const {set, files} = encodeDetailSet(layers, regionDetailEncoder({verify: roundingGuard}),
  [{tolerance: 0.2, digits: 3}, {tolerance: 0.02, digits: 4}, {tolerance: 0}], {name: 'regions'})
// set = {format: 'orbcraft.detail-set/v1', encoding: 'orbcraft.regions/v2', levels: [{tolerance, digits, file, bytes}, …]}
// page
const loader = createDetailLoader(set, level => fetch(base + level.file).then(r => r.arrayBuffer()).then(b => decodeRegionLayers(new Uint8Array(b))), {onLoad: redraw})
const shown = loader.at(degreesPerPixel(projection.scale()))   // {level, data} or null; loads what the zoom needs
```

- `encodeDetailSet(input, encoder, levels)` writes one file per level and a manifest, levels from the coarsest.
- `regionDetailEncoder` builds and ranks the topology once for all levels (`rankRegionTopology`): every level is a valid
  partition with the neighbours of the source, a boundary shared by regions or layers is thinned once, the full level
  is byte for byte what `encodeRegionLayers` writes, and `verify` is passed to every level (so a rounded coarse level
  is guarded too). Files are `orbcraft.regions/v2` (v1 with `version: 1`).
- `recordDetailEncoder` writes `orbcraft.records/v1`: each line and ring is thinned by Douglas–Peucker on its own (a ring
  keeps at least three corners, points are kept, a geometry held by several records stays one object), so neighbours
  may part by up to the tolerance: for partitions use the region encoder.
- `chooseDetailLevel(set, pixelSize, pixels = 1)`: the coarsest level whose tolerance is at most that many pixels.
  `degreesPerPixel(scale)` is the pixel size at the centre of a d3 projection of a sphere frame.
- `createDetailLoader(set, load, {onLoad, onError, pixels})`: `at(pixelSize)` returns the chosen level when loaded,
  else the nearest loaded one (the finer at equal distance), else null, and starts loading the chosen level and, while
  nothing is loaded, the coarsest; `load(k)` loads once.

Extension point: `DetailEncoder<T>` is `{format, encode(input, levels): Uint8Array[]}`. A third party adds a format
(its own tiles, another binary form) with an encoder; the manifest, the level choice and the loader work for every
encoding, and the loader decodes through the caller's `load`, so it imports no decoder (the loader alone is 542 B gzip).

Proof: 120 seeded regions refined to 0.01 (723,394 B in full): levels 0.2 / 0.02 / 0 are 11,378 / 14,456 / 723,394 B,
written in 22–36 ms; every level decodes to a clean partition of the same box (areas to 1e-9) with the same regions;
the full file equals `encodeRegionLayers`. Records: a shared line of 400 points thinned at 0.05 keeps under 80 points,
every source point within 0.05 of it, still one object for both records; a tiny ring keeps four positions; points and
null geometries pass; the full level decodes to the input. Loader: level choice at four pixel sizes, the coarse level
shown while the full one loads, no level loaded twice, an unknown level refused.

Snaiad can write its map as a coarse and a full file this way (`regionDetailEncoder`, both readers it already uses).

## Sizes

`bun tools/perf/entry-sizes.mjs` against `next` at ad5df2f (gzip, B): of the 184 rows both have, 171 are the same;
five differ by one byte gzip with the same minified length (`/geodesy/triaxial` and `encodeRecords` probes: only what
the shared chunk names compress to differs). What grows, and why:

- `.` +354 (`export *`), `ringWinding` alone +186: rings round a pole and bands (#111). Other root imports
  (`createProjection`, `normalizeCamera`, …) are unchanged.
- `./geodesy` +600 (`export *`): `windForSphere`. `sphereArea` and `sphereCentroid` are unchanged (272 B gzip both).
- `./content` +244 (`export *`): `/content encodeRegionLayers, decodeRegionLayers` +72 (the `verify` hook),
  `refineRegionLayer` +66 (the `surface` hook), and `createEdgeRefiner`'s surface check.
- `./content/seeds` +326: composite shapes, winding counts, block kinds (the feature itself; only `seedPartition` has it).
- `./content/antimeridian` +30, `splitLayerAtAntimeridian` +32: `caps`.
- `./content/repair` +4,809 (`export *`): `roundingGuard` (decoding, checking every level, ranking again);
  `repairRegionLayer` alone is unchanged (10,533 B gzip).
- New: `./content/levels` 9,800 (the loader alone 542; with the record encoder 2,651; with the region encoder 7,812),
  `./content/sphere-surface` 1,100.

`tests/unit/shaking-0170-geometry.spec.mjs` proves the separation: `encodeRegionLayers`, `refineRegionLayer`,
`createEdgeRefiner`, the records functions, `repairRegionLayer`, `seedPartition` and `splitLayerAtAntimeridian` carry
none of the new modules; `sphereArea`/`sphereCentroid` carry no `windForSphere`; `/content` exports none of the new
names; the loader carries no encoder.

## Files

New: `src/content/levels.ts`, `src/content/sphereSurface.ts`, `src/geodesy/sphereWinding.ts`,
`tests/unit/geometry-0170.spec.mjs`, `tests/unit/shaking-0170-geometry.spec.mjs` and this file. Changed:
`src/content/seeds.ts`, `src/content/antimeridian.ts`, `src/content/refine.ts`, `src/content/encode.ts`,
`src/content/repair.ts`, `src/geodesy/sphere.ts`, `src/geometry/winding.ts` (now a wrapper of the geodesy core, for
`ringWinding` of #111), `package.json` (two exports), `tests/browser/package.spec.mjs` (the two entries in its list).

</details>
