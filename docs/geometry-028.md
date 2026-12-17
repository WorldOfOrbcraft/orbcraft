# geometry-028: preview detail on the sphere, view culling in `drawVectors`

Two changes on the zoom and drag path of the canvas renderers.

## 1. Preview detail measured against great-circle arcs

`mapDisplayDetail` (used by `drawVectors` and `paintMapGeometry` while the map moves) simplified each line with
Douglas–Peucker in planar degrees: a dropped point was measured from the straight segment, in the longitude/latitude
plane, between the points kept around it. d3 joins those points with the shorter great-circle arc, not with that
segment, so:

- a parallel collapsed to a great circle that bows toward the pole: the parallel at 60°N from −170° to 170°
  became the two points `[-170, 60]` and `[170, 60]`, which d3 draws as a 20° arc across the antimeridian;
- a line running more than 180° of longitude became its ends, joined the short way round;
- long east-west routes bowed by several degrees at every zoom level.

At the end of a gesture the full source came back, so these lines jumped between two shapes on every drag.

`./geometry/simplify` now has `sphericalDouglasPeuckerWeights(points, options)` and
`sphericalDouglasPeucker(points, tolerance, options)`. They take the same options as `douglasPeuckerWeights` and
`douglasPeucker`, keep the same split order, and give weights that `maskOfWeights` thresholds at a tolerance in
degrees. The difference is the measure. A point is measured from the great-circle arc that replaces it (or from the
nearer end, when its foot is not on the shorter arc). The offset is counted in degrees of latitude north-south and in
degrees of longitude east-west at the point. That is the local measure of the old planar version, so short runs weigh
almost exactly as before. The east-west secant is capped at 100, about 89.4° of latitude.

`mapDisplayDetail` uses the new measure. Seam vertices (|lon| ≥ 179.999), holes, the small-island rule and the ring
flip guard are unchanged. Source geometry is never modified, and levels stay cached per source object.

```ts
import {sphericalDouglasPeuckerWeights, maskOfWeights, keptPoints} from '@dajiaohuang/orbcraft/geometry/simplify'
const weights = sphericalDouglasPeuckerWeights(line)              // once per line
const preview = keptPoints(line, maskOfWeights(weights, 0.35))    // per zoom level, tolerance in degrees
```

Use the planar functions for points that are already projected, such as screen coordinates or a plane map. Use the
spherical ones for longitude and latitude that d3 will draw on a sphere.

### Numbers (`bun tools/perf/geometry-028.ts`, medians, ms)

"Worst" is the largest distance, in degrees of arc, of a dropped point from the great-circle edge d3 draws in its
place. It is measured by `tools/perf/geometry-028-arc.ts`, which does not use the library code.

| data | measure | weigh once | z0 kept / worst (tol 1.406°) | z4 kept / worst (tol 0.088°) |
|---|---|---|---|---|
| coast walks, 250k pts | planar 0.27 | 13.4 | 1075 / 1.619° | 9995 / 0.090° |
| | spherical 0.28 | 17.0–18.0 | 1105 / 1.393° | 10158 / 0.088° |
| parallels every 5°, 11.9k pts | planar 0.27 | 6.5 | 66 / **179°** | 66 / **179°** |
| | spherical 0.28 | 0.6–0.8 | 440 / 1.362° | 1556 / 0.087° |
| east-west routes, 32k pts | planar 0.27 | 2.0 | 158 / **143°** | 692 / 1.581° |
| | spherical 0.28 | 2.3–2.6 | 333 / 1.395° | 1277 / 0.088° |

Thresholding at zooms 0 to 8, which is the work of every later preview frame, costs the same as before (about 2 ms
for 250k points). Weighing is done once per source line. The tool also prints `first`, the first call of the
process, before the JIT has compiled the kernel.

### The weighing kernel

The first version of `sphericalDouglasPeuckerWeights` ran the planar search through a measure object, and weighed
the 250k-point coasts in about 26 ms, against 13 ms for the planar measure. It now has a search of its own:

- one table of 4 numbers a point: the unit vector and the square of the secant of latitude (−1 at a pole). With it
  the east and north parts of an offset need no division and no root;
- the pole of each arc is not normalised: the measure of an offset from the arc is a square of a square in that pole,
  so the scan compares values L⁴ times too large and the measure from an end is scaled to match (one division a
  range, not a root and three);
- a point in the lune of the arc is measured at most s² g L² (s the offset, g the squared secant), so a point whose
  bound cannot pass the farthest point found so far is skipped. The bound keeps a relative margin of 10⁻⁶ for
  rounding. A skipped point could not have been chosen, so the split points do not change;
- the stack of pending ranges is an `Int32Array`, and the range's weight is capped in place.

The measure, the seam vertices, the anchors of rings and kept points, the handling of poles, latitudes beyond ±90°,
coincident and opposite ends, and non-finite points are unchanged. Masks from the new kernel equal those from the
first version on coast walks and east-west routes at every tolerance tried (2° to 0.005°). On regular parallels a
few points change: those are exact ties, where rounding picks one of two equally distant points. The kept counts
and the worst error stay the same there. The planar functions are untouched, and their weights are identical bit
for bit.

Alternating fresh processes comparing two implementations of the spherical measure (medians in ms)

| | first version | now |
|---|---|---|
| 250k-pt coasts, first call of the process | 34–37 | 25.5–29 |
| 250k-pt coasts, warm | 25.7–27.2 | 17.3–18.6 |
| parallels, warm, after the coasts | 1.1 | 0.65 |
| east-west routes, warm, after both | 3.1–3.2 | 2.2 |
| `mapDisplayDetail` of a fresh 250k-pt MultiLineString, zooms 0–8, first sweep | 41–44 | 32.5–34 |
| the same, later sweeps (fresh sources) | 33 | 24 |

About 4 ms of the remaining cost is the trigonometry of the table: four `Math.sin`/`Math.cos` calls a point. A
polynomial sine and cosine in degrees, with one shared reduction, was slower than `Math.sin`/`Math.cos` in Bun, so
it was not kept. Points whose coordinates are all integers are held by the engine as arrays of another kind than
those with fractions. A data set that mixes the two makes the table loop leave compiled code a few times before it
is compiled for both, about 0.3 ms once in the benchmark. The first version left compiled code there too (65 exits
in the same run, against 34 now).

## 2. `drawVectors(..., labelLimit, {view})`

`PlanetCanvas` accepts an optional `vectorView` prop. The `@dajiaohuang/orbcraft/canvas` entry exports `drawVectors` and the
`DrawVectorsOptions` type for its optional tenth argument. Its `view` field accepts the same `viewGeometry` function as `PaintMapGeometryOptions.view`
from `@dajiaohuang/orbcraft/overlays`. A page that does not pass it does not load it. Each non-Point feature, after any preview detail, is
given to d3 as `view(projection)` returns it, without the stretches and polygons the view does not show. A feature of
which nothing is drawn is neither painted nor given a hit. The painted paths are otherwise the same (tested on
orthographic, Mercator and Equal Earth at zooms 3 and 7, at rest and in preview).

Without it, d3 resamples, at 0.5 px precision, every line in the visible hemisphere, including the parts outside the
viewport. That cost grows with zoom.

| 250k-pt coast walks, 1200×800 | plain | with view | points written |
|---|---|---|---|
| orthographic z2 at rest | 28.8 | 18.8 | 129663 (same) |
| orthographic z5 at rest | 38.0 | 1.8 | 7720 (same) |
| orthographic z8 at rest | 40.9 | 3.4 | 1152 (same) |
| orthographic z8 preview | 22.0 | 3.1 | 364 (same) |
| Mercator z2 at rest | 29.2 | 29.7 | 252544 (same) |
| Mercator z5 at rest | 31.4 | 3.4 | 12598 (same) |
| Mercator z8 at rest | 47.9 | 1.5 | 1938 (same) |

When most of the world is on screen (Mercator z2), nothing can be culled and the view costs about the same as
without it.

```tsx
import {PlanetCanvas} from '@dajiaohuang/orbcraft/react'
import {viewGeometry} from '@dajiaohuang/orbcraft/overlays'

const map = <PlanetCanvas {...props} vectorView={viewGeometry} />
```

## Limits

- `vectorView` is opt-in. See the [PlanetCanvas drag and hit-test measurements](planet-vector-028.md).
- The measure targets maps whose local scale is close to equirectangular. On Mercator above about 60° north or south,
  the north-south error on screen can exceed one tolerance by up to the secant of the latitude, as it could before.
- `drawVectors` still gives polygons to d3 as their rings run. A polygon wound as RFC 7946 winds it
  (counter-clockwise outline) fills the rest of the globe on a sphere, and the view cannot cull it. `featurePaths`
  and `drawRegions` wind for the sphere. `drawVectors` has not changed on this point.
- Tests: `tests/unit/geometry-028.spec.ts`. Besides the error bound, it checks the kernel against a plain statement
  of the measure (trigonometric east and north at each point, a normalised pole, every point measured, ranges searched
  by recursion). That covers coasts, points at and near the poles, steps of 10⁻⁷°, rings, kept points, `count`,
  latitudes beyond ±90°, and coincident or opposite ends.
