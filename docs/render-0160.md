# 衡量渲染成本

[当前指南 · 视口、矢量绘制与标注](guides/interaction.md) · [手册](README.md)

分别记录数据到达、几何准备、首次完整绘制与交互恢复时刻。

**验收方法**　在相同视口和相机下关闭一个图层，比较多次运行的中位数。

## 相关入口

[`./view`](guides/interaction.md#view) · [`./perf`](guides/tools.md#perf) · [`./perf/steps`](guides/tools.md#perf-steps)

<details>
<summary>历史资料 · Rendering and measuring (0.16.0, lib-render-0160)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

The third batch of library work asked for by the new setting sites (`.local/briefs/2026-12-10/lib-backlog.md`):
#97, #90, #91, #93, #85/#89/#96 and #84. Branch `lib-render-0160` from `next` at 42ba10f. None of these were done
in 0.15.5–0.15.9 (checked against the code, the docs and `git log`): `drawRegions` already wound rings for the sphere
(regions.ts, `woundForSphere`), which is why #97 hit `featurePaths` only; the other items had no code at all.

## #97 `featurePaths` winds polygons for the sphere

Polygons from `decodeRecords` keep the winding they were encoded with. GeoJSON as RFC 7946 winds it (outlines
counter-clockwise) is, to d3 on a sphere, the rest of the globe, so `featurePaths` filled the whole disc for it
(megacity). `drawRegions` never did: since 0.14 it draws a copy wound by the planar turn of each ring.

- `featurePaths` and `warmFeaturePaths` now do the same under a projection of a sphere (one with `rotate`), for
  Polygon and MultiPolygon geometries, also inside Features, FeatureCollections and GeometryCollections. The copy is
  made once per object, as the path is, and the input is never changed. Plane projections get the object as it is.
- `asWound: true` leaves the rings to d3, as before 0.16.0, for a polygon meant to cover more than half the globe.
- `decodeRecords` is unchanged, and so are the bytes of orbcraft.records/v1: decoded geometry is still the input
  exactly (the 0.15.9 round-trip tests hold), which is what the brief asked for ("不改已有格式字节的做法").
- The winding is the one `drawRegions` uses, which is now exported from `./overlays` as `woundForSphere` (the same
  function, so `drawRegions` and `createRegionPainter` are the same to the byte minified). Like it, it reads rings as
  plane rings: a ring that crosses ±180° without being cut there is read wrong (`splitLayerAtAntimeridian` cuts it).
- Behaviour change for the release notes: a site that wound polygons counter-clockwise on purpose, to draw the
  complement, must pass `asWound: true`.

Evidence: `tests/unit/render-winding-0160.spec.mjs` encodes an RFC 7946 square with a hole, decodes it and draws it
under an orthographic map: 14 px wide now, the full 400 px disc with `asWound` (the bug as it was). Collections,
`warmFeaturePaths`, plane projections and `drawRegions` on decoded record layers are covered too.

## #90 Drawing in a Worker: `./raster` and `./raster/worker`

Path2D objects cannot leave a Worker, so the Worker draws whole frames on an OffscreenCanvas and hands the page an
ImageBitmap, transferred (no copy). The page only puts the bitmap on its canvas. Picking is asked of the Worker,
which keeps the paths of the last frame.

- `./raster/worker`: `serveMapRaster({decode, draw, projection?})`. `decode(name, bytes)` is the site's own (it
  calls `decodeRecords`, `decodeRegionTopology`, `createRegionPainter`, ... in the Worker); `draw(ctx, frame)` is the
  site's own drawing, given a projection made in the Worker from a description (`{kind: 'map', id, camera}` through
  `createProjection`, `{kind: 'plane', frame, camera}` through `createPlaneProjection`), the viewport, the pixel
  ratio, the decoded data and the site's `params`. It returns hits (`{id, path}`, as `drawRegions` returns paths)
  for picking. A map of `./projections` must be registered in the Worker (or made by `projection`).
- `./raster`: `createMapRaster(worker)` with `supported` (OffscreenCanvas with a 2D context in the Worker; false
  otherwise, and the site draws on its own thread), `load(name, bytes | url)` (bytes are moved, URLs fetched by the
  Worker), `render(request)` (one frame at a time; a request made meanwhile waits and a later one replaces it,
  resolving the replaced one to null), `paint(ctx, camera?)` (under a plane frame, the last frame moved and scaled
  exactly to the camera shown now, so a drag shows it in place until the next frame comes), `pick(pixel)`,
  `dispose()`. The page side has no d3 and no projection: 1.0 kB gzip for `createMapRaster`.
- Not done: the frame of a map of a sphere is not reprojected while the next is drawn (it is shown as it was);
  a path-command buffer for drawing on the page's thread was not added (one way to get frames across is enough, and
  the bitmap is the one that takes the work off the main thread).

Evidence: `tests/unit/render-raster-0160.spec.mjs` (Worker side on a pair of ports with a stand-in OffscreenCanvas:
moved bytes, the pixel ratio, latest-wins, projections made in the Worker, errors, picking, plane `paint` placement,
the unsupported case, URLs). `bun tools/perf/raster-tbt.mjs` measures it in Chromium.

### Main-thread blocking time, lovecraft-atlas's data

`tools/perf/raster-tbt.mjs` copies lovecraft-atlas's `world.bin`, `context.bin` and `newengland.bin` (gzipped as the
site ships them; the site itself was only read) and draws what its map draws on the first screen: land, neighbouring
states, lakes, rivers, the states and counties of New England through `createRegionPainter`, orthographic at the
site's home camera (zoom 5.4), after `afterFirstPaint`; then eight frames 120 ms apart as a drag asks for them (the
last four at zoom 6.6, with counties). Both pages run the same `decode` and `draw`. orbcraft-phone-perf, preset
`mobile` (Lighthouse's: 4× CPU, 150 ms, 1.6 Mbit/s), 5 runs, medians:

| Page | TBT (ms) | TBT of the 5 runs | FCP | `map-drawn` |
|---|---:|---|---:|---:|
| everything on the page's thread | 1131 | 874, 1016, 1131, 1183, 1269 | 220 | 3576 |
| drawn in a Worker (`./raster`) | 0 | 0, 0, 0, 0, 0 | 216 | 3814 |

Read with care: Chrome's CPU throttling slows the page's thread only, not a Worker. Measured on the same machine, a
Worker frame takes 50–112 ms with and without the 4× throttling (the first, with decoding, 112 + 23 ms), so on a
real phone the Worker's frames would take about four times as long, and `map-drawn` would come later than in the
table; the page's thread stays free either way, which is what TBT measures. The bytes column of the tool counts the
page's own requests only (the Worker's fetches of the three files are not seen by its CDP session).

### How a site uses it (lovecraft-atlas)

```ts
// src/map/map.worker.ts
import {serveMapRaster} from '@dajiaohuang/orbcraft/raster/worker'
import {decodeRecords, decodeRegionTopology} from '@dajiaohuang/orbcraft/content'
import {createRegionPainter} from '@dajiaohuang/orbcraft/overlays'
import {readMaybeGzip} from '@dajiaohuang/orbcraft/data/stream'
import {register as conic} from '@dajiaohuang/orbcraft/projections/conic-equal-area'   // maps the page offers
conic()
serveMapRaster({
  async decode(name, bytes) {
    const raw = new Uint8Array(await readMaybeGzip(new Response(bytes).body, {maximumEncodedBytes: 8 << 20, maximumBytes: 32 << 20}))
    if (name !== 'newengland') return decodeRecords(raw)
    const {topology, detail} = decodeRegionTopology(raw)
    return {states: createRegionPainter(topology, {layer: 2, detail}), counties: createRegionPainter(topology, {layer: 1, detail}), towns: createRegionPainter(topology, {layer: 0, detail})}
  },
  draw(ctx, {projection, data, params}) { /* what MapPage.tsx draws now, reading params for layers and selection */ },
})

// MapPage.tsx
const raster = createMapRaster(new Worker(new URL('./map.worker.ts', import.meta.url), {type: 'module'}))
afterFirstPaint().then(async () => {
  if (!await raster.supported) return drawOnThePage()        // the current code stays as the fallback
  await Promise.all([raster.load('world', worldUrl), raster.load('context', contextUrl), raster.load('newengland', newEnglandUrl)])
  view.invalidate()
})
// in render(frame): raster.render({projection: {kind: 'map', id: s.projection, camera: frame.camera}, viewport: frame.viewport,
//   pixelRatio: frame.pixelRatio, params: {layers: s.layers, selected: s.selected}}).then(f => f && view.invalidate())
// and paint the latest frame: raster.paint(ctx); points and labels the page draws itself stay on top.
```

The site can drop its own `afterFirstPaint` (MapPage.tsx) and the decoding on the page's thread (`geodata.ts`
becomes URLs). Points, which the page picks itself, can stay on the page's thread.

## #91 `afterFirstPaint` and `runAfterFirstPaint`

From `./view` (and re-exported by `./raster`): `afterFirstPaint({mark?, timeoutMs = 1000, idleTimeoutMs = 500,
signal?})` resolves after the first contentful paint (or the page's own mark, e.g. `map-drawn`, the first frame),
then idle time (`requestIdleCallback` with that timeout; the frame after and a task where it is missing, Safari);
after `timeoutMs` where paint timing never reports (a background tab); at once in a Worker; never inside the caller's
task. `runAfterFirstPaint(tasks)` runs tasks one by one, each in its own idle period. This is lovecraft-atlas's
function, with the idle step and the fallbacks written once. 0.6 kB gzip.

Evidence: `tests/unit/render-afterpaint-0160.spec.mjs`.

## #93 orbcraft-phone-perf ends when Chrome does not

On Windows Chrome sometimes never answers a close, and the command hung (lovecraft, ochre, traveller). Now:

- `launchBrowser` runs Chromium as a Playwright browser server, so the process id is known; the browser's
  `close()` is `closeBrowser`, which waits `closeTimeoutMs` (default 10 s, `--close-timeout`) and then ends the
  process tree: `taskkill /PID <pid> /T /F` on Windows, the children by `pgrep -P` and then the process (SIGKILL)
  elsewhere.
- Closing a visit's context has the same limit; a visit as a whole may take twice `timeoutMs` plus the settling
  time and then rejects; the command exits once it has printed its results, whatever handles are left.
- `killProcessTree(pid)`, `closeBrowser(browser, {timeoutMs, pid})` and `processAlive(pid)` are exported for scripts
  that start Lighthouse or Chrome themselves (chrome-launcher's `chrome.pid`).

Evidence: `tests/unit/render-perf-close-0160.spec.mjs` starts a Node process that starts a child, both running
forever, and ends both with `killProcessTree`; `closeBrowser` of a browser whose `close()` never settles returns
within the limit (300 ms) with `{closed: false, killed: true}` and both processes are gone; a real Chromium launches,
loads a page and closes. The existing `worlds-perf-0160` measurement passes with the new launch. The command itself
was run on a folder and exited at once.

## #85/#89/#96 Plane camera, fit and scale bar

From `./view`. A plane frame's camera is the usual `Camera`: `longitude` and `latitude` are the frame's x and y of the
middle of the view, and at zoom z the extent is 256 · 2^z pixels wide, as the world is under `createProjection`
(`unitWidth` sets another width; lovecraft's dream sheet uses 360).

- `createPlaneProjection(frame, camera, viewport)`: x east, y north, clipped to the viewport, `{type: 'Sphere'}` the
  extent, as `planeFrameProjection`; `drawRegions`, `drawPlaneRegions` and the plane culling take it as a plane.
- `panPlaneCamera`, `zoomPlaneCamera` (the anchored point stays put), `normalizePlaneCamera` (zoom clamped, the
  middle kept on the extent), `invertPlanePoint`, `planePixelsPerUnit`: exact, no iteration.
- `fitPlaneCamera(frame, bounds, viewport, margin, limits)` and `fitPlaneZoom(frame, viewport, margin)`, as `fitZoom`.
- `fitCamera(kind, [west, south, east, north], viewport, margin, limits)` for maps of a sphere (#96): samples the
  rectangle (17 × 17 points), moves the camera so they lie evenly about the middle (on Mercator the middle in degrees
  is not the middle on the map), and zooms so they fit; a rectangle across ±180° has west > east.
- `planeScaleBar(frame, zoom, {metresPerUnit?, maxPixels?})`: a round length in metres when the ground length of a
  frame unit is given, else in the frame's own units (light years, leagues), as `scaleBar` of `/guides`.
- `MapViewState.cameras`: `mountMapView` moves the camera with `planeCameras(frame)` in place of the sphere's
  functions, so dragging, pinching, the wheel and the keys pan and zoom a plane frame exactly.

Evidence: `tests/unit/render-camera-0160.spec.mjs` (the scale at zoom z, exact pan and anchored zoom, clamping, fit
of a rectangle to the margin, the same pixels as `planeFrameProjection`, the camera model, scale bars in both units;
`fitCamera` of New England on equirectangular, Mercator, orthographic and Equal Earth fills the viewport to the
margin on one side and is centred to within a pixel; across the antimeridian; the whole world as `fitZoom`).

Sites: lovecraft can drop `planeProjection` (MapPage.tsx) for `createPlaneProjection` with `unitWidth: 360`, and its
dream sheet then pans exactly instead of as an equirectangular map; open-worlds and megacity get pan/zoom/fit and a
scale bar for their plane frames; megacity's "fit to the district" is `fitCamera` / `fitPlaneCamera`.

## #84 `copySharedChunks` in Vite 7

The plugin's hook asked for a context whose `meta` named only Rolldown's `rolldownVersion`. Rollup's `meta`
(`rollupVersion`, `watchMode`), which Vite 7 passes, has no property in common with it, and tsc refused the plugin in
`plugins` (open-worlds casts it). The hook now names `rollupVersion` too. `tests/types/bundler-plugins.ts` puts
`splitModules()`, `copySharedChunks()` and `firstScreenGuard()` into `Plugin[]` of Vite 8 and of Rollup 4 (Vite 7's
plugin type extends Rollup's); `tests/unit/bundler-types-0160.spec.mjs` compiles it. Before the change: error TS2322
on the Rollup line. Checked once against Vite 7.3.8 itself (lovecraft-atlas's `node_modules/vite`, read only): passes
now, TS2322 before. open-worlds can drop `as unknown as Plugin`.

## Sizes

Every entry and probe of `tools/perf/entry-sizes.mjs`, 42ba10f against this branch (`bun run build:lib` on each).
152 of 166 rows (external d3) are the same to within 3 B; the rest:

| Entry or probe | 42ba10f | lib-render-0160 | gzip Δ | `--d3` 42ba10f | `--d3` lib-render-0160 | gzip Δ |
|---|---:|---:|---:|---:|---:|---:|
| `./raster` | new | 3.3 / 1.6 | new | new | 3.3 / 1.6 | new |
| `./raster/worker` | new | 5.5 / 2.6 | new | new | 28.1 / 11.2 | new |
| `./view` | 10.9 / 4.6 | 16.1 / 6.4 | +1869 | 35.8 / 14.0 | 42.1 / 16.2 | +2193 |
| `./overlays` | 100.1 / 39.7 | 100.6 / 39.9 | +174 | 120.1 / 47.0 | 120.6 / 47.2 | +167 |
| `/overlays featurePaths` | 0.8 / 0.5 | 1.8 / 0.9 | +424 | 15.9 / 6.2 | 16.8 / 6.6 | +397 |
| `/view mountMapView` | 8.3 / 3.5 | 8.5 / 3.6 | +47 | 29.7 / 11.8 | 29.9 / 11.9 | +49 |
| `/overlays warmRegionPaths` | 32.0 / 13.0 | 32.0 / 13.0 | +12 | 47.8 / 18.8 | 47.8 / 18.8 | ±3 |
| `/overlays drawRegions, frames: …` | 50.0 / 19.8 | 50.0 / 19.8 | ±3 | 50.0 / 19.8 | 50.0 / 19.8 | +8, +6, −4 |
| `/view fitCamera` | new | 4.3 / 1.9 | new | new | 25.7 / 10.3 | new |
| `/view planeCameras` | new | 1.4 / 0.7 | new | new | 17.2 / 6.7 | new |
| `/view planeScaleBar` | new | 0.6 / 0.4 | new | new | 0.5 / 0.4 | new |
| `/view afterFirstPaint` | new | 1.3 / 0.6 | new | new | 1.2 / 0.6 | new |
| `/raster createMapRaster` | new | 2.0 / 1.0 | new | new | 2.0 / 1.0 | new |
| `/raster/worker serveMapRaster` | new | 5.5 / 2.6 | new | new | 28.1 / 11.2 | new |

- `featurePaths` +424: the winding of #97, the fix itself (every user of `featurePaths` needs it).
- `mountMapView` +47 (+222 B minified): the four branches for `MapViewState.cameras`. This is the one place where an
  import that does not use the new feature grows. A shared core for `mountMapView` and a separate plane view was
  tried and measured +76; a separate copy of the gesture code would keep `mountMapView` as it was at the cost of a
  second 140-line function. Kept as the smaller.
- `warmRegionPaths` +12 and the `drawRegions` frame probes −4…+8 gzip are the same minified to the byte
  (`woundForSphere` gained `export`; the minifier names differently): no code was added to them.
- `./view` and `./overlays` grow by what they now export (`export *` bundles everything).

`tests/unit/shaking-0160-render.spec.mjs` proves the separation: `mountMapView`, `prepareMapCanvas` and `mapPath`
carry neither the plane camera, nor the idle wait, nor `./raster`; `fitCamera` carries no plane camera;
`drawRegions`, `createRegionPainter`, `drawPlaneRegions` and `viewGeometry` carry neither `featurePaths`'s winding nor
the plane camera; the page side of `./raster` has no d3, no Worker side and no idle wait, and stays under 2.5 kB.

## Checks

`bun run check`, `bun run build:lib`, `bun run test:unit` each exit 0 (exit codes recorded one by one).
`node tools/weakenings.mjs`: 83 weakenings, 83 caught, the tests pass without one. `bun tools/frame-corpus.mjs`
(maps, `FRAMELESS=1` maps, canvas; seeds 1–20 each; under `node` it cannot resolve the extensionless imports of
`tests/unit/frame-corpus.mjs`, so bun as its header says): exit 0 each, `wrong` 0 in every row (canvas: 9,000 views,
216,000 regions).

## Files outside this line's own

`package.json` (two entries, `./raster` and `./raster/worker`), `tests/browser/package.spec.mjs` (the two entries in
the list of entries imported in Node and Bun), `tools/perf/entry-sizes.mjs` (seven probes). Nothing under
`src/content` or `src/data`.

</details>
