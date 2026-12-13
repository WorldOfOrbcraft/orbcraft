# 画布边缘的标签

[当前指南 · 视口、矢量绘制与标注](guides/interaction.md) · [手册](README.md)

先剔除不可见区域，再按文字框与画布的相交关系排布边缘标注。

**验收方法**　缓慢平移使区域离开画面，检查文字与点击区域是否同步消失。

## 相关入口

[`./view`](guides/interaction.md#view) · [`./guides`](guides/map.md#guides) · [`./labels`](guides/interaction.md#labels)

<details>
<summary>历史资料 · Regions off the canvas, graticule labels on it (0.15.8)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Three changes: `drawRegions`, `warmRegionPaths` and `createRegionPainter` leave out the regions that do not reach the
canvas on a world map without a clip rectangle (#68); `graticuleLabels` takes the canvas (`extent`, #69); and graticule
labels share their room with other labels (`avoid`, `graticuleLabelBoxes`, `mapLabelBoxes`, #57). Without the new
options every function draws and returns what 0.15.7 does.

## Regions off the canvas of a world map (#68)

Equal Earth, Natural Earth, Mollweide, Winkel tripel and the other world maps are usually drawn without `clipExtent`:
the whole map fits the canvas. Zoomed in, most of the map lies off the canvas, but 0.15.7 had nothing to cull by
(`cullingState` says `off`, `unjudged`): the clip rectangle is what the view culling reads, and there was none. Every
region was projected and given to the canvas.

Since 0.15.8 the canvas stands in for the clip rectangle. `drawRegions` reads the canvas as the context shows it (its
size and transform, `viewOf`), grown by what the widest stroke adds (the selected outline, 2.5 times `strokeWidth`, with
its join) and two device pixels of antialiasing, as it already did for plane frames. When the projection has no clip
rectangle and no clipping of its own (`postclip`), it is given that rectangle as its `clipExtent` for as long as
`sphereView` takes to make a view of it, and its own clipping is then put back as it was (`postclip(before)`: d3 then
holds exactly the state it held). A region of which that view shows nothing (`sphereSeen`: its cap, and its rings where
it nears the cut of the map or a pole) is not projected: it is returned with an empty path, as a region off a plane
frame's canvas is, and judged again by the next draw. Every other region is given to d3 as before, so its path is the
one d3 draws of all of it, call for call. Labels are drawn as before: the label point of a region left out is worked
out by d3 from what it would have been given, so a label that reaches the canvas from a region off it still does.

- `style.unculled` builds every path, as for plane frames.
- `warmRegionPaths(projection, layer, {view})` takes the view under a projection of a sphere too, grown by 64 pixels,
  and prepares only what it shows.
- `createRegionPainter` does the same for the projected maps (those it does not draw through a transform): a region is
  filled only where the canvas grown by two device pixels shows it, the borders are kept per line where the canvas grown
  by half the pen and two pixels shows them (each line of the mesh is drawn by d3 by itself), and the hovered and
  selected outlines where their own pens reach. Which regions it counts (`regions` of the result) and which it labels is
  as before: they follow the projection's own view.
- A projection with a clip rectangle is culled by it as before; the canvas is not read then.
- A development build still warns once when nothing is culled: now when neither the projection's own view nor the
  canvas tells anything (a draw with `unculled` on such a map, a projection that clips its own way).
- `cullingState(projection, {canvas: [x0, y0, x1, y1]})` tells the culling of a region draw on that canvas: such a map
  is then `'canvas'` (a new `CullingMode`, with `CullingStateOptions`). Without `canvas` it is asked of the projection
  alone, as `viewGeometry` judges it, and still says `off`/`unjudged`. The development warning names the `canvas`
  option. (`canvasView` moved from regions.ts to culling.ts to be shared; it is not exported from the package.)

### Proof

`runCanvasCorpus` (tests/unit/frame-corpus.mjs; `bun tests/unit/frame-corpus.mjs <views> <seed> canvas`) draws seeded
views of the nine world maps without a clip rectangle (and a share of azimuthal maps under a clip circle), fitted to
canvases of 200 to 1400 by 200 to 1100 pixels and zoomed 1 to 64 times about a random point, each with a layer of 12
regions near and away from the canvas (rings of 4 to 600 points, holes, MultiPolygons, rings on exact meridians and
the poles). Each layer is drawn with `unculled` and then twice culled, the second time through a transform that moves
the canvas. `wrong` counts a culled path that is not empty and differs from d3's path of all of the region, and a
region left out whose d3 path reaches the canvas grown by the widest stroke: a point of it lies in the rectangle, an
edge passes through it, or the rectangle's middle lies inside the area the path fills (even-odd). `labels` counts
views whose labels are put elsewhere.

| Run | views | regions | clear | left out | wrong | labels |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 20 seeds × 450 views (`.local/canvas20.mjs`) | 9,000 | 216,000 | 110,291 | 44,057 | 0 | 0 |

`clear` counts the regions whose d3 path leaves no mark on the canvas, which could all be left out: two in five of them
are, since a cap is wider than the region it holds and the view of the canvas keeps a margin of twice the precision. The unit test runs 36 views of each map and 60 under a clip circle
(tests/unit/view-labels-0158.spec.mjs), and checks the painter's fills, border lines and outlines against those of a
draw that culls nothing (a canvas whose transform cannot be inverted) on Equal Earth, Natural Earth and Winkel tripel
zoomed 1.78 times. The 20-seed corpus of `viewGeometry` (`.local/corpus20.mjs`, as frames-core-0155.md) is unchanged:
wrong 0 and differs 0 in all nine runs (49,600 views).

At the 0.15.8 release, on the merged code (`.local/canvas20.mjs`, seeds 20261212 … 20261231, 450 views each): 9,000
views, 216,000 regions, 112,707 clear, 45,017 left out, wrong 0, labels 0. The 20-seed corpus of `viewGeometry`, with
and without frames: 49,600 views each, wrong 0 and differs 0. `bun run check`, `bun run build:lib` and
`bun run test:unit` (1,187 tests, none skipped) exit 0; `node tools/weakenings.mjs`: 73 of 73 caught.

### Weakenings

`tools/weakenings.mjs` has nine more, each caught by tests/unit/view-labels-0158.spec.mjs (now one of its `SPECS`) or, for
`state-canvas`, by tests/unit/view-cull-dev-0156.spec.mjs:

| Weakening | Rule |
| --- | --- |
| `canvas-off` | `drawRegions` leaves out only the regions its view of the canvas does not show |
| `canvas-unseen` | a region off the canvas is judged again by the next draw (the `unseen` path, not `nothing`) |
| `canvas-pen` | the canvas of `drawRegions` is grown by the widest stroke |
| `canvas-restore` | the projection gets its own clipping back after the view of the canvas is made |
| `canvas-own-clip` | a projection with a clipping of its own gets no view of the canvas |
| `painter-reach` | the canvas of the painter is grown by half the pen and two pixels |
| `painter-off` | the painter leaves out only the regions its view of the canvas does not show |
| `painter-borders` | the painter leaves out only the borders its view of the canvas does not show |
| `state-canvas` | `cullingState` with a canvas tells the culling by the canvas that `drawRegions` makes |

`warn-regions` now weakens the warning where it moved. All 73 weakenings are caught, and the tests pass without one (`node tools/weakenings.mjs`).

### What it gains: a Stellaris-like view zoomed 1.78 times

A world partition of 2,370 regions of 240 ring points each (568,800 points) on a 1280 × 720 canvas without a clip
rectangle, zoomed 1.78 times about the middle, precision 0.7; first draw of a new layer object (`drawRegions`), and a
draw of the painter after a pan (a new projection each frame); median of 7, Bun 1.4.4, Windows. "Calls" are the
`moveTo`/`lineTo` calls d3 makes on the paths.

| Map | `drawRegions` 0.15.7 (calls, ms) | 0.15.8 | painter 0.15.7 | 0.15.8 |
| --- | ---: | ---: | ---: | ---: |
| Equal Earth | 403,312 · 60.9 | 145,044 · 20.7 | 808,256 · 89.9 | 286,752 · 35.9 |
| Natural Earth | 403,312 · 50.0 | 159,416 · 21.0 | 808,256 · 75.6 | 317,030 · 30.1 |
| Mollweide | 403,312 · 82.7 | 148,912 · 28.2 | 808,256 · 138.8 | 293,512 · 44.6 |
| Winkel tripel | 403,312 · 65.6 | 170,992 · 29.1 | 808,256 · 104.6 | 343,610 · 41.8 |

About 60% fewer calls and 2.4 to 3 times faster, the view of the canvas included (it is made once per projection and
canvas). 0.15.7 is measured as the same draw with `unculled`, which is what 0.15.7 did there.

## Graticule labels on a canvas (#69)

`graticuleLabels(lines, {extent: [[x0, y0], [x1, y1]], projection, ...})`: a label whose anchor lies outside the canvas
is left out and takes no room. Under `seamLabels: 'both'` an anchor that the projection's stream clips away outside the
canvas counts as off the canvas rather than nowhere. So on a world map with `clipExtent` set to the canvas, zoomed so
that 180° east is on the canvas and 180° west off it, the 180° label on the canvas now gets `side: 'right'` (0.15.7
gave it none, since the other one was clipped away and the meridian was not known for a seam meridian), and the label
off the canvas is not returned. Without a clip rectangle 0.15.7 already found the pair; `extent` leaves the one off the
canvas out. Without `extent` the result is 0.15.7's: tests/unit/fixtures/graticule-0157.ts keeps 0.15.7's file, and
the labels of 120 combinations of lines, maps, zooms, clip rectangles and options are the same to the byte.

## Labels that share their room (#57)

The smallest interface that lets graticule labels and other labels keep clear of each other, in either order:

- `graticuleLabels(lines, {avoid: boxes, projection, ...})`: rectangles `[left, top, right, bottom]` in the pixels of
  the projection that labels keep clear of as they keep clear of each other (`minSpacingPx` across and down; with
  `measure` the label's box, otherwise its anchor). `avoid: []` or none is 0.15.7.
- `graticuleLabelBoxes(labels, {projection, measure})`: the boxes of labels `graticuleLabels` kept, for a region painter
  (`labelKeepOut`), `placeMapLabels` (`keepOut`) or another `graticuleLabels` (`avoid`).
- `mapLabelBoxes(placed, gap = 0)` (`/overlays`, `/view`): the boxes of labels `placeMapLabels` placed (14 pixels tall),
  grown by `gap`, for `avoid`, `labelKeepOut` or another `keepOut`.

A page that places its region or place labels first passes their boxes as `avoid`; one that places the graticule first
passes `graticuleLabelBoxes` on. All rectangles are in the same pixels as the projection's output (the canvas's CSS
pixels when it is drawn at its own size).

## Sizes

`bun tools/perf/entry-sizes.mjs` on 0.15.7 (a7cf5ba) and on this branch, kB minified / kB gzip, d3 external; rows
within 3 bytes gzip and the same minified size are left out (every other entry and probe is unchanged).

| Entry or import | 0.15.7 | 0.15.8 | Δ gzip, bytes |
| --- | ---: | ---: | ---: |
| `./overlays` | 97.0 / 38.3 | 98.6 / 38.9 | +627 |
| `./guides` | 11.8 / 5.1 | 12.6 / 5.4 | +306 |
| `./view` | 10.9 / 4.6 | 11.0 / 4.6 | +51 |
| `/overlays drawRegions` | 32.3 / 13.1 | 33.2 / 13.5 | +322 |
| `/overlays drawRegions`, frames (the three probes) | 32.4–35.8 / 13.2–14.4 | 33.3–36.7 / 13.5–14.7 | +319 … +338 |
| `/overlays createRegionPainter` | 58.4 / 23.6 | 59.5 / 24.0 | +392 |
| `/overlays drawPlaneRegions` | 9.0 / 4.0 | 9.0 / 4.0 | −29 |
| `/guides graticuleLabels` | 2.4 / 1.3 | 2.8 / 1.5 | +169 |

The culling by the canvas lives in regions.ts; what `drawPlaneRegions` shares with `drawRegions` only asks the sphere's
part for what d3 is given and what a label point is worked out from, so a page that draws only plane frames is 45 bytes
smaller than in 0.15.7. tests/unit/shaking-0158-view-labels.spec.mjs bundles the built package and checks that
`drawPlaneRegions` (alone and with `warmPlaneRegionPaths` and `planeFrameProjection`), `placeMapLabels` (from
`/overlays` and `/view`), `viewGeometry`, `graticule` with `graticuleText`, and `scaleBar` are no larger than in 0.15.7
and carry none of the new code, and that `graticuleLabels` carries none of `graticuleLabelBoxes`. `graticuleLabels`
itself is 418 bytes larger (169 gzip) for everyone who imports it: `extent` and `avoid` are options of it.

## What sites can remove

- A site that set `clipExtent` on a world map only so that `drawRegions` or the painter would cull can drop it (the
  culling now follows the canvas); one that kept it for other reasons loses nothing.
- A site that worked out by hand which regions lie on the canvas before calling `drawRegions` on a zoomed world map, or
  passed a hand-made subset layer, can pass the whole layer.
- A site that dropped graticule labels off the canvas itself, or looked for the partner of a seam label to give it a
  side, can pass `extent`.
- A site that kept graticule labels from covering region or place labels by its own overlap test can pass `avoid` with
  `mapLabelBoxes` or the painter's keep-outs, or `graticuleLabelBoxes` the other way.

</details>
