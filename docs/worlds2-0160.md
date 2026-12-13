# 在多个世界间共享组件

[当前指南 · 编辑、世界包与模拟](guides/world.md) · [手册](README.md)

让通用组件接收目录、显示名称和位置描述。特殊分类与解释由宿主提供。

**验收方法**　用一个缺少年代或比例尺的世界检查降级显示。

## 相关入口

[`./worlds`](guides/world.md#worlds) · [`./content`](guides/content.md#content) · [`./content/frames`](guides/content.md#content-frames)

<details>
<summary>历史资料 · Library needs of the new setting sites, second batch (0.16.0)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Line `lib-worlds2-0160`, from `next` at 497727f (0.15.9 with lib-worlds-0160). Backlog #76 (the other order), #78–#83,
raised by the SCP atlas and the Continent atlas. Three new entries, options on four existing functions:

| Entry | What | min B | gzip B |
|---|---|---:|---:|
| `./content/antimeridian` | `splitAtAntimeridian`, `splitLayerAtAntimeridian`, `isSeamStep`, `isSeamEdge` (#78) | 4,368 | 1,987 |
| `./content/nearest` | `nearestRegion` (#80) | 8,027 | 3,446 |
| `./content/transform` | `transformRegionLayer`, `densifyGeometry`, `densifyEdge` (#82) | 1,185 | 569 |

New options: `seedPartition({fixed})` (#83), `outlineContentPack(pack, {datings: true})` (#81),
`createRegionPainter(source, {seams})` and `drawRegions(ctx, projection, layer, {seams})` (#78),
`RegionPaintStyle.labelBoxes` (#76). Without them every function does what it did. Sizes and what grows are in
[Sizes](#sizes) and in `docs/entry-sizes.md`.

## #78 Polygons of the sphere in the region pipeline (`/content/antimeridian`)

The region pipeline (`checkRegionTopology`, `buildRegionTopology`, the encoders, `refineRegionLayer`, `regionAt`, the
painters) works in the plane of longitude and latitude, so a region must not cross the antimeridian. Data written for
the sphere does: world-atlas joins Russia and Fiji across ±180°, and writes Antarctica as a ring at -89.999° with the
coastline as its hole.

```ts
import {splitLayerAtAntimeridian, isSeamEdge, isSeamStep} from '@dajiaohuang/orbcraft/content/antimeridian'
const countries = splitLayerAtAntimeridian(layerFromWorldAtlas)       // regions that need no cut are the same objects
checkRegionTopology(countries)                                          // [] for world-atlas 50m, no snapRegionLayer
refineRegionLayer(countries, {maxSegment: 0.5, lock: edge => isSeamEdge(edge.a, edge.b)})
createRegionPainter(topology, {seams: isSeamStep})                     // the antimeridian and the poles are not stroked
drawRegions(ctx, projection, countries, {seams: isSeamStep})
```

- A polygon with an edge whose longitudes differ by more than 180° is unwrapped to continuous longitudes and cut at
  ±180° into parts on either side. The latitude where an edge crosses is interpolated linearly from the edge's source
  longitudes, in an order that does not depend on the edge's direction, so two regions sharing the edge get the same
  vertex; it is computed from the source numbers, not from shifted ones, so it is the same bits on both sides.
- A ring that winds once round the pole axis is closed along a pole: alone in its polygon along the nearer one (the
  smaller cap, measured on the sphere); with a second such ring, the polygon is the band between the two. That makes
  world-atlas's Antarctica the land south of the coast and north of -89.999°, exactly what d3 reads (a strip of
  0.001° at the pole stays out, as in the source). More than two such rings, or a ring winding twice, is refused.
- Every source vertex is kept as it was; added vertices lie on ±180° or ±90°. A vertex written as -180 on the
  eastern side (world-atlas's Antarctica starts at -180 and goes on at 178.6) is written with the sign of its side.
  Holes are put in the turn of their exterior before the cut. No dependency (the site used polygon-clipping).
- The parts meet along the antimeridian and the poles: edges that are no boundary on the sphere. `isSeamStep(ax, ay,
  bx, by)` and `isSeamEdge(a, b)` tell them. `seams` takes such a function: the painter then leaves those steps out of
  its borders and of the hovered, selected and `outline` strokes (a step is a seam where both ends lie on the same ±180
  or ±90); `drawRegions` strokes each region's rings broken there, in place of the path's outline (it hands the
  shared drawing code a context whose `stroke` draws the outline kept for that path; `drawPlaneRegions`, for plane
  frames, has no seams and is unchanged). Fills are as before. `lock` with `isSeamEdge` keeps the seams straight in refinement, so the two sides still meet.

Proof (`tests/unit/worlds2-antimeridian-0160.spec.mjs`): a layer written for the sphere as d3 reads it: two regions
sharing a jagged border that crosses 180° (one with a lake across it, one with a vertex on 180 written as -180), a
neighbour that does not cross, Antarctica as world-atlas writes it, an Arctic cap, an equatorial band round the whole
globe with a hole across 180°, and a plain square. After the split: the audit finds nothing (the source fails it),
every coordinate lies in the lon/lat rectangle, every source vertex is in the output, the regions that need no cut
are the same objects; planar areas equal the source's unwrapped areas within 1e-9, d3's spherical areas within 1e-7
(an edge cut at a linearly interpolated latitude leaves d3's great circle by a little); 4,000 random points (over
3,500 away from borders) lie in the region d3's `geoContains` finds on the sphere; topology, encoding (7 digits,
version 2), decoding and refinement with the seams locked are clean and keep every seam edge. Painter and
`drawRegions` on a turned globe, a turned plate carrée and a plate carrée with `straightEdges`: strokes along the
antimeridian or a pole are drawn without `seams` and none with it, for borders, hovered and selected regions and
`outline`.

The SCP atlas's own base map (world-atlas 2.0.2, Natural Earth 50m, 241 countries, read from its node_modules): 3
countries cut (Russia into 101 polygons, Fiji 21, Antarctica 108), 8 ms; audit at 1e-9 finds nothing without
`snapRegionLayer`; d3's area of each cut country equals the source's within 7e-13; the site's encoding (4 digits,
version 2, five levels of detail) decodes to a layer with no problem at 1e-6 (the site reports problems after its
polygon-clipping cut and snap); refinement with the seams locked is clean. The site can replace
`scripts/geo/antimeridian.ts` and the `snapRegionLayer` call with `splitLayerAtAntimeridian`, drop polygon-clipping,
and pass `seams: isSeamStep` to its painters.

## #80 `nearestRegion` (`/content/nearest`)

```ts
import {nearestRegion} from '@dajiaohuang/orbcraft/content/nearest'
nearestRegion(countries, [-71.7, -33.03], {surface: 'sphere', maxDistance: 30000, radiusM: 6371008.8})
// {region: Chile, distance: 3149}   (metres; 0 inside a region; null when nothing is within maxDistance)
nearestRegion(plan, [x, y], {surface: 'plane', maxDistance: 2})     // frame units, straight edges
```

It asks the layer's spatial index (`regionIndexOf`) first for the region that contains the point (as `regionAt`),
then for the regions whose bounding boxes meet the search box: on the sphere the latitudes within reach and the
longitudes within asin(sin r / cos φ), split in two across the antimeridian and every longitude within reach of a
pole. Each is measured to its edges, as great-circle arcs on the sphere (as d3 draws them) and segments on the plane.
`depth` keeps to one level of the hierarchy; ties go to the deeper, then later region, as `regionAt` picks.

Proof (`tests/unit/worlds2-nearest-0160.spec.mjs`): closed forms (off a meridian edge: R asin(cos φ sin Δλ); across
the antimeridian; 1° from a polar cap at three longitudes) within a micrometre; 300 random points round three
islands of a seed partition, on the sphere and the plane: the distance equals a brute-force minimum (each edge
sampled at 400 points, then a golden-section search) within 1 mm and 1e-9 units, the region named lies at that
distance, and points beyond `maxDistance` get null. On the SCP base map: Valparaíso 3.1 km off Chile, Suva 6.8 km off
Fiji, Anadyr 8.5 km off Russia's eastern part (across the antimeridian), McMurdo 1.4 km off Antarctica; the middle of
the Pacific null. The SCP atlas can replace the 16-direction ring search in `scripts/build-data.ts` with one call.

## #81 Datings in the outline

`outlineContentPack(pack, {datings: true})` keeps the `datings` of events and entities with their `claims` emptied
(the outline names no evidence; the full item does), in the item's field order, the times shared with the pack. The
default (false) leaves them out as before: the outline of any pack is byte for byte what it was, and so is the outline
with the option of a pack without datings. `fillContentOutline` brings the full items back, claims and all.
Proof: `tests/unit/worlds2-outline-0160.spec.mjs`. The Continent atlas can pass `{relations: false, datings: true}` in
`scripts/build-content.ts` and read the disputed years on the chronicle page from the outline.

## #82 Moving a partition into another frame (`/content/transform`)

```ts
import {transformRegionLayer} from '@dajiaohuang/orbcraft/content/transform'
import {frameToParent} from '@dajiaohuang/orbcraft/content/frames'
const onGlobe = transformRegionLayer(planeLayer, p => frameToParent(plane, globe, p), {maxSegment: 0.1, layer: {frame: 'globe'}})
```

Every edge is cut into steps no longer than `maxSegment` (source units), the points computed from the edge's lesser
end (by x, then y) so that both sides of a shared edge get the same numbers (`densifyEdge(b, a)` is
`densifyEdge(a, b)` reversed, bit for bit), then every point goes through the transform; the same transform of the
same numbers gives the same vertices on both sides. A point the transform has no place for is refused. A result that
crosses the antimeridian goes through `splitLayerAtAntimeridian` next.

Proof (`tests/unit/worlds2-transform-0160.spec.mjs`): 2,000 random edges densified both ways alike; a Continent-like
map (a neat-line box of 36 × 28 units, a coast, 24 seeds) moved onto a sphere through a `local-plane` frame link
(azimuthal equidistant, 100 km a unit): the audit finds nothing, shared edges are single arcs of the topology, the
drawn edges (great-circle arcs between moved vertices) lie within 2.3 m of where the plane's straight lines go (7.2 km
for the bare move's long neat-line edges), and the regions' spherical areas add up to the dissolved whole within 1e-9;
an affine move into another plane scales every area by the determinant within 1e-9. The Continent atlas's own map
(`data/geography.ts`, refined in the plane as `scripts/build-map.ts` refines it, then moved with its `planeToGlobe`
at 0.1 units): audit clean, 16 ms. The site can replace `densify()` and `toGlobe()` with one call.

## #83 Fixed blocks in `seedPartition`

```ts
seedPartition({surface: 'plane', masks, seeds,
  fixed: islands.map(i => ({id: i.id, geometry: i.polygon, mask: 'land'})),     // region defaults to the block's id
  layer})
```

A block owns what of its geometry lies in its mask, before any seed's cell (blocks overlapping: the first wins; a
block also takes its part of a place where an earlier mask overlaps its own). The cells around it give way, so a
region's cells may come out in several parts. A block may name a region that also has seeds (in the same mask), and a
mask may have blocks and no seeds (what the blocks leave is a gap). How: the block rings are one more kind of ring in
the planar graph the partition is traced from; walking in from outside, crossing a block ring says whether the far
side is in the block, and a face's owner is its block when it has one in its mask. Without `fixed`, the layer is
byte for byte what it was.

Proof (`tests/unit/worlds2-seeds-fixed-0160.spec.mjs`): the coast of the 0.16.0 seeds test with three blocks (one of
the mask's own islands, an inland hexagon, a rectangle over the coast that joins a seed region): the audit finds
nothing; the regions add up to the box and the land regions to the land mask within 1e-9; the island block is the
island (its vertices, plus where sea borders meet its coast) and the hexagon its own area within 1e-9; 6,000 points
lie in their block or in the region of the nearest seed of their mask; the rectangle keeps only its land; topology,
encoding and refinement are clean; a mask of blocks alone; mistakes named. On the sphere, a block amid 120 seeds:
audit clean, areas add up to 4π within 1e-9, the block keeps its area. The Continent atlas's own geography (42
regions, 7 islands as blocks, masks made with polygon-clipping as its build makes them): 0 problems, every region's
area within 8.5e-14 of the site's d3-delaunay + polygon-clipping result, 14 ms, no `snapRegionLayer` needed. The site
can replace `cells()` and the island pieces with one `seedPartition` call and drop d3-delaunay.

## #76 The other order: region labels first

```ts
const boxes: MapKeepOut[] = []
painter.draw(ctx, projection, {label: r => names[r.id], labelBoxes: boxes})
const placed = placeMapLabels(pointLabels, width, height, {keepOut: [...controls, ...boxes]})
```

`labelBoxes` is an array the painter appends the box of each label it places to (left, top, right, bottom in the
units of `labelKeepOut`, the box it tests for overlaps). Nothing else changes: the same labels, the same result.
Proof (`tests/unit/worlds2-labels-0160.spec.mjs`): 40 maps of 30 regions and 60 points: the painter places the same
labels with and without the array, one box for each, centred on its text; no point label placed with the boxes as
keep-out meets a region label (over 1,000 point labels and 400 region labels), while more than 100 do without.
Either order now works: point labels first (`mapLabelBoxes` into `labelKeepOut`, docs/worlds-0160.md) or regions
first.

## #79 `matchZoom` and lazy maps

No gap: since 0.15.6 either side of `matchZoom` may be a definition, which needs no registration. A site that changes
to a map whose module has not been registered passes its definition (the contract in docs/frames-0154.md, "throws for
a projection that is not registered", holds for ids only):

```ts
const module = await import('@dajiaohuang/orbcraft/projections/robinson')
camera = {...camera, zoom: matchZoom(current, module.definition, camera)}   // registered or not
module.register()                                                          // before createProjection('robinson')
```

Only an id that is neither registered nor one of the nine maps known without their definitions (the core five and
the azimuthal equal-area, azimuthal equidistant, stereographic and gnomonic maps) throws. The SCP atlas awaits
`register()` before `matchZoom(projection, next, ...)`, which works for `next`; a throw there means `projection`, the
map it comes from, was not registered (a lazy map read from the URL before its module came): pass the definitions it
holds instead of ids. Proof (`tests/unit/worlds2-matchzoom-0160.spec.mjs`): four lazy maps, before and after
`register()`, both ways round: the definition gives the zoom the registered id gives, and there and back is the zoom
it started from.

## Sizes

`bun tools/perf/entry-sizes.mjs` (and `--d3`) against `next` at 497727f: 144 of 157 rows are the same to the byte;
every `.js` file of `dist/` but four (`content/outline.js`, `content-seeds.js`, `overlays/regions.js`, and
`overlays/regionDraw.js`, whose only change is one more name in its export list) is byte-identical, and the three new
entries are new files that `/content` does not re-export (`tests/unit/shaking-0160-worlds2.spec.mjs`).
`drawPlaneRegions` is 9,002 B minified as before (the 0.15.8 test holds it to 0.15.7's 9,047). What grows, and why
(gzip):

- `./content` +32: the `datings` option of `outlineContentPack`; named imports that do not take it are unchanged.
- `./content/seeds` +199 (new in 0.16.0, not released): fixed blocks.
- `/overlays createRegionPainter` +237: `seams` (a step that is a seam starts a new line in the border meshes, and the
  hovered, selected and outlined regions are stroked as lines without their seams) and `labelBoxes` (about 20 B).
  The seam test itself is the caller's function (`isSeamStep`, in `/content/antimeridian`).
- `/overlays drawRegions` +270: the outlines without seams and the context that draws them in place of the paths'
  outlines. A first version passed them to the code `drawRegions` shares with `drawPlaneRegions`, which then grew by
  56 B minified past 0.15.7's bound; now that code is as it was, and `drawRegions` alone carries the option.
- `./overlays` +520: the above. `warmRegionPaths` moves by 6 B minified (−5 / +12 gzip) as its chunk is minified anew.

## Files

New: `src/content/antimeridian.ts`, `src/content/nearest.ts`, `src/content/transform.ts`, seven tests
(`worlds2-*-0160.spec.mjs`, `shaking-0160-worlds2.spec.mjs`) and this file. Changed: `src/content/seeds.ts` (blocks),
`src/content/outline.ts` (`datings`), `src/overlays/regions.ts` and `src/overlays/regionDraw.ts` (`seams`,
`labelBoxes`), `package.json` (three exports), `tests/browser/package.spec.mjs` (the new entries in its list),
`docs/entry-sizes.md`.

</details>
