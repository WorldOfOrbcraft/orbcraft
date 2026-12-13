# 分层绘制与文字

[当前指南 · 视口、矢量绘制与标注](guides/interaction.md) · [手册](README.md)

先画稳定底图和区域，再更新选择、悬停和文字。共享边只描一次。

**验收方法**　移动鼠标时检查底图是否被重复栅格化。改变相机后核对文字位置。

## 相关入口

[`./overlays`](guides/interaction.md#overlays) · [`./canvas`](guides/interaction.md#canvas) · [`./labels`](guides/interaction.md#labels)

<details>
<summary>历史资料 · Drawing and labels, finished (0.18.0, lib-render-0180)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Line `lib-render-0180`, from `next` at fd2e73c (the five 0.17 lines merged). It finishes what 0.17.0 left open in
drawing and labels (docs/geometry-0170.md "Not done here", docs/labels-0170.md "Not done, and why") and checks
backlog #8, #10, #11, #14 and #16 against the code. Requests from several sites became four general capabilities:

| Capability | Asked by | Where |
|---|---|---|
| The painters read rings round a pole themselves | geometry-0170, dune #1, serina #111, scp #78 | `woundForSphere(g, polar)`, `polar` on `drawRegions`, `warmRegionPaths`, `createRegionPainter`, `featurePaths` |
| The region painter hands its labels to a layout | labels-0170, toril #4, Stellaris #57, #76/#110/#113 | `RegionPaintStyle.labelLayout` |
| Labels of several boxes: text along curves and turned text | labels-0170 | `LabelRequest.parts`, `curvedLabelCandidates`, `glyphAdvances`, `drawGlyphs` (`./labels`) |
| Graticule requests: both sides of a seam, spacing per label | labels-0170, #16, #38, #54, #55 | `graticuleLabelRequests({seamLabels, minSpacingPx})`, `LabelRequest.gap` |

And `./raster`: what a Worker draws with all this, it can now send back the boxes of its labels with the frame.

No entry was added; `package.json` exports and `tests/browser/package.spec.mjs` are unchanged.

## What next already had (#8, #10, #11, #14)

- **#10** (paths of any feature, warmed ahead, as Path2D, pixel for pixel the same as drawing): `featurePaths` and
  `warmFeaturePaths` (`./overlays`, 2b075ff, 0.15.x; 400 Chromium drawings over 5 projections identical pixel for
  pixel; `mapPath` typed for `digits(null)`).
- **#14** (`createViewRaster` `prepare`): eb5d172, `prepare(projection, paint, {width, height, transform, key})`
  (`src/overlays/viewRaster.ts`), pixel-identical to a painted draw in Chromium.
- **#11** (long lines on azimuthal maps without a hemisphere circle): 0.15.5, `capChordFree` and `runGone`
  (docs/frames-more-0155.md, "Long lines on azimuthal maps without a hemisphere circle").
- **#8** (drawPlaneRegions and drawRegions bundled apart repeat code): 03080bf, 0.15.5, moved the shared drawing into
  `regionDraw.ts`. Measured again now: `drawRegions` alone 34,984 / 14,371 B, with `drawPlaneRegions` 35,055 / 14,386 B
  (min / gzip): 15 B gzip for the second name, nothing written twice. Before this line the two were 22 B apart.
- **#16** (`minSpacingPx`): `graticuleLabels` has had it since 0.15.4; what was missing was the same in the engine's
  graticule requests, added below.

## 1. Rings round a pole in the painters (`polar`)

0.17.0 found that the painters' planar winding fills 57 of 96 polar polygons wrongly (caps north and south and
equatorial bands, written as d3 reads them), and left the fix to `splitLayerAtAntimeridian` beforehand. The painters
now tell a ring that winds once round the pole axis (it travels ±360° of longitude, steps across ±180° taken the
short way) and read the polygon by its figure on the sphere:

```ts
drawRegions(ctx, projection, layer)                    // polar: 'nearer' by default
createRegionPainter(layer, {polar: 'd3'})              // caps larger than a hemisphere, wound as d3 reads them
featurePaths(projection, {polar: false})               // 0.17.0's reading
woundForSphere(geometry, 'nearer' | 'd3' | false)
```

- `nearer` (default): one ring round a pole bounds the cap round the nearer pole (the smaller cap, measured on the
  sphere), two bound the band between them, whichever way they run: the reading of `rewindForD3`, `ringWinding` and
  `windForSphere` (0.17.0). Done by `windPolar` in `regions.ts`, a compact copy of `windPolygonForD3`'s rule (taking
  that function from `/geodesy` cost 556 B gzip on `woundForSphere`, the copy 372).
- `d3`: such rings as they run, the cap on their right, so a polar region reaching past the equator stays one: the
  reading of `splitAtAntimeridian(…, {caps: 'd3'})`.
- `false`: by their planar turn, as before; the switch to turn it off.
- Rings that do not wind round a pole are wound exactly as before in every mode (same arrays, same output).
- A layer already split at the antimeridian is read as before: `splitAtAntimeridian` closes a cut cap along the pole
  with a step from 180° to -180° (or back) at latitude ±90°, which is taken as the 360° it is written as, so the cut
  ring is a figure of the plane (test: every split case gives `woundForSphere(split)` equal to `woundForSphere(split,
  false)`).
- Each reading keeps its own paths (`drawRegions`' cache key, `featurePaths`' key), so a page that draws one layer
  two ways gets both right.

Evidence, `tests/unit/render-polar-0180.spec.mjs`, on geometry-0170's 96 polygons:

- `woundForSphere`: 0 of 96 wrong (by `geoArea`), 57 with `polar: false`; every polygon reversed reads the same;
  a polygon wound for d3 comes back as the same object.
- `drawRegions` and `createRegionPainter`, unsplit, under orthographic (turned), Equal Earth and Mollweide: each of
  the 288 fills covers the area of d3's own path of the source within 0.2% (the painter's culling included).
  With `polar: false`, 33 of the 96 are wrong under Equal Earth alone.
- `polar: 'd3'`: 256 rings at ±20° and ±60°, both directions: d3's area exactly; a cap from 20°S northwards is drawn
  as d3 draws it (more than half the map), while the default draws the smaller southern cap.
- `featurePaths`: the same 96 reversed draw d3's area; `polar: 'd3'` is a separate path.
- The test of 0.17.0 that counted the painters' old misreadings (`geometry-0170.spec.mjs`, #108) now counts them
  with `polar: false`, which is that reading.

Cost (`tools/perf/render-0180.mjs`, medians, ms):

| What | Scale | Before | After |
|---|---|---:|---:|
| `woundForSphere`, plain regions | 4,000 × 65 points | 1.64 | 1.06 |
| `woundForSphere`, polar caps (before: wrong for about half) | 400 × 361 points | 0.57 | 2.61 |
| `splitAtAntimeridian` + `woundForSphere`, the 0.17.0 way to get them right | same | — | 58.49 |
| `drawRegions`, 1,000 plain + 100 polar regions, Equal Earth, cold caches | 1,100 regions | 25.99 | 25.39 |

The extra pass runs only on polygons with a ring round a pole; plain rings pay one addition per point.

## 2. The region painter hands its labels to a layout (`labelLayout`)

`createRegionPainter`'s labels stay its own unless `labelLayout` is given. With it, the painter makes a request for
each label that has a place (as `./labels`' `LabelRequest`: kind `region`, the box of its text centred on the
region's label point as the one candidate, the region's room in pixels as `priority`, `{region, text}` as `data`)
and calls `labelLayout(requests, {keepOut, width?, height?})` once per draw; it draws those of the returned labels
that are its own requests, where they were put, and appends their boxes to `labelBoxes`. `layoutLabels` has exactly
that shape, so region and point labels share one collision set:

```ts
painter.draw(ctx, projection, {label, labelLayout: (regions, options) => {
  const placed = layoutLabels([...regions, ...pointRequests], {...options, order: REGIONS_FIRST})
  drawPointLabels(placed.filter(p => p.request.kind === 'point'))
  return placed
}})
```

Extension point: any function of that shape (add candidates to the requests, re-rank them, a solver of one's own).
The painter imports nothing of `./labels`.

Evidence (`tests/unit/labels-0180.spec.mjs`): with `layoutLabels` at gap 0 and no canvas, 196 regions place exactly
the labels, at exactly the places and with the same `labelBoxes`, as the painter's own placement; with 120 point
labels in the same layout no label meets another (gap 2), `REGIONS_FIRST` keeps more region labels and `POINTS_FIRST`
more point labels; `labelKeepOut` reaches the layout and a canvas from 0, 0 gives it its size.

| Painter draw with labels, 1,600 regions, plane frame | ms |
|---|---:|
| own placement, before / after | 1.42 / 1.45 |
| through `layoutLabels` | 1.28 |
| through `layoutLabels` with 2,000 point labels in one set | 1.76 |

`drawRegions` (the simpler function) still writes labels at each region's centroid without collision.

## 3. Labels of several boxes, text along curves (`./labels`)

`LabelRequest.parts(candidate)` gives the boxes a candidate covers (`[l, t, r, b, ...]`). The layout tests each
against the canvas and the index, grown by the gap, and keeps each in place; `PlacedLabel.box` is the box round them.
The index sees only upright boxes, so `gridLabelIndex` and any page index serve unchanged (its bytes are the same).

`curvedLabelCandidates(line, advances, height, options)` places glyphs along a line of pixels, each centred on the
line and turned with it, and returns `{candidates, parts, glyphs}` to spread into a request. Options: `spacing`
(between candidates), `offset` (towards the top of the text), `maxTurn` (largest turn between neighbouring glyphs,
default π/6: sharper bends are passed over), `upright` (default true: text that would read upside down runs the
other way), `cost`. The middle of the line is cheapest, and straighter stretches. A straight two-point line gives a
turned label. `glyphAdvances(text, measure)` splits a text into glyphs by code point and measures each;
`drawGlyphs(ctx, glyphs, placed)` draws them.

Evidence: glyphs on y = x are on the line at π/4, spaced by their advances; a line drawn right to left reads left
to right (`upright`), and backwards with `upright: false`; `offset` raises the text; no candidate turns more than
`maxTurn` between glyphs; with 60 curved labels on arcs and 60 point labels, no glyph box meets any other label's
box and every glyph is on the canvas less the padding.

| What | Scale | ms |
|---|---|---:|
| `curvedLabelCandidates`, arcs of 81 points, 12 glyphs | 500 labels | 2.91 |
| `layoutLabels`, 500 curved + 2,000 point labels | 2,500 labels | 3.36 |
| `layoutLabels`, 500 upright line labels + 2,000 point labels (0.17.0's way) | 2,500 labels | 2.38 |
| `layoutLabels`, 5,000 point labels × 8 candidates, before / after | 40k candidates | 2.36–2.49 / 2.37–2.75 (three runs) |

## 3 (continued). Graticule requests: seams and spacing

- `seamLabels: 'both'`: a meridian the map shows on either side of its seam gets a request for each side, carrying
  `data.side` (`left`/`right`), its candidates moved in beside the line by half the label and `inset`. A meridian is
  on the seam when moving it a millionth of a degree east and west puts it more than half a pixel apart (as
  `graticuleLabels` judges it). Covers ±180° of an unrotated world map (which had no request at all before: its line
  lies on the canvas's edges), the meridian opposite the centre of a turned map, and ±180° at both ends of a linear
  plane chart. A globe or an azimuthal disc (#54) gets exactly the requests of `one`.
- `minSpacingPx` (#16, #38): a number or `[across, down]`, the requests' new `gap`, the least gap to every label placed
  before (the layout's `gap` otherwise).

Evidence: on a 30° world map `both` adds the two 180° requests, left and right, both placed at the edges, the other
requests equal to `one`'s; the turned map labels -150° on both sides; a linear chart labels ±180° left and right;
globe and disc unchanged; `minSpacingPx: [40, 6]` keeps every pair of placed graticule labels 40 px apart across or
6 px down. Requests without `gap` lay out as before.

| `graticuleLabelRequests`, 10° graticule | Before | After |
|---|---:|---:|
| world map | 2.07 | 1.80 |
| world map, `seamLabels: 'both'` | — | 2.18 |
| globe, `seamLabels: 'both'` | 2.96 | 2.97 |

## 5. The Worker (`./raster`)

The painters and the layout are plain functions with no page state, so the Worker's `draw` uses them as the page
would: `tests/unit/render-raster-0180.spec.mjs` draws, in the Worker of `serveMapRaster`, an unsplit Arctic cap
(the cap, not the rest of the globe) with region labels through `layoutLabels` together with a point label sent in
`params`. `draw` may now return `{hits, labels}`: the label boxes reach the page as `RasterFrame.labels`, plain arrays
of four numbers, to pass as `keepOut` to the page's own layout. A `draw` that returns an array of hits works as before.

## Sizes

`bun tools/perf/entry-sizes.mjs` against `next` at fd2e73c (min / gzip B). Of 203 rows both have, 184 are the same,
`/labels gridLabelIndex` among them. What grows:

| Row | Before | After | Δ gzip | Why |
|---|---:|---:|---:|---|
| `/overlays woundForSphere` | 528 / 326 | 1,288 / 698 | +372 | `windPolar` (item 1) |
| `/overlays drawRegions` | 34,013 / 13,914 | 34,984 / 14,371 | +457 | item 1, the modes' caches |
| `/overlays warmRegionPaths` | 31,987 / 13,004 | 32,975 / 13,455 | +451 | item 1 |
| `/overlays createRegionPainter` | 60,580 / 24,605 | 61,922 / 25,231 | +626 | item 1, `labelLayout` |
| `/overlays featurePaths` | 1,837 / 942 | 2,653 / 1,339 | +397 | item 1 |
| `/overlays drawPlaneRegions` | 9,002 / 4,020 | 9,010 / 4,025 | +5 | the cache key's reading |
| `/labels layoutLabels` | 2,443 / 1,268 | 3,013 / 1,550 | +282 | `parts`, `gap` |
| `/labels graticuleLabelRequests` | 2,938 / 1,587 | 3,468 / 1,874 | +287 | `seamLabels`, `minSpacingPx` |
| `/labels curvedLabelCandidates, glyphAdvances, drawGlyphs` | — | 1,962 / 1,060 | new | item 3 |
| `/raster createMapRaster` | 1,988 / 1,023 | 2,004 / 1,029 | +6 | `labels` |
| `/raster/worker serveMapRaster` | 5,721 / 2,644 | 5,820 / 2,704 | +60 | `{hits, labels}` |
| `./overlays` (`export *`) | 104,048 / 41,253 | 105,645 / 41,949 | +696 | the above |
| `./labels` (`export *`) | 13,798 / 6,271 | 16,890 / 7,698 | +1,427 | the above |

The `drawRegions, frames: …` rows grow as `drawRegions` does (+438 to +450). `tests/unit/shaking-0180-render.spec.mjs`
proves the separation: `drawPlaneRegions`, `warmPlaneRegionPaths` and `planeFrameProjection` carry no polar reading;
the painters carry nothing of `./labels`; `layoutLabels`, the indexes, `graticuleLabelRequests` and the point and line
generators carry no glyph placement, and the grid index nothing of parts or gaps.

## What sites can drop

- dune-atlas: `src/map/sphere.ts`'s own `featurePaths` and `sphereLayerPainter` (d3 paths for whole-planet fills,
  library-needs #1): `createRegionPainter(layerOnSphere(layer), {polar: 'd3'})` and `featurePaths(projection,
  {polar: 'd3'})` draw its d3-wound layer, polar caps included, without a split (`layerOnSphere` stays: it moves the
  chart onto the sphere).
- Sites that split layers only to get polar fills right (scp-atlas's world-atlas Antarctica, #78) may keep the split
  (it is still right and needed for seams in strokes) or drop it for fills.
- toril-atlas (#4 "shared label budget for region and point labels") and Stellaris (#57): their own box tests between
  region labels and point labels, through `labelLayout` with `layoutLabels`.
- Stellaris (#38/#55): the orphan 150°E at ±180° and spacing by label boxes in the engine's requests.

## Not done

- `drawRegions` labels are not given a layout (no collision there at all; the painter is the function with labels).
- No index of turned boxes: a glyph's upright box is a little larger than the glyph turned (at most √2 for a square
  glyph at 45°), which keeps curved labels a little further apart than they need; exact turned-box tests would need
  a new index, and the grid one would change.
- `graticuleLabels` (`./guides`) is unchanged; its seams and spacing were already there.
- The painters' picking (`regionIndexOf`) and label points still read regions as figures of the plane: a polar cap's
  label point and pick are those of its planar figure.

## Checks

- `bun run check` 0, `bun run build:lib` 0, `bun run test:unit` 0 (1,511 pass, 0 fail). Two tests of 0.17.0 were moved
  with the change: `geometry-0170.spec.mjs` counts the old reading with `polar: false`, and the gzip budget of
  `layoutLabels` alone in `shaking-0170-labels.spec.mjs` is 1,600 B (was 1,500; now 1,554).
- Frame corpus (`bun tests/unit/frame-corpus.mjs 200 <seed> …`, seeds 1–20, sharpness and meridians 0.3): maps 4,000
  views, 31,999 lines, 16,000 polygons, wrong 0; polar 4,000 views, 48,000 polygons, wrong 0; canvas (`drawRegions`)
  4,000 views, 96,000 regions, wrong 0, labels 0.
- `node tools/weakenings.mjs`: all 83 weakenings caught, and the tests pass without one. Two of them (`canvas-off`,
  `painter-off`) name text in `regions.ts` that now passes `polar` to `sphereShapeOf`; their search text in
  `tools/weakenings.mjs` was updated to match (the weakening itself is unchanged).

## Files

New: `src/labels/curved.ts`, `tests/unit/render-polar-0180.spec.mjs`, `tests/unit/labels-0180.spec.mjs`,
`tests/unit/render-raster-0180.spec.mjs`, `tests/unit/shaking-0180-render.spec.mjs`, `tools/perf/render-0180.mjs` and
this file. Changed: `src/overlays/regions.ts`, `src/overlays/regionDraw.ts`, `src/overlays/featurePaths.ts`,
`src/labels/layout.ts`, `src/labels/graticule.ts`, `src/labels/index.ts`, `src/raster/worker.ts`,
`src/raster/protocol.ts`, `src/raster/index.ts`, `tools/perf/entry-sizes.mjs` (six probes), `tools/weakenings.mjs`
(the search text of two weakenings), and
`tests/unit/geometry-0170.spec.mjs` (one line: the old reading counted with `polar: false`) and `tests/unit/shaking-0170-labels.spec.mjs` (the layout budget).

</details>
