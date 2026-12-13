# 避让面板与复用几何

[当前指南 · 视口、矢量绘制与标注](guides/interaction.md) · [手册](README.md)

把控件的局部矩形加入避让区域。对同一数据和生成策略复用锚点。

**验收方法**　只改变面板宽度时更新布局。更换几何或策略时检查旧候选是否失效。

## 相关入口

[`./labels`](guides/interaction.md#labels) · [`./overlays`](guides/interaction.md#overlays)

<details>
<summary>历史资料 · Label keep-out rectangles and judged runs of lines</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Released in 0.15.1; the contract is in `docs/integration-contract.md`, "Added in 0.15.1".

## Label keep-out rectangles

`placeMapLabels(labels, width, height, options?)` takes `options.keepOut`, a list of
`MapKeepOut` rectangles (`[left, top, right, bottom]` in the map's CSS pixels), such as the
boxes of the map's own controls with whatever gap the host wants round them. A candidate
position whose 14 px tall box meets a rectangle is passed over for the next of the four
positions (right/above, right/below, left/above, left/below), and a label with no position left
is dropped, as one that collides with a label placed before it is. Touching an edge of a
rectangle is not meeting it. Without `keepOut`, or with an empty list, every label is placed
exactly as 0.15.0 placed it (`tests/unit/labels-keepout.spec.mjs`: 400 random sets, more than
20,000 placed labels). With rectangles, labels are placed exactly as the Arda atlas's own copy
(`placeLabelsClear`) places them, which that copy can now give way to (600 random sets with the
Arda control boxes, random boxes and slivers).

`createRegionPainter(...).draw(ctx, projection, style)` takes `style.labelKeepOut` with the
same rectangles: a region label whose box meets one is left out, as one that would cover a
label placed before it is; `labels` in the result counts only the labels drawn.

`drawRegions` draws a label at each region's label point without avoiding anything, and takes
no rectangles. The canvas and three.js backends place their own feature labels internally (a
grid of 110 × 20 px cells) and take no rectangles either.

### Migration

- Arda: replace `placeLabelsClear(labels, width, height, controlKeepOuts(width, height))` with
  `placeMapLabels(labels, width, height, {keepOut: controlKeepOuts(width, height)})`, keep
  `controlKeepOuts` (its type can become `MapKeepOut` from `@dajiaohuang/orbcraft/overlays`), and
  remove `placeLabelsClear`.

## Judged runs of lines under a view of a sphere

`viewGeometry` already kept, per array of positions, a cap and the cosine of the longest edge for
each stretch of up to 32 points of a line. Under a view of a sphere it now also keeps, with no
change to what it returns:

- for a line of more than one stretch, a cap that holds the whole line, and for a line of more
  than 8 stretches, a cap for each run of 8 stretches, with the cosine of the longest edge of each;
- for a MultiLineString, groups of its lines that lie within the same 10° cell by the centre of
  their cap (lines no wider than 10°), each with a cap that holds all of them.

Each frame then asks the view about a group, a whole line or a run first, and leaves out at
once what the view does not show (`stretchUnseen` says 1 of the larger cap); only what is left
is judged stretch by stretch, as before. A run is a stretch as `stretchUnseen` reads one: its
ends are ends of stretches, its cap holds its points and edges, and its longest edge is the
longest of its stretches. d3 draws each line of a geometry by itself, so a group that is not
shown is a set of lines of which d3 draws nothing. Runs and groups are judged only where a
stretch goes on what `stretchUnseen` says of it alone: without a clip circle, or under one of
half the globe; under any other circle every stretch is judged by itself, as before.

The caps of runs and groups are made from the caps of their members (`capOfCaps`, with the angle
to each member taken with atan2 and a nanoradian to spare) and are not used when they reach more
than 80° from their centre. They are kept in WeakMaps keyed by the line and by the array of lines
of a MultiLineString, and nothing is changed in the input.

Proof: `runCorpus` takes `crowd`, a share of line geometries that are MultiLineStrings of many
short lines in a few clusters (some at a pole or the antimeridian) with now and then a line of
300–3,300 points; it counts as `differs` the geometries of which d3 draws another path when every
stretch is judged by itself (`viewRuns.on` false, an internal switch exported from no entry). On
20 seeds of 400 views each (13 maps, about 2,240 crowds a seed), `wrong` and `differs` are 0.
`tests/unit/view-runs.spec.mjs` runs 20 seeds of 26 views each, and a synthetic coastline of
49,000 points (about 2,000 short lines in clusters and fifteen of 300–1,500 points) under 36
Mercator, orthographic and Equal Earth views; both compare the path d3 draws with the path of the
whole geometry and with the path when every stretch is judged by itself, and require that runs
and groups leave out stretches and lines, so that a change that stops judging them fails, as does
one that leaves out a group the view shows. Under a clip circle that is not half the globe no
run or group is judged.

On the Homo coastline overview (5,748 lines, 57,767 points), on a 390 × 844 canvas at zoom 3.6
with `precision(0)`, a frame's `viewGeometry` call took, in Node 24 (V8), 1.24 → 0.27 ms on
Mercator, 0.78 → 0.22 ms on the orthographic globe and 1.43 → 0.37 ms on Equal Earth (medians of
21 alternating rounds over 40 views). The first frame of a new geometry, which makes the caps,
takes as long as before (6.15 → 6.07 ms; on Homo's own coastlines it took 10–55% longer, and
after 0.15.2 the first view makes no runs or groups: `docs/view-cost.md`), and the caps kept for the overview grow from 5.67 to
6.07 MB. In Chromium (Playwright, 20 views, medians of 15 alternating rounds) the same call
took 1.11 → 0.26 ms on Mercator and 0.78 → 0.23 ms on the globe, and with the CPU slowed 4×, as a
phone is profiled, 8.01 → 1.73 ms and 4.81 → 1.31 ms.

`drawRegions` and `createRegionPainter` already keep the view-free parts of a region (its cap,
units and, per projection, its path) and test whole regions against the view; their border mesh
is filtered per arc with a cached cap once per projection key. There is no per-frame stretch
judging there to group.

## Sizes

Measured with `bun run build:lib` at 0.15.0 (f1cc5a5) and on this branch, through a one-line
entry that re-exports the named symbols from `dist/overlays.js`, bundled by `bun build --minify`
with d3-geo, d3-geo-projection and earcut external; bytes minified / gzip -9:

| Entry | 0.15.0 | This branch | Change |
| --- | --- | --- | --- |
| `viewGeometry` | 27,579 / 11,095 | 29,899 / 11,977 | +2,320 / +882 |
| `placeMapLabels` | 513 / 362 | 671 / 439 | +158 / +77 |
| `drawRegions` | 28,847 / 11,891 | 28,847 / 11,890 | 0 / −1 |
| `createRegionPainter` | 54,913 / 22,317 | 54,994 / 22,348 | +81 / +31 |
| `viewGeometry`, `drawRegions`, `placeMapLabels` | 36,815 / 14,849 | 39,290 / 15,759 | +2,475 / +910 |

</details>
