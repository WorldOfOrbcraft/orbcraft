# 手势与相机

[当前指南 · 视口、矢量绘制与标注](guides/interaction.md) · [手册](README.md)

先将指针坐标换算到画布局部，再把拖动和缩放交给同一相机。

**验收方法**　在不同 DPR 下用相同 CSS 距离拖动，检查位移和命中容差。

## 相关入口

[`./view/interact`](guides/interaction.md#view-interact) · [`./view`](guides/interaction.md#view)

<details>
<summary>历史资料 · Cameras, gestures and picking (0.17.0, lib-interact-0170)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

From the library backlog (`.local/briefs/2026-12-10/lib-backlog.md`) and the sites' `docs/library-needs.md`:
#107 (paradox: pan, zoom and pinch on a map of a sphere), with #85/#89/#96 (0.16.0's plane camera and `fitCamera`);
#112 and #108 (westeros: `pickLine`; dune: the pixel units of `pickRegion`); #109 (nirn: sea-to-sea borders styled
apart). Branch `lib-interact-0170` from `next` at ad5df2f.

What 0.16.0 already had (checked in the code and `docs/render-0160.md`): `mountMapView` dragged, pinched, wheeled and
took keys, over a map of a sphere or, through `MapViewState.cameras = planeCameras(frame)`, a plane frame; `fitCamera`
and `fitPlaneCamera`. It had no inertia, no animated move, no way to add or leave out a gesture, no camera model for
a map of a sphere to put beside `planeCameras`, no line picking and no per-border pen. Those are this line.

## One camera, any map: `./view/interact`

### Camera models

`CameraModel` (0.16.0, `./view`) is how a camera moves on one kind of map: `project`, `normalize`, `pan`, `zoom`. It
gains three optional members — `fit(bounds, viewport, margin, limits)`, `interpolate(from, to, t)` and `wraps` — and a
second implementation:

- `mapCameras(kind)`: a map of a sphere under a registered projection. `pan` is `panCamera`, `zoom` is `zoomCamera`,
  `fit` is `fitCamera`; `wraps: true`.
- `planeCameras(frame)` (0.16.0) gains `fit` (`fitPlaneCamera`).

Extension point: a model is a plain object. A site's own kind of map (a hex grid with its own zoom steps, a 3D orbit
camera, a map that snaps to tiles) implements the four functions (and `fit`/`interpolate` if it wants them), and the
controller, the gestures and `mountCameraView` drive it unchanged.

### The controller

`createCameraController({model, camera, limits, viewport, onChange, onSettle, onActive, inertia, reducedMotion,
frames})` holds the camera and every way it moves, apart from the DOM and from drawing:

- `jumpTo`, `pan(dx, dy)`, `zoomTo(zoom, anchor)`, `zoomBy(delta, anchor)`: at once, through the model (exact on a
  plane; the point under the pointer stays under it on a sphere, as `panCamera`/`zoomCamera`).
- `animateTo(camera, {durationMs = 400, easing, hop})`: eased (cubic in-out); longitude the shorter way round when the
  model wraps; `hop` raises the zoom in the middle for a long flight. Resolves true on arrival, false when anything
  else moved the camera first. `animateZoom(delta, anchor)` keeps the anchored point exactly in place at every frame
  (not only at the end). `fit(bounds, {margin, durationMs?})` jumps, or animates when given a duration.
- Inertia: a gesture calls `beginGesture()`, `drag(dx, dy, time)` per step and `endGesture(fling, time)`. The speed
  of the last 100 ms (`sampleMs`) continues and falls as e^(−t/τ), τ = 325 ms (`timeConstantMs`); no fling when the
  pointer held still 60 ms before the end (`stillMs`), after a pinch, or with `inertia: false`; it stops at the edge
  of a plane extent. The samples are a fixed `Float64Array` ring: a drag step allocates nothing but the model's camera.
- `prefers-reduced-motion: reduce` turns every transition into a jump (`reducedMotion` overrides the query).
- `onChange(camera, source)` says why: `'api' | 'gesture' | 'animation' | 'inertia'`; `onSettle` when the camera comes
  to rest (load data, write the URL); `onActive` when a gesture or motion begins and when all end (draw cheaper frames).
- Time comes from a `FrameScheduler` (`requestAnimationFrame` by default), so tests drive it frame by frame.
- `setModel(model, camera?, limits?)` switches the projection; `setLimits`.

### Gestures

`attachGestures(input, controller, gestures = defaultGestures(), {host, onInput})` keeps the pointers that are down
(positions updated in place, no array per event), the travel and whether a pinch happened, and hands every event to
each gesture in order. A gesture is an object of handlers (`down`, `move`, `up`, `wheel`, `key`, `leave`, `dispose`);
returning true stops the gestures after it. Built in, each a separate function:

| Gesture | Does |
|---|---|
| `dragPan()` | one pointer pans; the controller flings on release |
| `pinchZoom()` | two pointers zoom about their middle and pan with it |
| `wheelZoom({sensitivity, pinchSensitivity, maxDelta, settleMs})` | the wheel and a trackpad pinch zoom about the pointer (mountMapView's numbers) |
| `keyboardNav({panStep, zoomStep, home, transition})` | arrows, + and −, Home |
| `doubleTapZoom({step, withinMs, distance, travel, transition})` | a double tap or click zooms in (Shift: out), animated |
| `tapPick({onPick, onHover, travelLimit})` | taps and hovers, for picking |

`defaultGestures()` is drag, pinch, wheel and keys, what `mountMapView` does. Extension point: a site adds its own
gesture (a rotate on two fingers, a lasso with Shift, a long press for a context menu) as one more object in the list,
or leaves one out, without a change to the library. Set `touch-action: none` on the input.

### `mountCameraView`

`mountCameraView(host, {model, camera, limits, render, gestures, inertia, onCameraChange, onCameraCommit,
onInteractionChange, onPick, onHover, ...})`: a viewport, a controller and gestures. Every change asks for one frame
(several changes before it come to one); `render` gets `{viewport, pixelRatio, camera, projection, interacting,
inputTime}`. Returns the viewport's functions, `controller` and `dispose`.

`mountMapView` stays as it was, to the byte (below): pages that use it change nothing. A page that wants inertia,
animated moves or its own gestures moves to `mountCameraView`; a page on `mountMapView` that only wants the sphere
model can pass `cameras: mapCameras(kind)`.

```ts
import {mountCameraView, mapCameras, planeCameras, defaultGestures, doubleTapZoom, tapPick} from '@dajiaohuang/orbcraft/view/interact'
const view = mountCameraView(host, {
  model: sheet === 'earth' ? mapCameras('orthographic') : planeCameras(frame), camera: home, limits,
  gestures: [...defaultGestures({keys: {home: () => home}}), doubleTapZoom(), tapPick({onPick, onHover})],
  render: ({projection, interacting}) => draw(projection, interacting),
  onCameraCommit: camera => writeUrl(camera),
})
view.controller.fit([west, south, east, north], {margin: 24, durationMs: 500})   // "fit to the district"
view.controller.setModel(mapCameras('mercator'))                                // the projection switch
```

## Picking: `./overlays/pick` (also from `./overlays`)

Pixels and tolerances are CSS pixels of the projection's output, measured from the top left of the canvas: the
coordinates in which `drawRegions`, `featurePaths` and region painters build their paths and `projection(point)`
answers. Hit tests reset the context's transform, so a canvas scaled for its device pixel ratio answers the same; a
device pixel is never the argument. `pickRegion` (`./overlays`) now says so in its documentation (#108, dune).

- `pickPoint(points, pixel, tolerance = 8)`: the nearest `{x, y, radius?}` whose disc comes within the tolerance.
- `pickLine(lines, pixel, tolerance = 6)` (#112): `{lines: runs of x, y pairs, width?}`; exact distance to the
  segments, no canvas; the box of each run is kept after the first pick, so a hover tests only the runs near it.
- `screenLines(projection, geometry)`: the runs d3 draws of a geometry (clipped, cut at the antimeridian and the
  horizon, resampled), to pick lines on a map of a sphere. Make them when the projection changes.
- `pathPicker(ctx, paths)`: drawn paths (`drawRegions`' `{region, path}`, or `{path, line?, width?}`); lines within the
  tolerance of their stroke, areas by even-odd fill. `regionPicker(painter, projection, {depth})`: a region painter's
  `pick`, by the source geometry, no canvas.
- `pickFirst(pickers, pixel, tolerance)` asks in order of priority (places, then lines, then regions, as westeros
  does); `pickNearest` takes the closest. Each answer is `{item, kind: 'point' | 'line' | 'area', distance}`.

Extension point: a picker is `(pixel, tolerance) => {item, kind, distance} | null`. A GPU layer's id buffer, a heat
map's cells or a Worker's answer is one more function in the list.

`./raster` (0.16.0) is aligned: `RasterHit` takes `line` and `width`, `MapRaster.pick(pixel, {tolerance})` sends the
tolerance, and the Worker tests with the same `hitPath` (`src/overlays/pickPath.ts`, no d3) as `pathPicker` on the
page, so a line is found in the Worker exactly as on the page. Before, the Worker tested fills only, and with the
transform set to the pixel ratio rather than reset; the answers for areas are the same.

## Borders by class (#109)

`RegionPaintStyle.borderClasses` of a region painter (`createRegionPainter`) strokes each class of borders with its own
pen. `borderClasses(classify, styles)` makes one: `classify(a, b)` is called once per edge of the topology with the two
regions it parts at the depth drawn (`b` null on the outer edge), and the answers are kept per layer and depth;
`styles` gives each class `{stroke?, strokeWidth?}`, or null to leave it out. `borderKinds` names a class by the kinds
of the two sides: `'land|water'`, `'water|water'`, `'land|'`. nirn's open-ocean borders:

```ts
const seas = borderClasses(borderKinds, {'water|water': {stroke: 'rgba(40,80,110,.35)', strokeWidth: 0.5}})
painter.draw(ctx, projection, {borderClasses: seas})
```

The borders of each class are paths of their own in the painter's caches (tiled on planes and on projections that
the painter draws by transform, projected and culled on a sphere), so the cost per frame is that of drawing them, as
before. Extension point: `RegionBorderClasses` is an interface with one function, `groups(regions, arcCount, depths,
depth)`; a site classes borders by anything else (disputed borders from a table, the arcs' lengths) by writing one.
`drawRegions` strokes each region's outline whole and has no shared edges; a layer drawn with it gets per-edge pens by
drawing with `createRegionPainter(layer)` instead, which takes a `RegionLayer` as it is.

## Benchmarks

`bun tools/perf/interact.mjs` (Windows 10, Bun 1.4.4, Chromium of Playwright; µs per call):

| What | Data | This line | Before / by hand |
|---|---|---:|---:|
| drag step, plane frame | `controller.drag` vs `panPlaneCamera` | 0.07 | 0.03 |
| drag step, orthographic | `controller.drag` vs `panCamera` | 2.9–3.8 | 2.5–2.7 |
| drag step, orthographic | westeros's linear degrees-per-pixel pan (not exact) | — | 0.02 |
| line pick (hover) | 300 lines × 40 points, 1,000 pixels | 6.3 | 352 (westeros: map, filter, sort) |
| line pick (hover) | 3,000 lines × 40 points | 99 | 3,311 |
| `painter.draw`, plane | 40 × 40 grid, half water | 35–37 with classes | 36–37 without |
| `painter.draw`, orthographic | same | 232–292 with classes | 216–245 without |
| first draw with classes | classifying 3,280 edges | 1,490–1,630 once | — |

- The controller costs a few hundredths of a µs a step over the model (the sample ring, the callback): the model's
  pan is the cost, and on a sphere that is `panCamera`'s exactness (projections made per 24 px of drag), which a
  frame of 16 ms does not notice. westeros's by-hand pan is cheaper because it is linear: away from the middle of an
  orthographic map the point under the pointer drifts from it.
- `pickLine` found the same line as the site's search at all 1,000 pixels of each set, 34–56 times faster (the boxes
  of the runs, no array per line per pick, no sort).
- Border classes: on a plane the same (the borders are tiled paths either way); on a globe 7–20 % more for the extra
  projected group (two pens, two meshes). The classes are worked out once per layer and depth.
- Input to frame in Chromium (60-step drag, 5 runs, orthographic graticule; from the first unanswered pointermove to
  the end of the draw that answers it): `mountCameraView` median 1.5 ms (p95 2.2), `mountMapView` 1.6 (2.3), a
  hand-written pan-in-the-event handler as westeros has 1.9 (2.4). All three draw in the next animation frame; the
  controller adds nothing measurable. (Playwright's `mouse.move` waits for the event to be handled, so this is the
  time from the event to the frame's end within that frame, not a full display latency.)
- Allocations on the hot path: a pointer's position is updated in place, the drag samples are a fixed Float64Array, the
  controller makes no object of its own per step; what a step allocates is the model's new camera (as before) and the
  `getBoundingClientRect` of the event (as `mountMapView`).

## Sizes

Every entry and probe of `tools/perf/entry-sizes.mjs`, ad5df2f against this branch (`bun run build:lib` on each),
minified / gzip kB. Of the 184 rows both have, 175 (external d3; 176 with `--d3`) are the same to within 3 B gzip and
2 B minified, `mountMapView` to the byte; `drawRegions`, `featurePaths`, `viewGeometry` and the frame probes are among
them. The rest, and the 9 new rows:

| Entry or probe | ad5df2f | lib-interact-0170 | gzip Δ | `--d3` ad5df2f | `--d3` this | gzip Δ |
|---|---:|---:|---:|---:|---:|---:|
| `./view/interact` | new | 16.5 / 6.8 | new | new | 39.1 / 15.4 | new |
| `./overlays/pick` | new | 2.2 / 1.1 | new | new | 13.6 / 5.5 | new |
| `./overlays` | 100.6 / 39.9 | 104.0 / 41.3 | +1356 | 120.6 / 47.2 | 124.0 / 48.5 | +1337 |
| `./view` | 16.1 / 6.4 | 16.1 / 6.4 | +11 | 42.1 / 16.2 | 42.2 / 16.2 | +12 |
| `./raster/worker`, `serveMapRaster` | 5.5 / 2.6 | 5.7 / 2.6 | +91 | 28.1 / 11.2 | 28.3 / 11.3 | +82 |
| `./raster`, `createMapRaster` | 2.0 / 1.0 | 2.0 / 1.0 | +13 | 2.0 / 1.0 | 2.0 / 1.0 | +13 |
| `/overlays createRegionPainter` | 60.3 / 24.4 | 60.6 / 24.6 | +208 | 76.3 / 30.2 | 76.5 / 30.4 | +154 |
| `/view planeCameras` | 1.4 / 0.7 | 1.7 / 0.8 | +158 | 17.2 / 6.7 | 17.5 / 6.9 | +157 |
| `/view/interact createCameraController` | new | 3.4 / 1.7 | new | new | 3.4 / 1.7 | new |
| `/view/interact mountCameraView` | new | 8.9 / 3.8 | new | new | 8.9 / 3.8 | new |
| `/view/interact mapCameras` | new | 5.3 / 2.4 | new | new | 26.8 / 10.7 | new |
| `/view/interact attachGestures, dragPan, pinchZoom, wheelZoom` | new | 3.5 / 1.5 | new | new | 3.5 / 1.5 | new |
| `/overlays/pick pickLine, pickPoint` | new | 1.1 / 0.6 | new | new | 1.0 / 0.6 | new |
| `/overlays/pick screenLines` | new | 0.3 / 0.2 | new | new | 11.6 / 4.6 | new |
| `/overlays borderClasses, borderKinds` | new | 0.9 / 0.5 | new | new | 0.9 / 0.5 | new |

- `createRegionPainter` +208 gzip (+280 B minified), paid by painters that do not use classes: the group passed
  through `borders`, the cache keys and the loop over groups. The classifying itself (sides of each arc, names, the
  kept groups) is in `borderClasses`, a separate export, so a painter without classes carries none of it; a first
  version with the classifying inside the painter was +528 and was moved out.
- `planeCameras` +158: its model now has `fit` (`fitPlaneCamera`), which `controller.fit` needs. `./view` +11 for the
  same reason (`export *` already bundled `fitPlaneCamera`).
- `serveMapRaster` +91 and `createMapRaster` +13: line hits with a tolerance (`hitPath`), and the tolerance sent.
- `./overlays` grows by what it now exports (`export *`): the pickers and `borderClasses`.

`tests/unit/shaking-0170-interact.spec.mjs` proves the separation: `mountMapView`, `prepareMapCanvas`, `mapPath`,
`fitCamera`, `planeCameras` and `afterFirstPaint` carry no controller; the controller carries no gestures and no d3;
`mapCameras` carries neither; the gestures carry no controller and no d3; `drawRegions`, `drawPlaneRegions`,
`viewGeometry` and `featurePaths` carry no hit test and no border classes; `pickLine`/`pickPoint` carry neither the
stroke test nor `screenLines`; the page side of `./raster` has no stroke test, the Worker side has; the painter carries
no classifying.

## Checks

`bun run check` exit 0, `bun run build:lib` exit 0, `bun run test:unit` exit 0 (1410 tests, 128 files; exit codes
recorded one by one). New tests: `tests/unit/interact-0170.spec.mjs` (camera models; the controller's pan, zoom,
transitions, anchored animated zoom, reduced motion, fit, the antimeridian, fling and its stops, model switch; the
gestures on a stand-in element — drag exact to the pixel, pinch about the middle, wheel and its settling, keys, tap,
hover, double tap, a gesture of one's own and detaching; `pickPoint`, `pickLine`, `screenLines`, `pickFirst`,
`pickNearest`, `regionPicker`, `hitPath`; border classes on a plane and on a globe), `shaking-0170-interact.spec.mjs`,
and in `render-raster-0160.spec.mjs` a line picked in the Worker within its tolerance (its stand-in context now resets
its transform and keeps it in `save`/`restore`, as a canvas does, which the Worker's pick now relies on).

`node tools/weakenings.mjs` and the frame corpus were not run: this line does not touch the view culling,
`drawRegions` or `featurePaths` (the painter's culling and paths are the same code; only which arcs go into a border
path, and under which cache key, depends on the classes).

## Files outside this line's own

`package.json` (two entries, `./view/interact` and `./overlays/pick`), `tests/browser/package.spec.mjs` (the two
entries in the list imported in Node and Bun), `tools/perf/entry-sizes.mjs` (seven probes), `tools/perf/interact.mjs`
(new). `src/overlays/index.ts` re-exports the pickers and `borderClasses`. No label file was touched.

## Sites

- westeros-atlas: `MapPage.tsx`'s pointer handlers, wheel listener and `distance`/nearest-line search (about 80 lines)
  become `mountCameraView` with `mapCameras`/`planeCameras`, `tapPick`, and `pickFirst([pointPicker(places),
  linePicker(lines), regionPicker(painter, projection)])`; the screen lines it keeps become `screenLines` runs.
- paradox-atlas: `MapCanvas.tsx`'s gestures (`pointers`, pinch, wheel; about 50 lines) become `mountCameraView` with
  `mapCameras(projection)`; hover picking stays `painter.pick` (or `regionPicker`).
- lovecraft-atlas: already on `mountMapView`; nothing to drop. Inertia, a double tap and an animated "go to" come
  with `mountCameraView` if wanted (the dream sheet with `planeCameras`, Earth with `mapCameras`).
- nirn-atlas: open-ocean borders with `borderClasses(borderKinds, {'water|water': ...})` on its region painter.
- dune-atlas: nothing to change; `pickRegion` takes CSS pixels, as it was used.
- megacity-atlas: "fit to the district", animated, is `controller.fit(bounds, {durationMs})`.

## Not done

- No rotation or tilt gesture: no `Camera` has a bearing; the gesture list takes one when the camera does.
- Inertia for the zoom (a flicked pinch) is not there: pans fling, zooms stop.
- `mountMapView` was not rebuilt on the controller, which would have changed its bytes for every page that uses it.
- `drawRegions` has no per-edge pens (see above).

</details>
