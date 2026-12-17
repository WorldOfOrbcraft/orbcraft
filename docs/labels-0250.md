# lib-labels-0250: one label set, markers, curved names, point clouds, catalogues, packed transfer, sliced palette

0.25.0 line "labels" (`.local/briefs/2026-12-15/0250/labels.md`). Branch `lib-labels-0250` from `next` @ 069460d
(0.24.0). Each item names the site that asked for it (`docs/library-needs.md` and `atlas-plan/<site>.md`) and the API
that answers it. Benchmarks: `bun tools/perf/labels-0250.ts` and `bun tools/perf/labels-0190.ts`, headless Chromium
159 with the CPU slowed four times, methods alternating, medians.

## One label set per frame (nirn, westeros, teyvat, arda, azeroth, serina, continent, open-worlds, sagan4)

0.24 gave the region painter `labelCandidates` and `labelLayout`, and the sites that took them (nirn, westeros, teyvat,
lovecraft, open-worlds, sagan4) each wrote the same gathering: a `handOver(painter, font, minSize)` that turns the
painter's requests into `withFallbacks(..., shrinkOrShift(h))` requests with candidates from
`regionLabelCandidates(painter.labelAnchors(id, regionLabelAnchors), ..., {offsets: nudgeOffsets(w, h)})` and returns
`[]`, then place requests, then `graticuleLabelRequests`, then one `layoutLabels`, then drawing by kind with
`labelVariant`'s scale. That is now `createMapLabels()` of `./labels`:

```ts
const labels = createMapLabels()
painter.draw(ctx, p, {...style, label: nameOf, ...labels.regions(painter, {font, minSize: 46})})
groups.draw(ctx, p, {...groupStyle, ...labels.regions(groups, {font: bold, minSize: 40})})
for (const place of places) labels.point(x, y, ctx.measureText(text).width + 2, 14, text, {marker: 3, id: place.id, positions: SIDES})
labels.graticule(lines, p, {measure, extent: [[0, 0], [width, height]], font: GRATICULE_FONT})
for (const label of labels.layout({width, height, order: detailed ? POINTS_FIRST : REGIONS_FIRST})) drawMapLabel(ctx, label, styleOf(label))
```

- `regions(painter, options)` returns `labelCandidates` and `labelLayout` for the painter's style; options are those
  of `regionLabelCandidates` (`minSize`, `around`, ...) plus `offsets` (default `nudgeOffsets`, or a list, a function,
  false), `fallbacks` (default `shrinkOrShift(height)`, or false), `kind` and a `priority` factor. Any number of
  painters hand over into one set.
- `point`, `line` (`lineLabelCandidates`), `graticule` and `add` (a request of one's own) fill the same list;
  every request carries `MapLabelData` (`kind`, `text`, `font`, `id`, `source`: the region, the graticule label's data
  or the page's feature).
- `layout(options)`: `layoutLabels` options, with the set's markers (see below), or `cache` (+ `interacting`) to go
  through `createLabelLayoutCache({key: mapLabelKey})`.
- `drawMapLabel(ctx, label, {fill, halo, align: 'left' | 'center'})` draws at the fallback's scale.
- Nothing is drawn by the set and the requests stay plain `LabelRequest`s, so `cost`, `compare` and other solvers apply.

Not added: a layout that runs inside the painter. The painter hands its names over during `draw`, before the page has
built its point requests, so one layout has to come after the draws; `labelLayout` returning `[]` is that hand-over.

## Text widths without a canvas (serina)

`estimateTextWidth(text, font, {wide, space, other})` of `./labels`: serina's rule (one em for CJK and full-width
characters, 0.58 em otherwise; spaces 0.28 em) with the size read from a CSS font or given in pixels, so SVG and
server-rendered maps and Bun tests size labels alike. A page with a canvas keeps `ctx.measureText`.

## Markers in the layout (lovecraft #3, open-worlds #2)

`LabelLayoutOptions.markers` (0.25.0): `labelMarkers(discs, {cost})` of `./labels`, discs `[x, y, r, ...]` in pixels.
A candidate whose box (or any of its `parts`) meets `n` discs costs `n × cost` more; the default cost `Infinity` keeps
labels off markers as `keepOut` keeps them off rectangles. The `cost` hook gets a sixth argument, `markers(l, t, r, b)`,
the count of markers a box covers (always 0 without markers): lovecraft's covered-marker count. `createMapLabels`'
`point(..., {marker: r})` and `marker()` collect the discs and `layout({markerCost})` uses them. In
`createLabelLayoutCache`, `sticky` and `incremental` drop a kept label that would now cover a hard marker.

### Reuse projected markers for box selection

The current `./labels` entry exports `createDiscIndex` for standalone queries. When laying out text too,
`labelMarkers` adds a placement cost to the same index. Both functions snapshot the input. Rebuild after a
projection, position or radius change. Use CSS pixels for both the projected data and the selection rectangle.

```ts
import {labelMarkers, layoutLabels} from '@dajiaohuang/orbcraft/labels'

const markers = labelMarkers([30, 20, 3, 90, 50, 4])
const labels = layoutLabels([{width: 12, height: 10, candidates: [30, 20, 0, 45, 20, 1]}], {markers})
const selected = markers.select(10, 10, 60, 40) // [0], the first input triple
```

Pass ordered bounds (left, top, right, bottom). `hits` stops at the first overlap. `count` counts all overlaps.
`select` returns original zero-based triple indices in ascending order. Invalid or incomplete triples are
skipped without renumbering. Tangency is excluded and zero-radius points must be strictly inside.
`countParts` and `hitsParts` accept a flat list of rectangles. A marker overlapping several parts counts once.

`src/labels/discIndex.ts` separates discs larger than the configured cell size (default 32 px) from smaller
markers so a single halo cannot enlarge all searches. Its grid dimensions are bounded even for long thin
point sets. Importing just the index excludes layout and caching code. Importing just the layout excludes the grid.

Run `rtk bun tools/perf/labelMarkers.ts` to measure index construction plus placement of 2,400 requests with
three candidates each over 4,500 markers on a 1,600 × 900 canvas. On Bun 1.4.4, five alternating runs against
`970084a` gave the following median times in milliseconds. Each run discarded 11 warmups and took the median
of 21 samples. Placed request and candidate checksums matched in all four cases. Rendering is excluded.

| Radius distribution | Placement rule | 970084a | With disc index |
| --- | --- | ---: | ---: |
| All 3 px | Forbid overlap | 1.46 | 0.87 |
| All 3 px | Cost 2 per marker | 1.77 | 0.99 |
| One 180 px, rest 3 px | Forbid overlap | 18.15 | 0.80 |
| One 180 px, rest 3 px | Cost 2 per marker | 18.67 | 0.96 |

Benchmark, 1500 place labels and 1500 markers on 1200 × 800 px: layout without markers 3.7 ms; with
`labelMarkers(discs, {cost: 1})` 11.7 ms; the same count through a `cost` hook that looks at every marker (the site's
way) 369.6 ms. Both place 467 labels (476 without markers).

## Labels during a drag (sagan4)

Confirmed: `createLabelLayoutCache` is the incremental layout sagan4 asked for, and sagan4 already uses it (its need 4
is marked met). `bun tools/perf/labels-0190.ts` again on this branch (1500 places, 60-frame pan, 5 rounds): label work
per frame 5.8 ms with `layoutLabels` every frame, 5.3 ms incremental, 4.2 ms incremental with the graticule skipped
while interacting, 4.3 ms sticky every 4. The layout itself is 1.1–1.4 ms of that; building the requests (projection,
`pointLabelCandidates`, graticule) is the larger part, so a page saves most by skipping categories
(`interaction.skip`, `cache.skips`). With `createMapLabels`, pass the cache: `labels.layout({..., cache, interacting})`.

## Curved names for rivers and ranges (continent, hyborian, lands-between, arda)

`curvedLabelCandidates` (0.18) takes a line of pixels. New: `curvedLineLabelCandidates(line, project, advances,
height, options)` takes the line in the frame's positions (positions, a `LineString` or a `MultiLineString`), puts it
on the canvas with `project` (a d3 projection's clipping hides the far side and cuts at the clip; a plain function as
it says), breaks it at points put nowhere and at jumps over `maxJump` px (default 256: a map's seam), and gathers the
candidates of every run. The result goes into a request as `curvedLabelCandidates`' does, and `drawGlyphs` draws it.
`labelLineRuns(positions, projector, maxJump)` is the shared run splitter; `graticuleRuns` now uses it (unchanged
output, `maxJump` Infinity).

## Point clouds by colour class (orions-arm)

`fillCloudClasses(ctx, cloud, radius, {by, style, radius?, order?, batch?})` of `./overlays/cloud`: the cloud's visible
dots by class, the fill style set once per class. `batch`: `dots` (default, a fill per dot), `path` (one compound path
per class, as orions-arm imagined), `square` (`fillRect`). 8555 dots in 8 classes: `paint` with a style per dot
33.4 ms; `dots` 30.1 ms; `path` 47.2 ms; `square` 17.9 ms. A compound path of arcs is slower than separate fills in
Chromium, so it is not the default; for continuous colours (B−V), bin them in `by`. The cloud gains read-only getters
`visible` (source indices in paint order) and `items`, which the cloud functions use.

## Clusters with members (scp #4, homo, evo)

- `groupMapPoints` groups carry `members` (every point of the group, by id); `pickMapPoint` returns the group as given
  (typed by it), so a tap on a bubble lists exactly what it gathers. `MapPointGroup<T>` is exported.
- `cloudClusters(cloud, cellSize, {minPoints, exclude})` of `./overlays/cloud`: the visible points of a point cloud
  in cells, each cluster with its centre, `count`, `indices` (source indices) and `members`; the rest come back as
  `points`.

## Point catalogues in levels, in binary (orions-arm #4)

`./overlays/cloud`: `pointCatalogLevels(count, rank, sizes)` (indices sorted by rank, cut into levels),
`encodePointCatalog(items, {coordinates, dimensions, precision, attributes, name, levels})` and
`decodePointCatalog(bytes, previous?)`. Each level is one block of the file, so the first levels decode from the start
of the bytes while the rest arrives (`complete`, `byteLength`, continue with `previous`). Coordinates are float32 or
float64, attributes float32, names UTF-8; arrays are views of the bytes when aligned. 8555 stars with a name, three
coordinates and two numbers: JSON 1,175,384 B, binary 282,376 B; `JSON.parse` 13.9 ms, `decodePointCatalog` 1.9 ms.

## Coordinate pairs across a Worker (stellaris `detailTransfer`)

`./render/worker`: `packCoordinates(value, {minPairs, shared})`, `unpackCoordinates`, `isPackedCoordinates` and
`coordinateTransfer()`, the `coordinates` option of both `WorkerRpc` and `serveWorkerRpc`: the Worker's results go
packed with their buffers transferred and come out unpacked; `call(request, {packCoordinates: true})` packs a request.
The algorithm is stellaris' `src/detailTransfer.ts` (runs of `[x, y]` pairs to one Float64Array, sharing kept).
600,000 pairs in 3000 rings: `structuredClone` of the nested arrays 681 ms on the page; clone and `unpackCoordinates`
87 ms. Packing in the Worker: 711 ms with the sharing check, 41 ms with `shared: false` (when no pair array is held
twice; the check is a set of every pair).

## Region painter frames in the Worker (hyborian #7)

`serveRegionRaster` already draws with `createRegionPainter` (detail levels from the file, or `painter: () => ({detail})`;
`selected`, `hovered`, `selectedStroke`). What hyborian's map draws on top was missing: an outline of several selected
regions (`painter.outline(ctx, p, ids, style)`). New: `RegionRasterLayer.outlines`, a list of `{ids, stroke,
strokeWidth, fill, fillOpacity}` outlined after the layer in the Worker. Not measured on hyborian's map here.

## Elevation palette with a shade, and in time slices (ochre, evo)

- `renderElevationPalette(grid, {..., shade})`: `shade` multiplies each pixel's colour, a grid of factors (a
  `hillshadeGrid` of the same grid) or a function of longitude and latitude (ochre's `0.35 + 0.9 × shade`). evo's
  "no shade" need.
- `renderElevationPaletteSliced(grid, request, palette, {budgetMs, signal, rows})`: the same pixels, rows in bands,
  giving way to the event loop between slices (ochre's `paintReliefSliced`). 960 × 480 px of a 720 × 360 grid:
  2270 ms whole with one task of 1995 ms; 2247 ms sliced with no task over 50 ms.
- `visitProjectedPixels` and `visitProjectedRows` are exported from `./terrain` (evo: a page's own pixel loop).

## Behaviour changes

- `LabelCost` gets a sixth argument (`markers`); hooks of five arguments are unaffected.
- `groupMapPoints` groups have `members`, and the aggregate of a cluster spreads its first item as before plus
  `members`. A page that serialised the groups gets the extra field; drop it with `({members, ...g}) => g`.
- `pickMapPoint` is generic in the group type (`pickMapPoint<T, G>`); a call with explicit `<T>` still compiles.
- `renderElevationPalette`'s request type is now `ElevationPaletteRequest` (the same fields plus `shade`).
- `graticuleRuns` builds its runs with `labelLineRuns` (same output).
- `WorkerRpc` and `serveWorkerRpc` behave as before without `coordinates`.

## Entry sizes

The new functions stay out of imports that do not use them (`tests/unit/shaking-0250-labels.spec.ts`): `layoutLabels`,
`createLabelLayoutCache`, `pointLabelCandidates`, `graticuleLabelRequests` and `curvedLabelCandidates` carry no
markers, label set, line labels or text estimate; `createPointCloud` no class fill, clusters or catalogue; `WorkerRpc`,
`serveWorkerRpc` and `LatestFrameScheduler` no packing; `renderElevationPalette` no sliced render. What does grow for
existing imports: `layoutLabels` (+ the `markers` branch), `WorkerRpc`/`serveWorkerRpc` (+ the `coordinates` hooks),
`createPointCloud` (+ two getters), `renderElevationPalette` (+ the shade branch), `groupMapPoints` (+ members).

Bytes, gzip level 9 of a minified Bun bundle of the source with dependencies external (`next` @ 069460d → this branch):

| import | next | branch | Δ |
|---|---:|---:|---:|
| `./labels` `layoutLabels` | 1552 | 1624 | +72 |
| `./labels` `createLabelLayoutCache` | 4793 | 4940 | +147 |
| `./labels` the 0.24 hand-over set (`regionLabelCandidates`, `nudgeOffsets`, `withFallbacks`, `shrinkOrShift`, `layoutLabels`, `graticuleLabelRequests`, `pointLabelCandidates`) | 7710 | 7794 | +84 |
| `./labels` `graticuleRuns` | 548 | 603 | +55 |
| `./labels` `curvedLabelCandidates` | 894 | 893 | −1 |
| `./labels` everything | 16637 | 18585 | +1948 |
| `./overlays/cloud` `createPointCloud` | 640 | 660 | +20 |
| `./overlays/cloud` everything | 640 | 2768 | +2128 |
| `./overlays` `groupMapPoints`, `pickMapPoint`, `drawPointBubbles` | 838 | 857 | +19 |
| `./render/worker` `WorkerRpc`, `serveWorkerRpc` | 1482 | 1636 | +154 |
| `./render/worker` everything | 3362 | 4253 | +891 |
| `./terrain` `renderElevationPalette` | 3399 | 3433 | +34 |
| `./raster/regions` `serveRegionRaster` | 45023 | 45102 | +79 |

No byte or time limit was added or changed by this line.

## Not done

- A region label layout inside the painter (see above): the hand-over is the composition point.
- A GPU or Worker backend for the point cloud: not asked this round.
- Measuring the Worker outlines on hyborian's own map and the sliced palette on ochre's: the sites' rounds.
