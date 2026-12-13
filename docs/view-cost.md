# 评估几何筛选的收益

[当前指南 · 视口、矢量绘制与标注](guides/interaction.md) · [手册](README.md)

用同一份源几何分别测整球、小窗口与近距离场景。单列筛选和路径生成耗时。

**验收方法**　同时报告输入顶点数和保留比例。旧样本中的收益不应直接用于新数据集。

## 相关入口

[`./view`](guides/interaction.md#view) · [`./overlays`](guides/interaction.md#overlays) · [`./canvas`](guides/interaction.md#canvas)

<details>
<summary>历史资料 · The cost of viewGeometry under a view of a sphere</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Released in 0.15.3 (`docs/integration-contract.md`, "Added in 0.15.3"). Nothing that `viewGeometry` returns changes but where
a view shows most of the sphere, and there d3 draws the same path, command for command.

Homo reported (phone profile, CPU slowed 4×, 0.14.4 against 0.15.1) that a steady frame's
`viewGeometry` call took about 1 ms more on far and near views than in 0.14.4, that the first frame
of a new geometry took 10–55% longer, against what `docs/label-keepout-geometry-cache.md` said, and
that on far Equal Earth views judging cost 2–3 ms to leave out 0–15% of the points, so the site
gave its coastlines to d3 whole where the canvas covers half the map's box or more.

## What it cost, and why

Measured on Homo's own coastlines: the GSHHG overview below zoom 4 and the five-degree tiles of the
visible bounds from zoom 4 on, each simplified at 0.45 px under the projection as Homo's worker does
it, drawn at `precision(0)` on a 390 × 844 canvas round three centres.

- **Far and near steady frames, since 0.15.0.** 0.15.0 learnt thirteen maps by their formula and
  asked the formula, per stretch, whether the map puts the stretch beyond a side of the clip
  rectangle (`beyondFrame`): an asin of each latitude, the map's y of both (a log and a tan on
  Mercator), the map's x factor of two latitudes, and two arrays per call. In a CPU profile of a
  Mercator frame at zoom 1.2, `mercatorRaw` took 42% and `beyondFrame` 24% of the time. 0.14.4 knew
  three maps by closed forms and compared sines; its call took 0.30 ms where 0.15.0 took 0.95 ms.
  0.15.1 left out most stretches at once on middle views, where nearly everything lies beyond the
  canvas, but on far views nearly everything is shown and on near views Homo's tiles hold little
  beyond the canvas, so every stretch still asked the formula.
- **The first frame, since 0.15.1.** The first view of a geometry made, beside the caps of its
  stretches, the caps of every whole line and run of eight stretches (an atan2 and a hypot per
  stretch) and the groups of a MultiLineString (an asin and an atan2 per line, and a Map of arrays).
  The note that it took as long as before was measured on a geometry whose first frame was spent
  mostly elsewhere.
- **Far views.** Where the canvas shows most of the sphere, judging leaves out few points, and the
  lines it cuts come back as new arrays that d3 strokes as more subpaths: a frame with judging took
  up to 1.5 times the frame without.

## What changed

- **`beyondFrame` reads a frame without the formula.** f (the x factor) of a pseudocylindrical map
  is kept at 129 latitudes of equal steps of their sine, s of an azimuthal map at 129 turned x from
  the clip circle to the centre; both per map. On its first call for a frame, `beyondFrame` finds by
  bisection the sines of latitude between which y first exceeds the top and falls below the bottom.
  An answer is read off the grid cell or bracket that holds the cap: yes when the side of it that
  favours the cap puts the cap beyond the rectangle, no when the other side does not, and the
  formula at the cap itself only in between, for a cap within a few millionths of a side. f and s
  change one way only, so every answer is the formula's.
- **The first view of a geometry makes only the caps of its stretches**, as 0.15.0 did, and judges
  stretch by stretch. A line's whole cap and the caps of its runs are made by the next view that
  judges the line, and the groups of a MultiLineString by its next view, from the stretches of each
  line that the first view noted as it judged them. Groups are cells of a cube
  round the globe, 9 × 9 on each face (10° across or less), found from the largest coordinate of
  the centre of a line's cap without a trigonometric function, gathered by a counting sort, and
  their caps take the chord d to each member's centre as an angle of no more than
  d / √(1 − d²/4) (twice the tangent of half the angle), with no atan2.
- **Lines go to d3 as they are where a view shows 55% of the sphere or more.** `shownShare` gives,
  for a map whose formula is known, the share of the sphere's surface that the clip rectangle
  shows: on a pseudocylindrical map without a clip circle, summed over 64 bands of latitude of equal
  area, each counted with the longitudes whose x the rectangle holds at the middle of the band when
  it holds the band's y, out of 2π; on an azimuthal map, which shows what lies inside its clip
  circle, summed over 32 rings of equal area from the circle in, each counted with the share of 32
  points round it that the rectangle holds. A view with a share of `LINES_WHOLE_FROM` = 0.55 or
  more returns every LineString and MultiLineString as it is (the argument itself). Polygons are
  judged there as anywhere: a polygon is judged whole, once, and one that is left out saves d3 its
  clipping. The globe never shows more than half the sphere, so the orthographic map always judges.
  Plane frames are not affected.

### Migration

- Homo: the two exceptions in `AtlasMap.tsx` that skip `viewGeometry` for coastlines where the
  canvas covers half the map's box (Mercator and Equal Earth) can go; the library gives lines whole
  from a share of 0.55 of the sphere, which those views reach at the same zooms on the phone.
  Nothing else changes for a caller.

### The threshold

A coast frame as Homo draws one (one path of every shape, stroked at 0.75 px on a canvas of pixel
ratio 3), Chromium through Playwright, CPU slowed 4×, judged against whole, medians of 12
alternating rounds of 4 frames round three centres, Homo's overview simplified for each view. The
share is `shownShare`; the ratio is the frame with judging over the frame without:

| Map, canvas | share → ratio |
| --- | --- |
| Mercator, 390 × 844 | 0.76 → 1.20, 0.62 → 1.06, 0.50 → 0.90, 0.41 → 0.74 |
| Mercator, 1440 × 900 | 0.96 → 1.53, 0.73 → 1.40, 0.42–0.56 → 1.07 |
| Equal Earth, 390 × 844 | 0.85 → 1.09, 0.70 → 1.07, 0.57 → 1.06, 0.46 → 0.91, 0.38 → 0.88 |
| Equal Earth, 1440 × 900 | 1.00 → 1.25, 0.89 → 1.20, 0.62 → 0.92 |
| Natural Earth, 390 × 844 | 0.83 → 1.35, 0.68 → 1.12, 0.55 → 1.08, 0.45 → 0.91 |
| Natural Earth, 1440 × 900 | 1.00 → 1.28, 0.87 → 1.22, 0.63 → 0.94 |
| Equirectangular, 390 × 844 | 0.76 → 1.13, 0.62 → 1.11, 0.50 → 0.99, 0.41 → 0.86 |
| Equirectangular, 1440 × 900 | 0.99 → 1.31, 0.81 → 1.22, 0.64 → 0.93 |

Judging stops paying between shares of 0.50 and 0.56 on the phone and of about 0.68 on the
desktop (lower on desktop Mercator). 0.55 is right to within a few percent on the phone, where
frames are slowest, and costs at most 8% on desktop views between 0.55 and 0.68 (0.92–0.94 above).
Homo's own exception, a canvas over half the map's box, is a share of 0.50 to 0.57 on its phone
views, and it measured 18.2 against 12.7 ms at Equal Earth zoom 1.6 (share 0.57). In Node (V8, no
canvas) the same comparison crosses between 0.57 and 0.9, since there is no stroke to pay for the
parts. The share of the map's box is not a measure: on a desktop Mercator view at zoom 2.5 it is
0.62 where the canvas shows 93% of the sphere and judging costs 1.53 times as much.

## Proof

- `runCorpus` on 20 seeds of 400 views each (13 maps, a share of 0.5 crowds of lines and 0.2 of
  geometries on exact meridians), each geometry viewed twice so that the second view judges runs
  and groups: `wrong` and `differs` are 0 over 8,000 views and 64,000 line and 32,000 polygon
  geometries, with lines judged on every view; again 0 with the rule on (`whole: true`), under
  which 846 views gave their lines whole. `runPolarCorpus` on 20 seeds of 400 views (meridians
  0.2, sharpness 0.3): `wrong` 0 over 96,000 polygons.
- `tests/unit/view-cost.spec.mjs`: `beyondFrame` against the formula at the cap itself on 156,000
  caps at and across the sides of thirteen maps, and on caps whose edge lies within 5e-10 of the
  latitude at which a pseudocylindrical map crosses the top or the bottom (each of three weakened
  brackets fails it); `shownShare` within 0.03 of the share of 40,000 points spread over the
  sphere that d3 draws into the rectangle, on more than 300 views; the rule on both sides of 0.55 on five
  maps and two canvases, with polygons judged under it; no runs or groups on the first view of a
  geometry and both on its second, with the same path; and 20 corpus seeds with the rule.
  `runCorpus` in the other specs views each geometry twice and judges lines on every view.
- `bun run test:unit` (754 tests, `tests/unit/shaking-0152.spec.mjs` among them) and
  `bun run test:browser` (28 tests) pass. The browser fixture's far Mercator view shows more than
  55% of the sphere and now gives its lines whole: the same pixels, 98.5% of the positions.

## Timings

Homo's coastlines on 390 × 844 at `precision(0)`, the sum over three views (centred at 110° E
5° N, 10° E 48° N and 80° W 15° N), ms. The first frame is the first `viewGeometry` call on a fresh
copy of the shapes, as Homo's worker sends them after each drag; the second is the next frame on the
same shapes, which makes the runs and groups; the steady frame is any after, the projection moved
by half a pixel each time.

Node 24 (V8), medians of 57 rounds alternating four builds:

| View | 0.14.4 first / second / steady | 0.15.0 | 0.15.2 | This branch |
| --- | --- | --- | --- | --- |
| Mercator 1.2 | 4.09 / 0.41 / 0.32 | 4.56 / 0.94 / 0.85 | 5.64 / 0.90 / 0.85 | 0.05 / 0.03 / 0.02 (whole) |
| Mercator 3.6 | 16.8 / 1.48 / 1.20 | 22.8 / 3.23 / 2.90 | 23.7 / 1.17 / 0.97 | 19.7 / 2.67 / 0.66 |
| Mercator 6 | 2.74 / 0.22 / 0.18 | 3.40 / 0.53 / 0.48 | 3.50 / 0.52 / 0.45 | 2.95 / 0.46 / 0.20 |
| Orthographic 1.2 | 3.37 / 0.29 / 0.20 | 3.65 / 0.51 / 0.42 | 4.51 / 0.44 / 0.38 | 3.59 / 0.68 / 0.29 |
| Orthographic 3.6 | 15.9 / 1.60 / 1.12 | 18.3 / 2.41 / 2.01 | 22.4 / 0.98 / 0.72 | 18.5 / 2.86 / 0.71 |
| Orthographic 6 | 2.94 / 0.24 / 0.18 | 3.27 / 0.44 / 0.39 | 3.83 / 0.41 / 0.34 | 3.27 / 0.51 / 0.23 |
| Equal Earth 1.2 | not judged | 3.32 / 0.84 / 0.77 | 4.14 / 0.85 / 0.82 | 0.07 / 0.05 / 0.04 (whole) |
| Equal Earth 3.6 | not judged | 21.6 / 3.68 / 3.34 | 19.8 / 1.47 / 1.26 | 21.9 / 2.66 / 0.77 |
| Equal Earth 6 | not judged | 6.61 / 1.15 / 1.01 | 7.14 / 1.07 / 0.90 | 5.95 / 1.05 / 0.44 |

Chromium (Playwright), CPU slowed 4×, medians of 11 rounds alternating three builds (the timer
there steps by 0.1 ms):

| View | 0.15.0 first / second / steady | 0.15.2 | This branch |
| --- | --- | --- | --- |
| Mercator 1.2 | 24.5 / 4.4 / 4.0 | 28.7 / 4.9 / 4.2 | 0.3 / 0.2 / 0.0 (whole) |
| Mercator 3.6 | 90.0 / 15.0 / 14.4 | 98.7 / 6.2 / 4.6 | 88.4 / 15.7 / 3.5 |
| Mercator 6 | 15.3 / 3.8 / 2.8 | 17.9 / 2.7 / 2.3 | 15.7 / 4.5 / 1.6 |
| Orthographic 1.2 | 19.5 / 4.4 / 2.5 | 25.2 / 3.5 / 2.7 | 20.5 / 4.6 / 2.0 |
| Orthographic 3.6 | 88.0 / 20.7 / 15.7 | 100.8 / 7.2 / 4.9 | 92.9 / 16.5 / 3.9 |
| Orthographic 6 | 17.2 / 3.7 / 2.7 | 23.7 / 2.7 / 2.4 | 17.0 / 3.7 / 1.3 |
| Equal Earth 1.2 | 19.7 / 6.9 / 6.2 | 23.6 / 6.7 / 6.1 | 0.4 / 0.2 / 0.2 (whole) |
| Equal Earth 3.6 | 92.6 / 29.0 / 27.7 | 98.3 / 11.9 / 10.0 | 77.0 / 16.0 / 4.4 |
| Equal Earth 6 | 32.1 / 10.6 / 7.8 | 45.6 / 7.7 / 6.9 | 28.7 / 5.8 / 2.5 |

- The first frame costs what it cost in 0.15.0, within the few percent by which rounds differ, and
  less than in 0.15.2 everywhere but Equal Earth at zoom 3.6 in Node, where 0.15.2's rounds ran
  below 0.15.0's.
- The steady frame is below 0.15.0 and 0.15.2 everywhere, and below 0.14.4 at zoom 3.6; on near
  views it is within 0.02–0.05 ms of 0.14.4 in Node. Views that show 55% of the sphere or more
  cost nothing to judge.
- The second frame pays for the runs and groups the first one no longer makes: at or below 0.15.0
  on Mercator and Equal Earth, and up to 0.15 ms a view (Node) or 0.3 ms a view (Chromium 4×)
  above it on the globe and on near Mercator views. Over the first two frames together this
  branch is within 6% of 0.15.0 on the globe and on near Mercator views, and below it on the rest.
- What d3 is given is the same as in 0.15.2 on every view below the share, point for point.

## On the merged code (0.15.3)

The split of the frames (`docs/cull-split.md`) and this work were branched from 0.15.2 apart and
merged without a conflict. Proved again on `next` at f420a0d, with every frame registered as the
library registers it:

- `runCorpus` on 20 seeds of 650 views (13 maps, meridians 0.3, crowds 0.3, every geometry viewed
  twice), with lines judged on every view and again with the 55% rule: 13,000 views each, `framed`
  13,000, 103,998 lines and 52,000 polygons, `wrong` 0 and `differs` 0 both ways.
  `runPolarCorpus` on the same 20 seeds of 600 views (sharpness 0.3, meridians 0.3): `wrong` 0 over
  144,000 polygons.
- `beyondFrame` against the formula at the cap itself (as `tests/unit/view-cost.spec.mjs` has it)
  on 5,200 views, interleaved so that the one-entry azimuthal table changes map all the time, of the
  thirteen maps made by d3's own makers and of the library's 13 definitions (the core five and the
  eight of `/projections/<id>`, the four azimuthal ones on the library's raw functions), half of the
  latter through `createProjection`: every view framed by the frame of its map, 764,216 caps at and
  across the sides and the top and bottom crossings, no answer different.
- `bun run test:unit` (849) and `bun run test:browser` (31) pass.

Timings as above, 0.15.2 against the merged code (phone, three centres, ms):

| View | Node, 31 rounds: 0.15.2 first / second / steady | merged | Chromium 4×, 11 rounds: 0.15.2 | merged |
| --- | --- | --- | --- | --- |
| Mercator 1.2 | 5.28 / 0.97 / 0.90 | 0.03 / 0.04 / 0.03 (whole) | 49.9 / 9.8 / 9.4 | 0.7 / 0.3 / 0.3 (whole) |
| Mercator 3.6 | 18.2 / 1.23 / 0.98 | 14.9 / 2.25 / 0.50 | 119.1 / 9.4 / 7.2 | 105.6 / 19.4 / 4.6 |
| Mercator 6 | 3.37 / 0.56 / 0.48 | 2.92 / 0.47 / 0.19 | 20.6 / 3.8 / 2.5 | 19.7 / 4.0 / 1.6 |
| Orthographic 1.2 | 4.21 / 0.41 / 0.32 | 3.51 / 0.69 / 0.24 | 46.4 / 7.6 / 6.2 | 31.3 / 10.0 / 3.9 |
| Orthographic 3.6 | 16.7 / 0.93 / 0.60 | 14.5 / 2.23 / 0.52 | 120.0 / 9.5 / 6.4 | 91.3 / 22.7 / 5.3 |
| Orthographic 6 | 3.48 / 0.36 / 0.29 | 3.15 / 0.49 / 0.21 | 24.2 / 3.3 / 2.6 | 20.0 / 4.8 / 1.8 |
| Equal Earth 1.2 | 3.82 / 0.89 / 0.82 | 0.05 / 0.05 / 0.04 (whole) | 24.2 / 5.7 / 5.8 | 0.4 / 0.2 / 0.1 (whole) |
| Equal Earth 3.6 | 17.5 / 1.42 / 1.19 | 14.3 / 2.19 / 0.58 | 108.5 / 12.2 / 11.8 | 87.9 / 17.6 / 4.7 |
| Equal Earth 6 | 6.30 / 1.03 / 0.86 | 5.32 / 0.87 / 0.35 | 43.9 / 9.8 / 7.7 | 36.5 / 6.9 / 2.7 |

The first and the steady frame are below 0.15.2 on every view, the far Mercator and Equal Earth
views cost nothing, and the second frame pays for the runs and groups as before. Below the share
the points given to d3 are 0.15.2's on every view. The Chromium numbers of this run are higher for
both builds than those above (another load on the machine); the comparison is within each run.

## Sizes

Measured with `bun run build:lib` at 0.15.2 (25a56b3) and on this branch with
`tools/perf/entry-sizes.mjs` (minified / gzip -9 bytes); every other entry is unchanged:

| Entry | 0.15.2 | This branch | Change |
| --- | --- | --- | --- |
| `/overlays` | 84,505 / 33,743 | 88,882 / 35,365 | +4,377 / +1,622 |
| `/overlays` `viewGeometry` | 29,899 / 11,983 | 34,262 / 13,521 | +4,363 / +1,538 |
| `/overlays` `drawRegions` | 28,847 / 11,899 | 30,881 / 12,620 | +2,034 / +721 |
| `/overlays` `createRegionPainter` | 54,994 / 22,495 | 57,040 / 23,195 | +2,046 / +700 |

`drawRegions` and `createRegionPainter` carry the new `beyondFrame` through `capState`.

## Merging with the split of caps.ts

`src/overlays/caps.ts` changes in one place: `beyondFrame` becomes the grid-and-bracket reading
above, with the 0.15.2 body kept unchanged as `beyondFrameExact` for the cases in between (since
merged into `beyondFrame` as its third reading, `docs/frames-0154.md`), and
`ViewFrame` gains an optional `bounds` that `beyondFrame` fills on its first call. `frameOf`, the
formulas and every other function are untouched. Where the split moves `beyondFrame` per map, the
grid and the brackets go with it: they need only `raw`, `cylindrical`, `reach`, `top` and `bottom`
of the frame.

</details>
