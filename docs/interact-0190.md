# 统一拾取顺序

[当前指南 · 视口、矢量绘制与标注](guides/interaction.md) · [手册](README.md)

按交互目的设置点、线和区域优先级。对同一相机帧执行所有命中测试。

**验收方法**　在重叠位置点击，再平移一帧重复点击，排查使用上一帧索引的情况。

## 相关入口

[`./overlays/pick`](guides/interaction.md#overlays-pick) · [`./view/interact`](guides/interaction.md#view-interact) · [`./react/camera`](guides/ui.md#react-camera)

<details>
<summary>历史资料 · Picking and camera views, easier (0.19.0, lib-interact-0190)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Sources: lib-backlog #114, #117, #126, #127 (glorantha, nirn, westeros, serina, rune-world after adopting 0.17.0), the
"Not done" of docs/edit-0180.md (fit on a turned map, wheel inertia, pitch), serina-atlas and nirn-atlas
`docs/library-needs.md`.

## Already there (checked, skipped)

- Zoom inertia of a pinch: 0.18.0 (`InertiaOptions.zoom`, docs/edit-0180.md). This line adds the wheel's.
- Picking lines without a canvas (`pickLine`, `screenLines`): 0.17.0. This line adds areas.
- A mapping of `PickHit` kinds to an item shape was not anywhere (nirn and westeros wrap pickers by hand).

## #117: `onPick` with a list of gestures (`./view/interact`)

`mountCameraView(host, {gestures, onPick, onHover})` used to add `tapPick` only to the default list, so a page that
listed its gestures (glorantha: `[...defaultGestures(), doubleTapZoom()]`) and passed `onPick` got no picking and no
warning. Now `onPick` / `onHover` always add one `tapPick` after the listed gestures (after `doubleTapZoom`, so the
second tap of a double tap still zooms and is not picked). `gestures: []` with `onPick` is picking only.

**Merged, not warned — why:** passing `onPick` is an explicit request for picking; a development-only warning would
still ship a page that silently does not pick in production, and every site that hit it would write the same
`tapPick({onPick})` by hand. The one case where merging could surprise — the list already has a `tapPick` *and*
`onPick` is given, so a tap answers twice — gets a development warning (`isTapPick(gesture)`, a brand on the gestures
`tapPick` makes; the warning text is not in a production bundle, tested). New: `pick: {travelLimit}` for the added
`tapPick`, and `cameraViewGestures(options)`, the list `mountCameraView` attaches.

Behaviour change: a page that passed both a list without `tapPick` and `onPick` now picks (that is the fix). No page
in D:\repo relies on the old silence (checked all eleven that mount a camera view): those with a list (glorantha,
dune, hyborian, rune-world, serina, westeros) put `tapPick` in it and pass no top-level `onPick`; those with
`onPick` (continent, megacity, nirn, snaiad, teyvat) list no gestures.

## #114: mixed pickers (`./overlays/pick`)

- `pickFirst`, `pickNearest` (and the new `pickAll`) take pickers of different items and answer with their union:
  `pickFirst([pointPicker(places), linePicker(roads), regionPicker(painter, p)])` is `PickHit<Place | Road | Region>`.
  `PickedItem<P>` is the type. The old form with an explicit item type (`pickFirst<Item>(...)`) is the second overload
  and still checks; tests/types/pick-mixed.ts is compiled by tsc in the unit tests (against the 0.18 `pick.ts` its
  mixed calls do not compile, checked).
- `mapPicker(picker, (item, hit) => U | null)`: one item shape for all kinds (`{id, kind}`), or the record a screen item
  was made from; null turns the hit down, and `pickFirst` asks the next picker.
- `pickAll(pickers, pixel, tolerance)`: every answer, nearest first (stable), for a "what is here" menu on a crowded tap.

Extension point: a picker is still `(pixel, tolerance) => PickHit | null`; a third party's picker (a GPU id buffer, a
Worker) mixes with these without a change to the library.

## #126: picking with no canvas (`./overlays/pick`, files `pickShape.ts`, `pickDom.ts`)

- `screenShape(projection, geometry)` → `{rings, lines, points}`: what d3 draws of a geometry, clipped and cut by the
  projection (antimeridian, far side of a globe, clip extent) and resampled as d3 resamples, i.e. the same path as an
  SVG `d` of `geoPath` or a canvas path. Rings are closed by `closePath`, as d3 closes them.
- `insideRings(rings, x, y)`, `pickArea(areas, pixel)`, `areaPicker(areas)`: the even-odd test of a pixel against
  screen rings, with per-ring boxes kept in a WeakMap (as `pickLine` does), topmost (last) first. It answers as
  `isPointInPath(path, x, y, 'evenodd')` on the same path, without a context: SVG and DOM maps, Workers, a server,
  Bun tests.
- `shapePicker(items, projection, {geometry, radius?, width?})`: items drawn from geometries, picked as maps pick:
  points (`pickPoint`), else lines (`pickLine`), else the topmost area. Screen shapes are made once at the first pick;
  a new projection is a new picker.
- `domPicker(host, element => item | null, {elementsFromPoint?, samples = 8, kind?})`: the browser's own hit test
  (`elementsFromPoint`, so CSS `pointer-events`, z-order, strokes and transforms count): the pixel first (distance 0),
  then `samples` points on a circle of radius `tolerance`. Elements outside `host` are skipped.

Checks: unit tests compare `pickArea` with `geoContains(cell, projection.invert(pixel))` on 96 cells under an
orthographic globe and equirectangular, every pixel of a grid more than 1 px from a drawn edge (no mismatch), with
holes, a polygon across the antimeridian (two rings, found on both sides) and the far side of a globe (nothing). In
Chromium (tests/browser/camera-view.spec.mjs), `shapePicker` against `document.elementFromPoint` over an SVG of the
same cells, 57 × 43 pixels: 2 399 the same, 52 different, **0 farther than 1.5 px from a drawn edge** (the 1 px
stroke of the path on top is the browser's answer there). Picking by tap on that SVG goes through `domPicker`.

Extension point: `ScreenArea` / `ScreenPoint` / `ScreenLine` are plain shapes; a page with its own screen geometry
(a Worker's runs, a label box) makes them and uses `areaPicker`/`pointPicker`/`linePicker`.

## #127: React binding (`./react/camera`, new entry)

- `useCameraView(options)` → `{ref, frame, view}`: `ref` is a callback ref (mounts when the element is there, disposes
  with it; StrictMode's mount–unmount–mount is tested). Read at mount: `camera`, `gestures`, `inertia`,
  `reducedMotion`, `frames`, `input`, `pick`. Followed: `model` (by identity, `controller.setModel`, camera kept),
  `limits` (by value), and every callback (called as given in the latest render, without a remount). A new model on
  every render (not memoized) would set the camera each time: a development warning says so after three in a row.
- `frameState` (default true): the latest frame in state, one render per drawn frame. `frameState: false` plus
  `render(frame)` draws outside React (canvas, GPU) and the component does not render as the camera moves.
- `<CameraView {...options} children={(frame, view) => …} onView={view => …} />`: a focusable `<div>` that is the
  view; div props pass through.

Its own entry so `./react` is unchanged (tested: `./react`, `./react/hooks` probes carry none of it).

## Breadth

- **Fit on a turned map**: `controller.fit(bounds, {margin, bearing})` passes the bearing (default the camera's) to
  `CameraModel.fit(bounds, viewport, margin, limits, bearing)` (new optional parameter; models that do not turn ignore
  it). `rotatingCameras(model).fit` with a bearing samples the rectangle's edges on screen north up (64 points, so the
  curved outline of a map of a sphere), turns them as the turned map shows them, and pans to the middle of their box
  and zooms by how much it fits; two passes on a map of a sphere. Tested: plane (exact, 1e-6 px), equirectangular,
  orthographic and Mercator across the antimeridian at bearings 30, 90, −135: the outline is within 0.5 px of the
  margin on its tight sides and never over it. `bearing: 0` turns north up and fits; no bearing is the model's fit to
  the value (as before). Behaviour change: on a turned map `fit` used to turn north up; now it keeps the bearing.
- **Wheel inertia**: `wheelZoom({inertia: true | {durationMs}})` (default off: as before). Each wheel step adds to a
  target zoom (clamped to the limits) and the camera eases to it about the pointer with an ease-out animated zoom
  (`animateZoom`, so the point under the pointer stays exactly in place); steps during a glide add to where it is
  going; a drag or any other move stops it; reduced motion zooms at once. One settle at the end.
- **Pitch: evaluated, not done.** A 2D projection has no perspective; a tilt would be a projective transform of the
  screen after the projection (a stream wrapper, invertible). Not worth it now: (1) every pixel-space piece — picking
  tolerances, label boxes and collisions, culling's clip rectangles, `screenLines`, scale bars — assumes an affine
  screen and would need the homography and its inverse; (2) d3 resamples before the transform, so near the horizon
  long edges kink unless precision is raised with tilt (cost); (3) a tilted thematic map stops showing equal areas and
  true shapes, which several sites state as a reason for their projection; (4) no site asked for it. If wanted later,
  a `tiltedCameras(model)` `CameraModel` (as `rotatingCameras`) is the extension point, with no change elsewhere.

## Benchmarks

`bun tools/perf/interact-0190.mjs --rounds 7` (Windows 10, Bun 1.4.4; other agents ran on the machine, so each
figure is the median of 7 alternating rounds). µs per call.

| Case | µs |
|---|---:|
| pickFirst, one picker (2 000 points) | 31.6 |
| pickFirst, three kinds (2 000 points, 500 lines, 1 000 areas) | 38.6 |
| three kinds, each wrapped by hand to `{id, kind}` (nirn) | 36.0 |
| three kinds, each through `mapPicker` | 37.4 |
| 1 000 regions: `shapePicker` (planar, screen rings kept) | **8.6** |
| 1 000 regions: `geoContains(projection.invert(pixel))` (serina's proposal) | 302.6 |
| `screenShape` of 1 000 regions (once per projection) | 4 463 |
| fit, orthographic, north up / turned 30° | 209 / 300 |
| fit, plane, north up / turned 30° | 0.08 / 3.5 |

Mixing pickers costs only the extra pickers' own tests; `mapPicker` is within noise of a hand wrapper (one object per
hit). `shapePicker` is 35× faster per pick than the spherical test; its build (4.5 ms for 1 000 regions) is paid once
per projection, i.e. it wins from the second pick (a hover) on. The turned fit adds about 45% to a sphere's fit
(two passes of 64 projected points) and is a one-off per call.

React renders (Chromium, tests/browser/camera-view.spec.mjs, a 40-step drag and its fling, no StrictMode):

| Binding | frames | renders |
|---|---:|---:|
| `CameraView` (SVG drawn by React) | 58 | 58 (the page around it: 0) |
| `useCameraView({frameState: false, render})` (canvas) | 58 | **0** |
| hand-written (serina's MapView.tsx: effect, live ref, frame state) | 58 | 58 |

The binding renders no more than the hand-written one; with `frameState: false` it renders not at all while the
camera moves; the frame state lives in `CameraView`, so its parent does not render for frames.

## Sizes

`bun tools/perf/entry-sizes.mjs` on next (72473b7) and on this branch, minified bytes (gzip):

| Probe | before | after | why |
|---|---:|---:|---|
| `/overlays/pick pickLine, pickPoint` | same | same | |
| `/overlays/pick pickFirst, pointPicker` | 391 (288) | 391 (289) | |
| `/view` (mountMapView, fitCamera, planeCameras…) | same | same | |
| `./react`, `./react/hooks`, every other probe | same | same | |
| `/view/interact createCameraController` | 4 385 (2 046) | 4 457 (2 064) | `fit` passes the bearing (+72) |
| `/view/interact mountCameraView` | 9 900 (4 141) | 10 441 (4 384) | `cameraViewGestures`, the tapPick brand, `pick` option (+541) |
| `/view/interact rotatingCameras, mapCameras` | 6 293 (2 761) | 7 142 (3 165) | the turned fit (+849) |
| `/view/interact attachGestures, dragPan, pinchZoom, wheelZoom` | 3 503 (1 490) | 3 824 (1 650) | wheel glide is inside `wheelZoom` (+321) |
| `/view/interact wheelZoom` | 345 (267) | 666 (441) | same |
| `./view/interact` (whole entry) | 19 892 | 21 321 | all of the above |
| `./overlays/pick` (whole entry) | 2 204 | 4 596 | shapes, areas, DOM, mapPicker, pickAll |
| `./overlays` (whole entry, re-exports pick) | 106 000 | 108 421 | same |
| new `/overlays/pick shapePicker` | — | 2 544 (1 123) | |
| new `/overlays/pick areaPicker, screenShape` | — | 1 071 (607) | |
| new `/overlays/pick domPicker` | — | 555 (378) | |
| new `/overlays/pick mapPicker, pickAll` | — | 328 (236) | |
| new `./react/camera` (`useCameraView` / `CameraView`) | — | 11 668 / 12 159 | includes `mountCameraView` |

The growth of `wheelZoom` and of the turned fit is inside functions a page already imports (an option and a branch);
splitting them out would need a second gesture or model function for the same thing — not worth 321 / 849 bytes.
tests/unit/shaking-0190-interact.spec.mjs: points/lines/`pickFirst`/`mapPicker` bundles carry no areas and no DOM
test; `domPicker` carries no areas; `areaPicker` no d3 stream; the tapPick brand and warning come with
`mountCameraView` only, the warnings not in production; the turned fit with `rotatingCameras` only; `./react` without
the binding.

## Checks

`bun run check` 0, `bun run build:lib` 0, `bun run test:unit` 1: 1 852 pass, 1 skip, 1 fail — the fail is
content-audit-0160's lovecraft test, which reads D:\repo\lovecraft-atlas's working copy of its pack, changed (not yet
committed) by another agent at the time; the same test on that repo's committed pack (`git show HEAD:…`) passes 4/4.
Nothing of this line is in its path. The rest:
`bun node_modules/@playwright/test/cli.js test tests/browser/package.spec.mjs --workers=1` 0 (new entry in its list),
`tests/browser/camera-view.spec.mjs` 0. View culling, drawRegions, featurePaths and caps are untouched, so the
weakenings and frame-corpus runs were not needed.

## Files

`src/view/interact.ts`, `gestures.ts`, `controller.ts`, `mapCameras.ts`, `planeCamera.ts` (the optional `bearing` of
`CameraModel.fit`); `src/overlays/pick.ts`, new `pickShape.ts`, `pickDom.ts`; new `src/react/camera.tsx`;
`package.json` (`./react/camera`), `tests/browser/package.spec.mjs` (its row), `tools/perf/entry-sizes.mjs` (probes),
new `tools/perf/interact-0190.mjs`, tests `tests/unit/interact-0190.spec.mjs`, `tests/unit/shaking-0190-interact.spec.mjs`,
`tests/types/pick-mixed.ts`, `tests/browser/camera-view.spec.mjs`, `tests/fixtures/camera-view.tsx`.

## Sites

- glorantha-atlas `MapPage.tsx`: the cast `pointPicker(...) as Picker<{id} | Region>` and the explicit type argument
  of `pickFirst` can go; `tapPick({onPick, onHover})` in the list can become `onPick`/`onHover` options (either works).
- nirn-atlas `MapPage.tsx`: the hand adaptor mapping each picker to `{id, kind}` → `mapPicker`, or drop it and use
  the union.
- westeros-atlas `MapPage.tsx`: `pickFirst<Hit>` and its wrapped pickers → union or `mapPicker`.
- serina-atlas `MapView.tsx`: `pickFeature`'s offscreen canvas and `new Path2D(d)` per pick → `shapePicker(drawn,
  projection, {geometry})` or `domPicker(svg, e => e.dataset.id)`; the mount-once effect, live ref and frame state →
  `CameraView` (or `useCameraView`).
- dune-atlas `MapPage.tsx`: the `as Picker<unknown>` casts of its pickers can go.

## Not done

- Pitch (above).
- `useCameraView` does not follow `gestures`, `inertia` or `camera` after mount (a remount is the way; moving the
  camera is `view.controller`). Following `gestures` would mean detaching and attaching listeners on every new list,
  which inline arrays would do every render.
- A `pathPicker` against `shapePicker` timing in Chromium (the bun benchmark compares with the spherical test, as
  Bun has no Path2D).

</details>
