# 拖动中的标注

[当前指南 · 视口、矢量绘制与标注](guides/interaction.md) · [手册](README.md)

移动时尽量复用上帧候选，结束后重新测量与排布。

**验收方法**　比较拖动期间的跳动次数和静止后的冲突数，分别判断流畅性与可读性。

## 相关入口

[`./labels`](guides/interaction.md#labels) · [`./guides`](guides/map.md#guides) · [`./overlays`](guides/interaction.md#overlays)

<details>
<summary>历史资料 · Labels in gestures and placement quality (`./labels`), 0.19.0 lib-labels</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Line `lib-labels-0190`, from `next` at 72473b7. Everything is in `./labels`, in modules of their own
(`cache.ts`, `fallback.ts`, `visible.ts`); `layoutLabels` is unchanged byte for byte (see [Sizes](#sizes)).

Backlog: #122 and #148 (label cost per drag frame), #118 (shrink or move before giving up), #140 (meridian labels
where meridians converge), #145 (graticule edges by kind), #151 (graticule labels off a globe's limb), #152 (region
names from the visible part), #116 (`LabelProjection` and d3's `GeoProjection`), #136 (`regionLabelAnchors` and
`Region`). Site notes: dune-atlas 1 and 4, snaiad-atlas 1–3, nirn-atlas 6 and 10, hyborian-atlas 2–4,
glorantha-atlas 2 and 5, rune-world-atlas 3–4.

What `next` already had: one layout for every kind (0.17.0, docs/labels-0170.md), the painters' `labelLayout` hook
and curved labels (0.18.0, docs/render-0180.md), first-screen budgets (lib-ui-0180). None of the items above was
covered: the layout had no memory between frames, no fallback other than a page's `cost`, and the graticule requests
no edge, convergence or limb rule.

## 1. Labels across the frames of a gesture (#122, #148)

```ts
import {createLabelLayoutCache, graticuleProjectionCache, POINTS_FIRST} from '@dajiaohuang/orbcraft/labels'

const labels = createLabelLayoutCache({key: r => r.data.id, interaction: {skip: ['graticule']}})
const lines = graticuleProjectionCache()          // for a d3 projection dragged by its translate
// every frame
const requests = placeRequests()
if (!labels.skips('graticule', camera.interacting)) requests.push(...graticuleLabelRequests(grid, projection, {measure, extent, cache: lines}))
for (const label of labels.layout(requests, {width, height, order: POINTS_FIRST, interacting: camera.interacting})) draw(label)
```

`createLabelLayoutCache({key, interaction, idle, tolerance})` returns `layout(requests, options)` taking the options
of `layoutLabels` plus `interacting` and `mode`. Modes:

| Mode | What a frame does | When |
|---|---|---|
| `full` | `layoutLabels` over every request | `idle` default: a still map is exactly what `layoutLabels` gives |
| `incremental` | finds the offset most requests moved by (a vote over a sample); labels placed last frame whose candidates only moved by it and that are still on the canvas keep their candidate; the rest is laid out round them in the same ranking: requests that changed or are new, labels that left their place, and requests left out last time whose candidates reach room that came free (a box that left, a strip the pan uncovered, where a keep-out rectangle was). A request with no candidate on the canvas is passed over, as the layout would. No offset (a globe turns): a full layout | `interaction` default |
| `sticky` | each label of last frame takes the same candidate (by index) if it still fits; nothing new is placed | cheapest; any change of view. `every: n` makes every n-th frame `incremental` (which retries what sticky left out) |

`skip` drops categories while interacting and `skips(kind, interacting)` tells the page not to build them. `stats`
says what the last call did (mode, offset, kept, laid out, placed).

Guarantees (tests): nothing overlaps or leaves the canvas in any mode; a kept label never moves to another candidate
unless its own left the canvas; at rest the result is `layoutLabels`'s; a frame with nothing moved keeps every label
and lays out none; the incremental layout places at least 93% as many labels as a full one over a 60-frame pan (in
the tests it places more: kept labels are not displaced). Candidate arrays are compared to a copy kept only for
requests with a candidate on the canvas.

`graticuleProjectionCache()` (option `cache` of `graticuleLabelRequests`) keeps the projected lines: while the lines
are the same array and a d3 projection changed only its `translate`, last call's pixels are moved, not projected
again (same requests to 1e-6 px in the tests, with seam labels). Its `signature` (default: scale, rotate, center, clip
angle, precision, angle, reflections; no clip extent) is the extension point for projections with more parameters;
`clear()` forgets. A plain function is projected every call (dune's polar chart gains nothing from it).

Extension points: `key` (who a label is), the mode per call, every `layoutLabels` option (index, cost, order, compare)
passed through; `signature` of the projection cache.

## 2. Placement quality

**Shrink or move before giving up (#118).** `withFallbacks(request, variants)` returns a request whose own candidates
come first, then every candidate under each variant (`{dx, dy, scale}`), all costing more than any of its own; the
boxes are given as `parts`, so `layoutLabels` places them unchanged, curved labels included (each glyph box moved and
scaled). `shrinkOrShift(height, {shift, directions, scales, shiftScaled})` is the ready list: eight moves of half the
label's height, then 85% and 70%. `labelVariant(placed)` says which own candidate and which variant were taken (the
page draws the text at that scale). For regions, `regionLabelCandidates(..., {around: 8})` adds candidates round each
anchor as far as the label still fits its circle (cost +0.5, `aroundCost`): move inside the region first. Any
`LabelVariant[]` is a strategy; `cost` of the layout still re-ranks.

**Converging meridians (#140).** `graticuleLabelRequests` refuses a candidate on a meridian where a neighbouring
meridian (by `step`, or the spacing of the lines given) passes nearer on the canvas, at that latitude, than
`convergence` × the label's width (default 1; `false` as 0.17.0). On Mollweide at 80°N, before: 10+ such candidates;
after: none, and still 8+ meridian labels placed.

**Edges by kind (#145).** `edges: 'split'` keeps meridians to the bottom and top and parallels to the left and right;
`{meridian: [...], parallel: [...]}` lists edges in order of preference (0, 0.25, 0.5…); unknown edges throw. Default
`any` is 0.17.0's.

**The limb (#151).** With a d3 projection that has a clip angle, candidates more than `clipAngle − limb` degrees from
the view's centre (from `rotate()`) are refused; default `limb: 15`; `false` as 0.17.0. A globe drawn by a plain
function gives `{centre, radius, margin}`. Tests: three orthographic views, no candidate beyond 75° (before: some),
more than 10 labels placed in each.

**Region names from the visible part (#152).** `visibleRegionLabelCandidates(region, project, [width, height], w, h,
{extent, precision, pieces, minSize, overflow, cost})` puts the region on the canvas (through a d3 projection's stream:
clipping, antimeridian cut, resampling, each ring wound as d3 wants whatever the source's winding; any other function
vertex by vertex), cuts it to the extent, and returns the pole of inaccessibility of each piece in pixels, widest
first (costs as `regionLabelCandidates`). `visibleRegionPieces` and `piecePole` are exported for pages that want the
pieces. Zoomed in on the corner of a region 120° × 80°, its anchors are all off the canvas; the visible pole is on it,
inside the region, and no point of a 5 px grid is farther from the outline by more than the precision. It is per
view: give it to the regions whose anchors are off the canvas, or keep it per camera step.

## 3. Types (#116, #136)

`LabelProjection` is an interface whose `stream` is a method over `LabelStreamSink` (the part of d3's `GeoStream` the
labels use): a d3 `GeoProjection` type-checks as one, so pages drop `as unknown as LabelProjection`. `LabelProjector`
names the readonly-pair function `labelProjector` returns. `regionLabelAnchors` takes a `RegionLabelSource`: a
`Polygon` or `MultiPolygon` with readonly coordinates or not, or anything carrying one in `geometry` (a `Region`, a
`Feature`; a null geometry has no anchor). `tests/types/labels-0190.ts` compiles under `--strict` without casts (run by
`tests/unit/labels-0190.spec.mjs`). `RegionAnchorGenerator` is unchanged, so generators typed against it still fit.

## Proof

`tests/unit/labels-0190.spec.mjs` (15 tests): the cache (still frames equal `layoutLabels`; a 60-frame pan of 4,000
labels with validity and stability checked every frame; a label taking room another left; a globe turn falls back to
full; sticky keeps candidates; skips and `every`; keep-out rectangles), the projection cache (the same requests over
two 12-frame drags, projected again after a turn, other lines, a plain function, a clip extent), fallbacks (move,
shrink into a 30 px gap, own candidates first, curved labels, region `around`), edges, convergence, limb, visible
regions (plane and globe, both windings, a plain function, multipolygons) and the types.
`tests/unit/shaking-0190-labels.spec.mjs`: the new modules come only with their own imports.

## Benchmarks

`tests/unit/labels-perf-0190.spec.mjs`, Bun 1.4.4 on the development machine (Windows 10) while other agents ran
tests; sequences alternate five rounds, medians and p95 of 300 frames, ms. 10,000 point labels (eight candidates)
panned 6 px × 2.5 px a frame on 1,600 × 1,000:

| Scene | full (`layoutLabels`) | incremental | sticky | sticky, every 4 |
|---|---|---|---|---|
| spread over 4× the canvas | 4.32 (p95 6.40), 1,083 labels | 2.55 (3.96), 1,122 | 2.77 (4.24), 877 | 2.95 (4.82), 1,096 |
| on 1.2× the canvas (dense) | 6.12 (8.21), 1,273 | 3.35 (4.69), 1,348 | 2.27 (4.50), 1,055 | 2.88 (9.39), 1,301 |

The incremental layout costs 55–60% of a full one and places more labels; what is left is per request (key lookup,
the stable check, the on-canvas test), not per collision.

`tools/perf/labels-0190.mjs`: Chromium 159 with the processor slowed four times, 1,200 × 800, 1,500 places and a 10°
graticule on an equirectangular plane map dragged 60 frames, five rounds; the page builds the requests, lays them
out and draws the text, as dune-atlas and nirn-atlas did on 0.17.0:

| Method | median | p95 | requests | layout | text |
|---|---|---|---|---|---|
| `layoutLabels` every frame (0.17 sites) | 19.7 | 23.4 | 13.2 | 3.3 | 3.2 |
| cache, incremental | 19.5 | 23.2 | 13.6 | 2.9 | 3.1 |
| cache, incremental, graticule projection kept | 16.4 | 19.3 | 10.4 | 2.9 | 3.0 |
| cache, incremental, graticule skipped | 11.2 | 13.7 | 5.9 | 2.5 | 2.9 |
| cache, sticky every 4, graticule skipped | 11.0 | 13.4 | 5.8 | 2.4 | 2.8 |

At this size the layout is not the cost: building the requests is (the graticule through d3's stream about 7 ms, the
places 6 ms). Skipping the graticule while dragging takes 43% off a frame (p95 −9.7 ms); the projection cache saves a
quarter of the graticule's share when it stays.

Other numbers (same test, medians, ms): `graticuleLabelRequests` 10° on an orthographic globe 2.22 → 1.63 with the
limb and convergence tests (fewer candidates), `edges: 'split'` 2.23; on Mollweide 3.99 → 3.32. 2,000 crowded region
labels of three candidates: 520 placed in 0.87 → 705 placed with `shrinkOrShift` in 7.8 (wrapping 0.9); fallbacks are
for the few hundred labels a map ranks highest, not for every point. A region of 4,000 vertices zoomed in: anchors
once 0.51, none on the canvas; `visibleRegionLabelCandidates` 1.66 per frame, one candidate on it.

## Sizes

`tools/perf/entry-sizes.mjs`, before (`next` at 72473b7) and after, minified bytes / gzip:

| Import | before | after |
|---|---|---|
| `layoutLabels` | 3,013 / 1,550 | 3,013 / 1,552 |
| `layoutLabels, gridLabelIndex` | 3,033 / 1,554 | 3,033 / 1,557 |
| `layoutLabels, regionLabelAnchors, regionLabelCandidates` | 9,680 / 4,447 | 9,953 / 4,569 |
| `graticuleLabelRequests` | 3,468 / 1,874 | 5,469 / 2,787 |
| `curvedLabelCandidates, glyphAdvances, drawGlyphs` | 1,962 / 1,060 | 1,962 / 1,062 |
| `createLabelLayoutCache` (with `layoutLabels`) | — | 10,954 / 4,801 |
| `withFallbacks, shrinkOrShift, labelVariant` | — | 1,704 / 906 |
| `visibleRegionLabelCandidates` | — | 3,456 / 1,769 |
| `graticuleLabelRequests, graticuleProjectionCache` | — | 6,019 / 2,991 |
| `./labels` whole | 16,890 / 7,698 | 33,067 / 14,295 |

`layoutLabels` is the same code (the gzip bytes differ by the chunk's name). The regions grow 273 B for `around` and
Region/Feature sources; `graticuleLabelRequests` 2.0 kB for edges, convergence, limb and the reuse of a projection
cache (inline in the function, which every caller of it now carries). The bounds of
`tests/unit/shaking-0170-labels.spec.mjs` were raised by those amounts.

## Not done

- **Request building.** Most of a drag frame is the page building requests (projecting places, the graticule). The
  projection cache covers d3 projections moved by `translate`; plane cameras that hand a plain function (dune's polar
  chart) still project every frame. A plane-camera variant needs the camera's transform in the call; left to the
  camera line.
- **Incremental layout under rotation and zoom.** Only a common offset is detected; a globe's turn or a zoom falls back
  to full (or `sticky`). An affine detection (offset and scale) would cover zooms of plane maps.
- **Region painters.** `labelLayout` of the painters (0.18.0) passes through; the painters do not use the cache or
  `visibleRegionLabelCandidates` themselves.

## What sites can remove

- Every page: `as unknown as LabelProjection` (dune, nirn, snaiad, hyborian, glorantha, rune-world) and
  `regionLabelAnchors(region.geometry as never)` (rune-world).
- hyborian-atlas: the `cost` that refuses graticule labels beyond 0.88 of the scale (the default limb); the per-view
  region pole it asked for is `visibleRegionLabelCandidates`.
- nirn-atlas: mixed edges, `edges: 'split'`; its drag p95: `createLabelLayoutCache` with `skip: ['graticule']`.
- snaiad-atlas: pole-tip meridian labels are refused by default; per-frame layout across a gesture is the cache.
- glorantha-atlas: the yield rule it wanted is `withFallbacks(request, shrinkOrShift(h))` and `around` on regions.
- dune-atlas: per-frame layout cost, the cache with `skip: ['graticule']` while dragging. `graticuleProjectionCache`
  helps only where a d3 projection is moved by its `translate`; a globe turns and its polar chart is a plain function
  (see Not done).

</details>
