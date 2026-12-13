# 区分工具按下与文字命中

[当前指南 · 编辑、世界包与模拟](guides/world.md) · [手册](README.md)

按下时记录指针归属。经纬网文字参与避让时使用实际字体量出的包围盒。

**验收方法**　在文字边缘点击和拖动，检查地图平移与顶点编辑不会同时发生。

## 相关入口

[`./editor`](guides/world.md#editor) · [`./labels`](guides/interaction.md#labels) · [`./guides`](guides/map.md#guides)

<details>
<summary>历史资料 · edit-labels (0.15.5): what a press did, and graticule labels kept apart by their boxes</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Issues #23 and #38. Branch `lib-edit-labels` from `next` at fb961e9 (0.15.4).

## #23 `VectorEditor.pointerDown` returns what the press did

`pointerDown(pixel, projection)` returned nothing; it now returns a `PointerDownResult`:

```ts
interface PointerDownResult {
  action: 'drag-vertex' | 'insert-vertex' | 'drag-feature' | 'select' | 'deselect' | 'add' | 'finish' | 'pending' | 'none'
  dragging: boolean        // the press grabbed something that follows the pointer until pointerUp/pointerCancel
  hit: PickResult | null   // what the select tool picked (pickFeature with the editor's tolerance and surface)
}
```

A host that pans the map on drag pans only when `dragging` is false, and no longer needs to call `pickFeature`
before `pointerDown` (Azeroth does, `docs/editor-api.md`). `drag-vertex`: a vertex or a point; `insert-vertex`: an
edge of the selected feature; `drag-feature`: an edge of another feature or the inside of a polygon; `select`: a
feature picked with no position under the pointer to drag from; `deselect`: nothing; `add` / `finish` / `none`: the
draw tools; `pending`: a draw tool under `addOn: 'click'`, decided on release. Callers that ignore the result are
unaffected: the editor does what it did, with one fix below.

**Fix: a still click moves nothing.** In 0.15.4 `pointerUp` moved the drag to where the pointer was let go before
ending it, even when it had not moved. On a vertex that is a move to (nearly) where it was; on an edge it moved the
whole feature from the place on the edge (snapped along the great circle) to the place under the pointer, 0.07° for
a line at 20°S on Mercator zoom 2 in the test, and either way left a step in the history. A drag now moves nothing
until the pointer leaves the pixel it was pressed at; a move of one pixel still moves. Pressing an edge of the
selected feature still inserts a vertex (one history step) as before.

Evidence: `tests/unit/editing-pointer-0155.spec.mjs` (11 tests): vertex, point, polygon inside, edge of another
feature, edge of the selected feature (insert, undo), nothing, off the map, plane surface, point/line/polygon tools,
`addOn: 'click'`; press-and-release without moving (no step, features the same object), one pixel of movement (one
step). `editing.spec.mjs` and `editing-plane.spec.mjs` pass unchanged.

## #38 `graticuleLabels`: boxes, paired spacing and both edges of the seam

Three new options of `GraticuleLabelOptions`, each needing `projection`:

- `measure(text, label) => [width, height]` or `[width, height, dx, dy]`: the label's text box in pixels, centred on
  the projected anchor, or `dx` across and `dy` down from it. Labels are then left out when their boxes overlap, or
  lie closer than `minSpacingPx` (default 0) across and down, to the box of a label kept before. Roundest values
  first, as in 0.15.4. Called once per label the projection puts somewhere.
- `minSpacingPx: [x, y]`: without `measure`, two anchors crowd when they lie less than x apart across *and* less
  than y apart down; with `measure`, the least gap between boxes across and down. A number keeps 0.15.4's Euclidean
  distance between anchors when there is no `measure`.
- `seamLabels: 'both'`: a meridian whose anchor lies on the map's seam (±180° on an unrotated world map, 150°W on one
  centred at 30°E) is labelled on both edges. A meridian is on the seam when moving its anchor 1e-6° east or west
  puts it more than half a pixel away. The second label has the same value and text and follows the first; its
  position is the value ∓ 360° (`[180, lat]` for -180°), or, where d3's rounding at ±π tips that back to the first
  edge (rotated maps), the anchor moved by 1e-6°. Globes and other maps without a seam get nothing added.

Without these options the result is 0.15.4's to the byte: `tests/unit/graticule-labels-0155.spec.mjs` compares the
JSON of 120 calls against the 0.15.4 function (`tests/unit/fixtures/graticule-0154.ts`, copied from fb961e9): four
graticules (30°, 10°, a 15°×5° box, a box across the antimeridian), three maps at zoom 0.5, 1 and 2, five spacings,
with and without Stellaris's label latitude and longitude. The old `guides-labels.spec.mjs` passes unchanged.

### Stellaris's labels before and after

Stellaris labels its surface maps every 30°, meridians on the equator and parallels on the prime meridian, in 9 px
text drawn at the anchor + (2, 2) (`GalaxyCanvas.tsx`). Its note says `minSpacingPx` was tried and dropped because at
rest it left "180°, 90°W, 0°, 90°E and a lone 150°E" and dropped 30°N/S on the plate map. The table counts the label
boxes on the canvas and the pairs of them that overlap (`boxes / overlapping pairs`), with text 5.5 px a character
and 9 px high; the globe is centred at 20°E 10°N and hides its far side. `bun tests/unit/graticule-labels-table.mjs`
prints it. The measure is `text => [w, 9, 2 + w / 2, 2 + 9 / 2]`, the box as Stellaris draws it.

| map | canvas | zoom | all (0.15.4) | minSpacingPx 30 (0.15.4) | minSpacingPx 120 (0.15.4) | measure (0.15.5) | measure + seamLabels both |
|---|---|---|---|---|---|---|---|
| equirectangular | desktop 1200×700 | 0.5 | 17 / 1 | 16 / 0 | 4 / 0 | 16 / 0 | 17 / 0 |
| equirectangular | desktop 1200×700 | 1 | 17 / 1 | 16 / 0 | 7 / 0 | 16 / 0 | 16 / 0 |
| equirectangular | desktop 1200×700 | 2 | 9 / 1 | 8 / 0 | 8 / 0 | 8 / 0 | 8 / 0 |
| equirectangular | phone 390×600 | 0.5 | 17 / 12 | 7 / 0 | 2 / 0 | 10 / 0 | 10 / 0 |
| equirectangular | phone 390×600 | 1 | 17 / 1 | 16 / 0 | 3 / 0 | 16 / 0 | 16 / 0 |
| equirectangular | phone 390×600 | 2 | 11 / 1 | 10 / 0 | 4 / 0 | 10 / 0 | 10 / 0 |
| orthographic | desktop 1200×700 | 0.5 | 11 / 1 | 10 / 0 | 4 / 0 | 10 / 0 | 10 / 0 |
| orthographic | desktop 1200×700 | 1 | 11 / 1 | 10 / 0 | 7 / 0 | 10 / 0 | 10 / 0 |
| orthographic | desktop 1200×700 | 2 | 6 / 1 | 5 / 0 | 5 / 0 | 5 / 0 | 5 / 0 |
| orthographic | phone 390×600 | 0.5 | 11 / 2 | 8 / 0 | 2 / 0 | 9 / 0 | 9 / 0 |
| orthographic | phone 390×600 | 1 | 11 / 1 | 10 / 0 | 5 / 0 | 10 / 0 | 10 / 0 |
| orthographic | phone 390×600 | 2 | 6 / 1 | 5 / 0 | 5 / 0 | 5 / 0 | 5 / 0 |
| mollweide | desktop 1200×700 | 0.5 | 17 / 1 | 16 / 0 | 4 / 0 | 16 / 0 | 17 / 0 |
| mollweide | desktop 1200×700 | 1 | 17 / 1 | 16 / 0 | 7 / 0 | 16 / 0 | 16 / 0 |
| mollweide | desktop 1200×700 | 2 | 9 / 1 | 8 / 0 | 8 / 0 | 8 / 0 | 8 / 0 |
| mollweide | phone 390×600 | 0.5 | 17 / 12 | 7 / 0 | 2 / 0 | 10 / 0 | 10 / 0 |
| mollweide | phone 390×600 | 1 | 17 / 1 | 16 / 0 | 3 / 0 | 16 / 0 | 16 / 0 |
| mollweide | phone 390×600 | 2 | 11 / 1 | 10 / 0 | 4 / 0 | 10 / 0 | 10 / 0 |

- 0.15.4 without spacing overlaps everywhere at least once: the prime meridian's "0°" and the equator's "0°" share
  an anchor (Stellaris filters the equator's label out); a phone at zoom 0.5 overlaps 12 pairs on the flat maps.
- `minSpacingPx: 120` reproduces Stellaris's note (spec: `180°, 90°W, 0°, 90°E, 150°E`); 30 leaves out labels whose
  anchors are near but whose boxes are not (a phone at 0.5: 7 kept, 10 fit).
- `measure` keeps every label whose box fits: no overlaps in any of the 18 views, and the spec checks for each view
  at zoom 1 and 2 that each label left out overlaps a kept one.
- `seamLabels: 'both'` on the flat maps at 0.5 adds 180° on the right edge (17). At zoom 1 that box starts at
  x = 1202, outside a 1200 px canvas, so it is not counted: the page places the text of the right edge's label to
  the left of its anchor (the label's position is `[180, 0]`, which `measure` and the page can see).

### Tests

`tests/unit/graticule-labels-0155.spec.mjs` (12 tests): byte equality with 0.15.4; boxes worked by hand (touching
boxes kept, `minSpacingPx` as a gap, offsets that put boxes in two rows); paired spacing; RangeErrors; labels the
projection puts nowhere are kept and not measured; the lines are not changed; seam labels on an unrotated and a
rotated equirectangular map and none on a globe; Stellaris's lone 150°E now has 180° beside it; no overlap on the
three maps at two zooms.

## Sizes

`bun tools/perf/entry-sizes.mjs` on this branch's `dist` against 0.15.4's (`bun run build:lib` at fb961e9), kB
minified / gzip, Δ gzip in bytes; every other entry and probe within 3 bytes.

| Entry or import | 0.15.4 | 0.15.5 edit-labels | Δ gzip | `--d3` 0.15.4 | `--d3` edit-labels | Δ gzip |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `./guides` | 9.2 / 4.0 | 10.0 / 4.4 | +357 | 21.1 / 8.7 | 21.9 / 9.0 | +350 |
| `./editor` | 29.5 / 10.8 | 29.9 / 10.9 | +128 | 43.1 / 15.7 | 43.5 / 15.9 | +132 |
| `./react/editor` | 20.2 / 7.2 | 20.6 / 7.4 | +135 | 33.9 / 12.2 | 34.3 / 12.4 | +141 |
| `/editor VectorEditor` | 19.8 / 7.1 | 20.2 / 7.2 | +133 | 33.5 / 12.1 | 33.9 / 12.2 | +140 |
| `/editor createEditState, execute, undo, redo` | 7.8 / 2.8 | 7.8 / 2.8 | 0 | 19.8 / 7.4 | 19.8 / 7.4 | 0 |

Imports that do not use the new code are unchanged (Bun, minified bytes / gzip, 0.15.4 → this branch):
`/guides graticule` 1102/626 → 1102/627, `graticule, graticuleText` 1262/705 → 1262/705, `terminator,
nightHemisphere` 500/341 → 500/341, `scaleBar` 1182/682 → 1182/682; `/editor createEditState, execute, undo, redo`
7786/2824 → 7786/2824, `pickFeature, snapPointer` 4856/2135 → 4856/2135. `graticuleLabels` alone grows 907/589 →
1665/958. `tests/unit/shaking-0155-edit-labels.spec.mjs` holds the unchanged ones at their 0.15.4 bytes and checks
they carry none of the new code.

## For the sites

- Azeroth (and any host calling `pickFeature` before `pointerDown` to decide on panning): use
  `editor.pointerDown(...).dragging` and drop the `pickFeature` call.
- Stellaris: `graticuleLabels(lines, {meridianLatitude: 0, parallelLongitude: 0, projection, measure, seamLabels:
  'both'})` per view, with `measure = text => {const w = ctx.measureText(text).width; return [w, 9, 2 + w / 2, 6.5]}`,
  can replace the phone rule "every other meridian" in `GalaxyCanvas.tsx`; the right edge's 180° wants its text to the
  left of the anchor.

</details>
