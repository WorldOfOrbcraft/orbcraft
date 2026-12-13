# 组织标注候选

[当前指南 · 视口、矢量绘制与标注](guides/interaction.md) · [手册](README.md)

把点名、区域名和网格标签送入同一轮布局。按业务优先级排序，同级使用稳定 ID。

**验收方法**　将输入顺序反转后复查主要名称的位置，记录因空间不足被隐藏的候选。

## 相关入口

[`./labels`](guides/interaction.md#labels) · [`./guides`](guides/map.md#guides) · [`./overlays`](guides/interaction.md#overlays)

<details>
<summary>历史资料 · Label layout (`./labels`), 0.17.0 lib-labels</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Line `lib-labels-0170`, from `next` at ad5df2f. One label layout engine for region, point, line and graticule labels,
in a new entry. The older label functions (`placeMapLabels`, `mapLabelBoxes`, `graticuleLabels`,
`graticuleLabelBoxes`, the region painter's `label`/`labelKeepOut`/`labelBoxes`, `regionLabelPoint`) are unchanged,
byte for byte (see [Sizes](#sizes)).

Backlog: #76 / #87 (point and region labels in one ranking, either order), #110 (region labels with fallback places
and priority, with point labels), #113 (labels inside non-convex regions; region and place labels avoid each other),
#108 (graticule labels not on the hidden hemisphere; a polar plane graticule), #112 (graticule labels on a plate carrée
chart). Site notes: dune-atlas 4–5, westeros-atlas 5, glorantha-atlas 4, lands-between-atlas 4, toril-atlas 4.

## What 0.16.0 already had, and what was missing

0.16.0 chains separate layouts through keep-out boxes: points first (`mapLabelBoxes` → `labelKeepOut`,
docs/worlds-0160.md) or regions first (`labelBoxes` → `keepOut`, docs/worlds2-0160.md). Each layout still places only
its own kind, every label has one place (regions) or four (points), the graticule compares every box with every box
kept, and `regionLabelPoint` gives one point (the pole of the largest polygon). What sites asked for and 0.16.0 did not
have: one ranking across kinds with priority inside each (#110, lands-between "priority bands"), fallback places for a
region label (#110), a choice of anchors inside a region (#113), graticule labels that stay on the visible side of a
globe by default (#108) and labels for graticules drawn by plane charts (#108 polar, #112 plate carrée).

## The engine

```ts
import {layoutLabels, REGIONS_FIRST, pointLabelCandidates, regionLabelAnchors, regionLabelCandidates,
  graticuleLabelRequests} from '@dajiaohuang/orbcraft/labels'

// Once per region (independent of the view): where in it a label may go.
const anchors = new Map(regions.map(r => [r.id, regionLabelAnchors(r.geometry, {seed: seeds[r.id]})]))

// Each frame: requests of every kind, then one layout.
const size = (text: string) => [ctx.measureText(text).width + 4, 14] as const
const requests = [
  ...regions.map(r => {const [w, h] = size(r.name); return {kind: 'region', priority: r.rank, width: w, height: h,
    candidates: regionLabelCandidates(anchors.get(r.id)!, projection, w, h, {minSize: 40}), data: r.name}}),
  ...places.map(p => {const at = projection(p.position)!, [w, h] = size(p.name); return {kind: 'point',
    priority: p.population, width: w, height: h, candidates: pointLabelCandidates(at[0], at[1], w, h), data: p.name}}),
  ...graticuleLabelRequests(lines, projection, {measure: t => size(t), extent: [[0, 0], [width, height]]}),
]
for (const label of layoutLabels(requests, {width, height, order: REGIONS_FIRST, keepOut: controls}))
  ctx.fillText(String(label.request.data), label.x, label.y)   // textAlign center, textBaseline middle
```

A **request** is a box size, a kind, a priority and **candidates**: flat triples `[x, y, cost, ...]` of the box's
centre in pixels and the cost of putting it there (a plain array or a Float64Array; no object per candidate).
`layoutLabels` sorts requests by kind (`order`: `REGIONS_FIRST`, `POINTS_FIRST` or the page's own list; kinds not
named come after), then priority (higher first), then input order; each request takes its cheapest candidate whose box
stays on the canvas (`width`, `height`, `padding`, default 2), overlaps no `keepOut` rectangle and keeps `gap`
(default 2) from every label placed before. It returns the labels placed, with the candidate taken, its centre and its
box; `placedLabelBoxes` turns them into keep-out rectangles for the older functions (`labelKeepOut`, `keepOut`,
`avoid`). Inputs are not changed.

### Generators

| Function | Candidates |
|---|---|
| `pointLabelCandidates(x, y, w, h, {offset, positions, cost})` | eight places round the point, cost by rank: NE, SE, NW, SW, E, W, N, S (`positions` picks and orders) |
| `lineLabelCandidates(pixels, w, h, {spacing, side, offset})` | along a polyline every `spacing` px, on it or above/below it; the middle costs 0, the ends 1; none on a line shorter than the label |
| `regionLabelAnchors(geometry, {seed, parts, precision})` | once per region, in its frame: the pole of inaccessibility of the largest polygon (cost 0), its centre of area when inside (1), the seed when inside (2), the poles of the next largest polygons (3, 4, ...) |
| `regionLabelCandidates(anchors, project, w, h, {minSize, overflow})` | each anchor on the canvas; its circle's radius measured there; anchors under `minSize` px left out; a label wider than the circle pays `overflow` × its excess |
| `graticuleLabelRequests(lines, project, {measure, extent, meridianLatitude, parallelLongitude, step, samples})` | one request per line: just inside each canvas edge the line crosses (meridians bottom 0, top 0.25, sides 0.5; parallels left 0, right 0.25, ends 0.5), then up to `samples` positions on the line (1–2, nearest `meridianLatitude`/`parallelLongitude` cheapest, or lowest/leftmost); priority by roundness as `graticuleLabels` |
| `graticuleRuns(lines, project)` | not candidates: a graticule's lines as pixel runs for a chart without a d3 projection |

`project` is a d3 projection or any function of a position to pixels. `labelProjector` (used by the generators) puts a
position nowhere when a d3 projection's clipping cuts it away (the far side of a globe, a clip angle or extent), or
when the pixel is not finite. That is what keeps graticule and region labels off the hidden hemisphere by default
(#108), without the `pointInView` filter that dune-atlas and westeros-atlas write after `graticuleLabels`.

### Extension points

All of these are plain functions and interfaces; a third party adds one without changing the library.

- **Candidate generators.** Anything that returns flat `[x, y, cost]` triples is a generator: a page's own (a label
  along a river's curve, beside a city's icon, at a capital it knows) goes in the same `candidates` field. Region
  anchors are data too (`RegionLabelAnchor[]`): a page may add its own or replace the default with a
  `RegionAnchorGenerator`.
- **Cost.** `cost(x, y, cost, request, hits)` re-ranks every candidate before placement; `Infinity` refuses one. `hits`
  asks the collision index, so a cost may weigh crowding:
  ```ts
  layoutLabels(requests, {cost: (x, y, c, r, hits) => c + (hits(x - r.width, y - r.height, x + r.width, y + r.height) ? 5 : 0)})
  ```
- **Collision index.** `index: (width, height) => LabelIndex` with `insert(l, t, r, b)` and `hits(l, t, r, b)`. Default
  `gridLabelIndex(cell = 48)`: a uniform grid clamped to the canvas, boxes over more than 4,096 cells kept apart and
  checked by every lookup, so a huge keep-out costs no more than the canvas. `listLabelIndex()` is the plain list (the
  reference in the tests). An R-tree or a GPU index plugs in the same way.
- **Ranking.** `order` (kinds) and `priority`, or `compare(a, b)` replacing both.

## Proof

`tests/unit/labels-0170.spec.mjs`:

- **The old point layout is a special case.** With `placeMapLabels`'s four places as candidates, `gap: 4`,
  `padding: 2`, 14 px boxes, `layoutLabels` places the same labels at the same places (to 1e-9 px, the centre and back)
  on 40 random maps of 150 labels, half with keep-out rectangles, over three indexes (grid 48, grid 7, list): over
  2,000 labels.
- **Grid and list agree; nothing overlaps.** 10 maps of 2,000 mixed-kind labels with eight candidates: the same labels
  and candidates under both indexes; every box on the canvas, clear of the keep-out and at least `gap` from every other.
- **Order.** A contested place goes to the region under `REGIONS_FIRST` and to the point under `POINTS_FIRST`; without
  `order`, priority then input order; `compare` overrides both.
- **Fallback and hooks.** A label whose first place is taken takes its second; a cost that refuses the east puts it
  west; a crowding cost sends it to a far candidate; a custom index is called (3 inserts for 1 keep-out and 2 labels);
  frozen inputs are not changed.
- **Regions (#113).** In a C-shaped region the centre of area lies in the gap and is left out; the pole lies inside, 1
  unit from the edge. A seed inside is kept, outside not. A four-island multipolygon: the largest island's pole and
  centre, then the next two islands' poles in order of area. On a globe an anchor behind it has no candidate; an
  overflowing anchor ranks after a fitting one; `minSize` drops small circles.
- **Globe (#108).** Four orthographic views: `graticuleLabels` with defaults puts more than 5 labels on the hidden
  hemisphere; no candidate of `graticuleLabelRequests` lies there, and more than 20 labels are placed.
- **Plate carrée chart (#112).** A chart window drawn by a plain function: the six meridians that cross it are labelled
  at the foot (2 px in), the four parallels at the left edge.
- **Polar chart (#108).** Azimuthal equidistant about the pole by a plain function: `graticuleRuns` gives each parallel
  as a circle (radius to 1e-6 px); every one of the 12 meridians and 9 parallels gets a label, parallels near the
  longitude asked for.

### Benchmarks

`tests/unit/labels-perf-0170.spec.mjs`, Bun 1.4.4 on the development machine (Windows 10), median of 5 after a
warm-up, 10,000 labels 20–80 px wide at random:

| Canvas | Placed | `placeMapLabels` (4 places, row buckets) | `layoutLabels` grid, same 4 places | same over a list index (every box against every box kept, as the region painter and `graticuleLabels` do) | `layoutLabels` grid, 8 places, two kinds and 7 priorities | 8 candidates × 10,000 generated |
|---|---:|---:|---:|---:|---:|---:|
| 1600 × 1000 | 981 | 3.06 ms | 3.30 ms | 29.2 ms | 9.97 ms (1,346 placed) | 0.94 ms |
| 4000 × 2500 | 4,460 | 4.67 ms | 3.69 ms | 125.4 ms | 6.14 ms (5,925 placed) | 0.46 ms |

The grid keeps the layout near linear: 9–34 times faster than comparing with every box, and as fast as the
special-purpose `placeMapLabels` while doing more (eight places, kinds, priority, any box height). The hot loop keeps
candidate costs in two typed arrays reused across calls and allocates one object per label placed.

## Sizes

`bun tools/perf/entry-sizes.mjs --json` with `./labels` in the exports and without it (same source, two builds): all
184 existing entries and probes have the same minified and gzip bytes. The new entry, bundled whole: 13,798 B min,
6,271 B gzip. What an import takes (`tests/unit/shaking-0170-labels.spec.mjs`, Bun minify, gzip 9):

| Import from `./labels` | min B | gzip B |
|---|---:|---:|
| `layoutLabels`, `gridLabelIndex` | 2,463 | 1,274 |
| + `pointLabelCandidates` | 3,036 | 1,526 |
| `layoutLabels`, `regionLabelAnchors`, `regionLabelCandidates` (brings `regionLabelPoint` of /content, nothing else of it) | 9,086 | 4,178 |
| `layoutLabels`, `graticuleLabelRequests`, `graticuleRuns` (brings `graticuleText` of /guides) | 5,673 | 2,795 |
| everything | 13,643 | 6,195 |

`./overlays` (`placeMapLabels`, `mapLabelBoxes`, `createRegionPainter`, `drawRegions`), `./guides` (`graticule`,
`graticuleLabels`, `graticuleLabelBoxes`) and `./content` (`regionLabelPoint`, `regionAt`) contain nothing of it.

## Not done, and why

- **The older functions are not rebuilt on the engine.** The brief allows it only at equal or smaller bytes. The engine
  is more general than each of them (2.4 kB min for the layout alone against `placeMapLabels`'s row buckets), so each
  would grow; they stay as they are. The first proof above shows `placeMapLabels` is exactly the engine with four
  candidates, so a page can move to the engine without a visible change.
- **`graticuleLabels` keeps its default.** Changing it to drop hidden labels would change the results pinned since
  0.15.4 (and every site that filters afterwards would see no change anyway). The new default lives in
  `graticuleLabelRequests`. `graticuleLabels` options `seamLabels`, `side` have no counterpart in the requests yet: edge
  candidates cover the seam of a plane map from both edges, but a second label for the same meridian is not made.
- **The region painter still lays out its own labels.** Its drawing path is outside this line. To put region labels
  in the shared layout, draw regions without `label` and draw `layoutLabels`'s region labels; or keep the painter's and
  pass its `labelBoxes` as `keepOut`.
- **Rotated line labels.** `lineLabelCandidates` places upright boxes along a line; text along the curve needs boxes
  that turn, which the index does not hold.

## What sites can drop

- dune-atlas, westeros-atlas (`src/pages/MapPage.tsx`, the graticule block): the `pointInView` filter after
  `graticuleLabels` on the sphere, and on the polar/plate carrée chart the hand-drawn grid loops and the edge marks fed
  to `placeMapLabels` (`graticuleRuns` + `graticuleLabelRequests` with `extent`).
- dune-atlas (sphere branch): the local merge of region and place candidates into one `placeMapLabels` call
  (`regionLabelCandidates` + `pointLabelCandidates` with `order`).
- lands-between-atlas, glorantha-atlas, toril-atlas: their merged region/place label lists and box tests (one
  `layoutLabels` call with kinds and priorities).

## Files

`src/labels/{index,layout,candidates,regions,graticule}.ts`, `package.json` (one export), `tests/browser/package.spec.mjs`
(the entry in its list), `tests/unit/labels-0170.spec.mjs`, `tests/unit/labels-perf-0170.spec.mjs`,
`tests/unit/shaking-0170-labels.spec.mjs`, this file.

</details>
