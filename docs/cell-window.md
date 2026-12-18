# Cutting a window from a global cell lattice

`src/terrain/cellWindow.ts` cuts a longitude/latitude window out of a global raster of cells and, when the window holds more cells than a budget, reduces it without averaging. It is pure arithmetic with no DOM, no data source and no application type, and imports only `src/core/angles`. A page can say what an export will cover, a worker can read the cells, and a test can check both against one definition. It came from Evo's PaleoDEM relief export (0.28.0). Orbcraft's paleo atlas export (`src/paleo/export.ts`) uses the same selection. Consumers import it from the dedicated subpath:

```ts
import {cropCells, normalizeRange, spanExtent, visibleGeographicWindow} from '@dajiaohuang/orbcraft/terrain/cell-window'

// A typed range across the antimeridian: 170°E to 170°W is 20° wide.
const typed = normalizeRange(170, -10, -170, 30)           // {ok: true, bounds: [170, -10, 190, 30]}
// Or the box a projected viewport shows (any projector: null where hidden or clipped).
const shown = visibleGeographicWindow((lon, lat) => projection([lon, lat]), {width, height}, 1)

const cut = cropCells({width: 1200, height: 600, values: elevations}, typed.ok ? typed.bounds : shown!.bounds)
reliefSvg({width: cut.width, height: cut.height, bounds: cut.bounds, heights: cut.heights}, options)
const source = spanExtent(elevations, 1200, cut)           // extremes of every source cell, not only the drawn ones
```

## Lattice and windows

A lattice is `columns` × `rows` cells covering [-180, 180] × [-90, 90]. It is stored row-major with the north row first, and each value stands for its cell's centre. Longitude is east-positive and latitude north-positive, both in degrees. Bounds are `[west, south, east, north]`. East may exceed 180 for a window across the antimeridian, provided east − west ≤ 360.

| Function | Result |
|---|---|
| `normalizeRange(w, s, e, n)` | West wrapped to [-180, 180). An east that is not east of west crosses the antimeridian. A span of 360° or more becomes the whole circle from -180. Errors: `not-finite`, `latitude-range`, `latitude-order`, `longitude-empty`. |
| `visibleGeographicWindow(project, viewport, stepDeg = 1)` | The bounding box of what a viewport shows under any projection. The widest empty longitude gap is left out, the box grows by one lattice step per side, and a visible pole spans all longitudes. Returns `null` when nothing is visible. An oblique view does not fill its box. |
| `snapWindow(columns, rows, range, {minCells = 4, maxCells = 1.2e6})` | Snaps the window outward to whole cell edges, then widens it to `minCells` per side, symmetrically where it can. Latitude stops at the poles and longitude wraps. Beyond `maxCells` it also chooses the output cells. It reads no values and throws `RangeError` on an unnormalised range. |
| `cropCells(raster, range, options)` | `snapWindow` plus the selected values, copied into a new array of the raster's own typed-array kind. `Int16Array` metres stay `Int16Array`, and a plain array gives `Float64Array`. |
| `fitCells(count, depth, maxCells)` | The output shape: unchanged when it fits. Otherwise the largest width × height ≤ `maxCells`, with about the same source cells per output cell on both axes, at least 1 and never more than the source. |
| `centreIndices(first, count, out, period?)` | For each output cell, the source cell holding its centre: `first + ⌊(i + ½)·count/out⌋`. It uses exact integer arithmetic and wraps by `period`. |
| `pickCells(values, columns, sourceColumns, sourceRows)` | The values at those rows and columns. The input is only read. |
| `spanExtent(values, columns, span, noData?)` | Minimum, maximum and missing count over every source cell of the span, including the cells a reduction skipped. |

`CellSnap` reports the following:

- the source span (`first` in [0, columns), `count`, `top` and `depth`)
- the output `width` × `height`
- `stride`, the source cells per output cell on each axis, which is fractional when the window does not divide evenly; `step` is the larger of the two
- `sampled`, `widened`, the snapped `bounds`, `sourceCellDeg`, `outputCellDeg` and `wraps`
- `sourceColumns` and `sourceRows`, the exact source cell each output column and row reads
- `edges.west` and `edges.east`, true when the output reads the lattice's 180°W or 180°E column; a caller whose lattice comes from a node grid can then disclose a non-periodic seam

## Reduction under a budget

The output cells always tile the full snapped window, so no strip is dropped from the right or the south to make the shape divide evenly. Each output cell takes the value of the single source cell that holds its centre. Nothing is averaged. A one-cell sill or ridge is either drawn at its true height or not drawn, and a neighbouring basin never lowers it. Because the drawn values can omit such extremes, use `spanExtent` to state the window's source range beside the drawn range.

`fitCells` guarantees width × height ≤ `maxCells` for any budget, including odd budgets and budgets below 1 (treated as 1). A 1 × N meridian strip stays one cell wide and an N × 1 band stays one cell tall. When the stride is a whole number the selection is the familiar every-n-th cell from offset ⌊n/2⌋. A fractional stride is reported as fractional, and a caller describing the export should state it as given rather than round it to a whole step.

## Limits

- The lattice must be global: whole circle, pole to pole. For a regional raster, use `fitCells`, `centreIndices` and `pickCells` directly over its own extent, as `src/paleo/export.ts` does. Those three never wrap without a `period`.
- Snapping uses a 1e-9 cell tolerance, so a typed edge within a billionth of a cell of a lattice edge counts as on it.
- `visibleGeographicWindow` samples on a lattice of `stepDeg`. A feature narrower than one step between two visible samples can fall outside the box before the one-step margin is added. Pass a smaller step for very close views.
- Selection is nearest-cell, not resampling. A value stands for its source cell's centre, which lies up to half a source cell from the output cell's centre.

Run the unit tests with `rtk bun test ./tests/unit/cell-window.spec.ts`. They cover ranges, visible boxes, the antimeridian and poles, budgets, strips, sills, the atlas export and a 0.1° global timing.
