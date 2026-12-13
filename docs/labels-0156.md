# 经纬网文字与选择

[当前指南 · 视口、矢量绘制与标注](guides/interaction.md) · [手册](README.md)

先确定网线和边框交点，再按可用间距筛选文字。

**验收方法**　使用较长的本地化方向词检查四角重叠，并确认文字不会误触编辑工具。

## 相关入口

[`./labels`](guides/interaction.md#labels) · [`./guides`](guides/map.md#guides) · [`./overlays`](guides/interaction.md#overlays)

<details>
<summary>历史资料 · Graticule labels and the select tool in 0.15.6</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Line `labels-0156`, from `next` at ca94858 (0.15.5). Issues #54, #55, the labels of #56, #50 and #52.
Files: `src/guides/graticule.ts`, `src/editor/controller.ts`; tests `tests/unit/graticule-labels-0156.spec.mjs`,
`tests/unit/editing-keep-selection-0156.spec.mjs`, `tests/unit/shaking-0156-labels.spec.mjs`, the 0.15.5 copy
`tests/unit/fixtures/graticule-0155.ts`, and three expectations of `tests/unit/graticule-labels-0155.spec.mjs`
changed for the two changes of behaviour below.

## `graticuleLabels`

### #54: no label where d3 clips the anchor (change of behaviour under `seamLabels: 'both'`)

On an azimuthal map with a clip angle (Stellaris: azimuthal equidistant at 179.999°) d3's `projection(point)` puts the
antipode, 180° on the equator, on the rim, and a point a millionth of a degree beside it off the disc. 0.15.5 took the
jump for a seam and added a second 180° off the disc.

Since 0.15.6, under `seamLabels: 'both'`, an anchor is somewhere only if the projection gives a finite pixel **and**,
when the projection has a `stream` (every d3 projection), that stream keeps the point: d3's clip angle and clip extent
both count. A label whose anchor is nowhere is left out (0.15.5 kept it and let it take no room), and no seam is looked
for from it or towards it. The pixels of the anchors that are shown are the projection's own, as in 0.15.5.

Without `seamLabels: 'both'` nothing changes: there a label the projection puts nowhere is still kept, as documented
since 0.15.4, and the stream is not read.

### #55: boxes that touch crowd (change of behaviour under `measure`); `side`

- With `measure`, two boxes whose gap is exactly 0 (side by side, or one on the other) now crowd: the later is left
  out. 0.15.5 kept both. With `minSpacingPx` the least gap is still `minSpacingPx` (a gap equal to it is enough); the
  change is only for a spacing of 0. Chosen over a default margin of 2 px because it changes only labels that touch to
  the pixel (rare for projected positions: over the 5,040 Evo views Evo's own rule, which lets touching boxes stay,
  and the library keep the same labels; the 216 comparisons with `measure` against 0.15.5 are equal too), where a
  default margin would move every page's result. A page that wants air between
  labels passes `minSpacingPx: [2, 1]` or so (Stellaris: `[4, 1]`).
- Anchors without `measure` (a number or a pair `minSpacingPx`) are judged as in 0.15.5.
- Each of the two labels of a meridian labelled at both edges carries `side: 'left' | 'right'`: the edge it stands at,
  by its anchor's x against its partner's. A page runs its text inwards: `left` from the anchor rightwards
  (`text-anchor: start`), `right` leftwards (`end`). `measure` sees `side`, so the box can follow the text. Other labels
  have no `side` property, so their JSON is 0.15.5's.

### #56: a linear plane frame labels 180° at its right end

A frame drawn by d3's `geoIdentity` (`planeFrameProjection`, an equirectangular author's frame) has no seam: the
nudge finds no jump. Since 0.15.6, under `seamLabels: 'both'`, a ±180° meridian with no seam is labelled again at the
other sign (180° for -180°) when the projection puts that more than half a pixel away and shows it. On a d3 map of
the sphere ±180° are one point, so nothing is added there. On a frame whose extent ends at 180° the copy at -180° lies
off the canvas, where the page drops it as it drops any label off its canvas.

### #50: `order` and `step`

- `order: 'roundest' | 'parallels-first'`. `roundest` (default) is 0.15.5's. `parallels-first`: every parallel
  claims its room before every meridian, each in the order of `lines` (a seam pair's second right after its first).
  This is Evo's rule (`MapGuides.tsx`: parallels first, then meridians, first come first kept).
- `step: [lonDeg, latDeg]`: only meridians whose value is a multiple of the first and parallels whose value is a
  multiple of the second (within 1e-9) get a label; other lines take no room. Needs no projection. Homo builds a stub
  line for each multiple of its zoom's steps; it can pass one `graticule({step: [10, 10]})` and `step` instead.
- The result is still in the order of `lines`.

Proof in `graticule-labels-0156.spec.mjs`:

- **Evo, 5,040 views** (Equal Earth, Natural Earth, Mercator, equirectangular, orthographic, azimuthal equidistant;
  12 centres in longitude × 7 latitudes × 10 zooms; the 30° graticule below zoom 3, the 10° one from 3): Evo's rule,
  simplified (0.15.5's labels with `seamLabels: 'both'`, those on the canvas, parallels then meridians, kept when their
  box of 6 px a character + 4 overlaps none placed; the canvas test sits in the projection the library sees) keeps
  exactly the labels that `graticuleLabels({order: 'parallels-first', seamLabels: 'both', measure})` keeps. Evo gives
  the edge box only to the second of a pair; the test's `measure` does the same from `side` and the position.
- **Homo, 1,620 views** (Equal Earth, orthographic, Mercator; 3 zooms, 12 × 5 centres, 5 step pairs): Homo's stub
  lines and `graticule({step: [10, 10]})` with `step` give the same labels to the byte, with Homo's `place()` (clip
  angle less half a degree, canvas) and text boxes.

### Without the new options

`graticuleLabels` without `order` and `step` gives 0.15.5's labels to the byte over three graticules, four maps,
three zooms, three rotations and four spacing/measure settings (432 comparisons against the 0.15.5 copy), and under
`seamLabels: 'both'` on maps that clip nothing it gives 0.15.5's labels plus `side` on the pair. The differences are
those named above: #54 (labels nowhere left out under `both`), #55 (touching boxes under `measure`; `side` under
`both`) and #56 (±180° on a linear frame under `both`).

## `VectorEditor`: #52 `keepSelection`

- `new VectorEditor({keepSelection: true})`, or for one press `pointerDown(pixel, projection, {keepSelection: true})`
  (overrides the editor's): a press of the select tool on nothing leaves the selection as it is and reports
  `{action: 'deselect', dragging: false, hit: null}`; no listener hears a change. Default false: the press clears the
  selection as before. Draw tools do not read it. `useVectorEditor` passes its options through, so the React hook has
  it too.

## Sizes

Bundled as `tools/perf/entry-sizes.mjs` does (d3 external), 0.15.5 = ca94858's `build:lib`, bytes minified / gzip:

| Entry or import | 0.15.5 | 0.15.6 line | Δ |
| --- | ---: | ---: | ---: |
| `./guides` | 11,056 / 4,741 | 11,767 / 5,054 | +711 / +313 |
| `/guides graticuleLabels` | 1,667 / 958 | 2,369 / 1,294 | +702 / +336 |
| `./editor` | 29,873 / 10,880 | 29,926 / 10,899 | +53 / +19 |
| `/editor VectorEditor` | 20,206 / 7,195 | 20,259 / 7,217 | +53 / +22 |
| `./react/editor` | 20,593 / 7,353 | 20,646 / 7,378 | +53 / +25 |

Every other entry and probe is the same size. `shaking-0156-labels.spec.mjs` holds `/guides graticule`,
`graticule, graticuleText`, `terminator, nightHemisphere`, `scaleBar`, and `/editor createEditState, execute, undo,
redo` and `pickFeature, snapPointer` to their 0.15.5 bytes and proves they carry none of the new code.

## For the sites

- **Stellaris**: the `anchor` wrapper that tests the clip angle by hand (`surfaceProjections.ts`) can go: pass the d3
  projection. The `label.position[0] > label.value` guess of the right edge becomes `label.side === 'right'`. The
  authored plane frame now gets 180° at both ends.
- **Evo**: the `seam` set and the `pixel[0] < width / 2` edge guess become `label.side`; the parallels-first loop and
  its box test become `order: 'parallels-first'` with `measure` (the hand loop may stay if it prefers; the result is the
  same). Using `side` on both labels of the pair, not only the second as now, would also run the left edge's first 180°
  inwards.
- **Homo**: `linesAt()` and its cache become one `graticule({step: [10, 10]})` and `step: [meridianStep, parallelStep]`.
- **Azeroth**: the line that restores the selection after an empty press becomes `keepSelection: true`.

</details>
