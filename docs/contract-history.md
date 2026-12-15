# 历史集成笔记

[当前集成契约](integration-contract.md) · [全库手册](README.md)

以下保留历次发布时的设计理由、参数、测试环境与限制。版本间可能存在差异。

The release tarball provides the shared implementation as `@dajiaohuang/orbcraft`.
For a standalone checkout, store the upstream tarball in the consumer's vendor
directory, record its SHA-256 from the GitHub Release, and commit the consumer's package-manager lockfile.
The lockfile verifies package integrity during a clean install.

## Stable public entries

| Entry | Contract |
|---|---|
| root | definePlanet, named Camera, the projection registry and its five core projections, quality presets, geometry, module composition |
| /content/hex | Offset hex lattice, exact shared integer corners, planar centre and inverse, neighbours, distance and bounded multi-source partition. |
| /overlays/cloud | Reusable screen coordinates, visibility, ordered or uniform canvas rendering and nearest visible point picking. Buffers are valid until the next update. |
| /view | Demand-driven viewport, resize and DPR, context lifecycle, controlled map camera, pointer/keyboard navigation and Canvas setup. `createDrawMarker` records the first completed frame per view or page (0.21.0) |
| /view/interact | Camera controller over any camera model (maps of a sphere, plane frames, a site's own), transitions and inertia, gestures as a list, `mountCameraView` (0.17.0) |
| /canvas | Projection-aware vector painter for browser and worker canvases, path hit index and draw phase timings |
| /overlays | Project and cluster records, draw and pick count bubbles, place labels and floating callouts, dispersal routes and event footprints, region partitions, and of any geometry what a view needs (`viewGeometry`) |
| /overlays/pick | Points, lines, drawn paths and region painters picked in CSS pixels, in order of priority or nearest; no canvas for points and lines (0.17.0; also from /overlays) |
| /content | Shared content model: worlds (frames, time systems, vocabulary registries), entities and relations, events with comparable measures, dispersals, lineages, region partitions, claims and sources, chrono scales, content packs |
| /content/seeds, /days, /frames, /antimeridian, /nearest, /transform, /repair, /union | Region layers from seeds and fixed blocks, day calendars, nested frames and their converters, cutting at the antimeridian, nearest region, moving a layer into another frame, repair after rounding, union of chosen regions (0.16.0; none re-exported by /content) |
| /content/model, /levels, /sphere-surface | Checks, resolvers and formatters of the content model's provenance, time and nesting fields (`modelProfile`), files per level of detail and their loader, refinement on the sphere (0.17.0; none re-exported by /content) |
| /content/placing, /evidence-chunks, /seed-distance | Points placed from descriptions in words with their placement written out, evidence split into chunks beside an outline and its loader, seed cells under any distance (0.19.0; none re-exported by /content or /content/seeds) |
| /content/search-facets | Provenance facets beside the search index (placement, verification, locator, checked, nature, realm) and the `where` filter they make (0.18.0; not re-exported by /content) |
| /react/content | TimeAxis, EventLedger, EvidenceList, ClaimBadge, DispersalLegend, Datings and RelationList for /content data |
| /react/model | PlacementBadge, PlacementLegend, LocatorCite, VerificationMark, NameCard, TimeText, EraList and NestingDiagram for the fields of /content/model (0.18.0) |
| /react/camera | useCameraView and CameraView over `mountCameraView` (0.19.0; not re-exported by /react) |
| /react | PlanetCanvas: controlled camera, every registered projection, vector picking, terrain Worker |
| /react/hooks | Debounce and frame-sliced mounting hooks without the canvas and terrain engine |
| /react/editor | useVectorEditor over the /editor vector editor |
| /react/popup | MapPopup alone, for hosts that draw their own canvas and do not need the terrain Worker |
| /three | ThreeCanvas and embeddable PlanetObject; unit radius, Y north, prime meridian +Z |
| /three/planet, /three/geometry, /three/stellar, /three/atmosphere | Independent Three.js modules for an existing renderer |
| /three/react | React wrapper for a Three.js canvas |
| /adapters | fromLegacyView/toLegacyView: legacy center is [latitude, longitude] |
| /terrain | ElevationGrid, sampling, procedural terrain, coast/terrain detail, RTIN |
| /data | COG/GeoTIFF, PMTiles, XYZ, Terrain-RGB/Terrarium |
| /data/geotiff, /data/pmtiles, /data/xyz | Individual raster and tile adapters |
| /data/mvt, /data/topojson, /data/terrain-tiles, /data/points | Mapbox vector tiles, TopoJSON, Terrarium/Terrain-RGB tiles and mosaics, CSV/TSV, GPX and KML; no dependency |
| /data/cache, /data/stream | Byte-budgeted LRU with shared cancellable loads, HTTP range reader, bounded and gzip streams, shard prefetch window |
| /data/verified | SHA-256 helpers and hash-pinned file fetch with gzip detection and a Cache Storage refetch |
| /data/bytes | `fetchBytes`: fetch a stored binary and decompress it when the store compressed it, by its leading bytes; `registerStoredDecoder` adds formats (0.20.0). Optional `maximumEncodedBytes` caps the response body and `maximumBytes` caps decoded output (0.21.0) |
| /data/concurrency | FIFO admission slots, bounded ordered map, abort race and abortable delay |
| /data/shards | Hash-prefix, text-prefix and range shard routing; nearest key in a sorted list |
| /data/shapefile, /data/contours | Shapefile reader (.shp, .dbf, .prj reported and never applied, .cpg); contour lines, areas and bands of an elevation grid; no dependency (0.16.0) |
| /render/worker | Serial latest-request worker scheduler and retained worker scene codec |
| /raster, /raster/worker | Maps drawn in a Worker on an OffscreenCanvas and handed to the page as ImageBitmaps, picking asked of the Worker; the page side carries no d3 (0.16.0) |
| /server | Node only: read-only JSON handlers, ETag/304 with gzip and Brotli passthrough, offset cursors, bbox parsing |
| /editor | WorldProject, JSON, history, geodesic brush; vector editing state, commands, validation, snapping and pointer controller |
| /editor/check | Checks of edits by /content: the features read as one partition (`topologyCheck`), repair as one command (0.18.0; not re-exported by /editor) |
| /simulation | cancellable Worker, Euler reconstruction, boundary motion, grid diffusion; illustrative drainage, climate and biomes, physical insolation |
| /projections | 74 more invertible projections for the core registry (interrupted and star maps among them, 0.18.0), the catalogue of all 79, maps cut into lobes declared as data (`defineInterruptedProjection`), bounds measurement for custom ones |
| /geometry/planar | Planar rings: signed area, even-odd point tests on nested and flat rings, cached boxes, ring assembly; the one implementation the editor, labels, content and data modules use (0.23.0) |
| /geometry/simplify | Douglas–Peucker masks and weights of lines and rings, the one implementation of the library; inputs are not mutated (0.23.0) |
| /native | `hasWasm()` and the table of WebAssembly kernels with their TypeScript fallbacks (0.23.0) |
| /terrain/value-noise | Illustrative seeded value-noise terrain as a generator of the terrain generator registry (0.23.0) |
| /production, /production/node, /production/worker, /production/formats, /production/light | Planet asset production: scenes, plugin registry of outputs (pictures, video, GLB, OBJ, STL, textures, height maps), one light and starfield definition; Node writers and a Worker host (0.23.0) |
| /production/gpu, /production/webgpu, /production/webcodecs, /production/wgpu, /production/cuda | Optional renderers and encoders of /production: WebGL2, WebGPU with mapAsync readback, offline WebCodecs video, native wgpu CLI, and CUDA with NVENC for Node (the addon is not in the package: build it or point `ORBCRAFT_CUDA_ADDON` at one; falls back to the CPU path) (0.23.0) |
| /physics | Rigid bodies built from parts: mass properties, thrust wrench, semi-implicit stepping, hinge joints, connection graph and conserving split, structural loads and permanent shape, fatigue, heat, power; materials and fields are authored registries, aerodynamics is illustrative; Rust/WASM kernel with a TS fallback on one contract (0.24.0) |
| /data/bytes/standalone | One file without imports that fetches and decompresses stored bytes, for pages that are not bundled (0.24.0) |
| /projections/catalog | Projection choices for pickers: one `xxxChoice` per projection (79) with English and Chinese names, group and a `load()` that registers it on demand; `projectionChoices`, `projectionGroups`, `groupProjectionChoices`, `projectionChoice` for a site's own, `projectionReady` (0.25.0) |
| /geodesy/obliquity | Mean obliquity of the ecliptic: IAU 1976 (84381.448″, as JPL/NAIF use) and IAU 2006 P03 (84381.406″) constants with sources and time series, `meanObliquity`, `equatorialToEcliptic` and `eclipticToEquatorial`; scientific constants (0.26.0) |
| /styles/* | CSS files, not modules: `tokens.css` (`--oc-*` light and dark), `base.css`, `components.css`, `ui.css`, `themes/{parchment,dark-terrain,dark-scientific,star-chart,print}.css`, all in `@layer oc.tokens, oc.base, oc.components`; style foundation (0.27.0) |
| /themes | Serialisable `MapTheme`, five presets, `themeFor`, `mergeTheme`, `themeFromCss`, `watchColorScheme`, `regionFill`, `labelStyle`; also re-exported by `./overlays`; map themes (0.27.0) |
| /react/ui | `Badge`, `StateMessage`, `Skeleton`; display components (0.27.0) |
| /react/shell | Small router (`Link`, `NavLink`, `navigate`, `usePath`, `useSearchParams`, `LocationProvider`), `SiteShell`, `useLanguage`, `LanguageToggle`, `SearchBox`, `SearchHits`, `EntryCard`, `Chips`; SSR-safe site shell (0.27.0) |
| /react/map-ui | `MapButton`, `MapToolbar`, `ZoomControls`, `ProjectionSelect`, `LayerToggles`, `Legend`, `Swatch`, `ScaleBar`, `FullscreenButton`, `MapCard`, `Drawer`; map controls that know no map (0.27.0) |
| /react/graph | `RelationGraph`, `radialLayout`, `limitNodes`; relation graph (0.27.0) |
| /worlds/fantasy, /worlds/stellaris | Removed in 0.27.0: works' data returned to their sites; `outlineWorldPack` and `terrainWorld` of `./worlds` remain |
| /geodesy | Sphere of an explicit radius and Karney ellipsoid of explicit axes: distances, bearings, destinations, rhumb lines, areas |
| /geodesy/triaxial | Triaxial ellipsoids (`triaxialEllipsoid` of /guides): geodesics, polygon areas, lengths, geodesic lines and circles, rhumb lines (0.15.9) |
| /geodesy/locate | `locateOnSphere`: weighted least squares for places known only by statements (distances, bearings, bounds); an estimate from authored statements, with residuals and sigma (0.16.0) |
| /geodesy/bodies | Radii of 38 real bodies from NAIF pck00011, apart from authored bodies; `bodyShape` for `triaxialEllipsoid` (0.18.0) |
| /guides | Graticules and labels, Tissot distortion, scale bars, night hemisphere and terminator, routes cut at the antimeridian |
| /raster/regions | A Worker service that decodes, draws and picks region layers whole (`serveRegionRaster`, 0.19.0) |
| /labels | One label layout for region, point, line and graticule labels: candidates, ranking, a collision index, all replaceable (0.17.0) |
| /bundler | Build time only: `splitModules()`, a Vite, Rollup and Rolldown plugin that splits d3-geo's and d3-array's single published files into modules, so that a chunk loaded on demand keeps the d3 only it uses (`docs/bundling.md`) |
| /perf | Node only, outside `dist`: `orbcraft-phone-perf` and `measurePages`, phone-like page measurement in Chromium with the site's own Playwright (0.16.0) |
| /perf/steps | Interaction steps (press, drag, wheel, select, key, click, wait, function) shared by `measurePages({interactions})` and sitekit smoke `mapInteraction`; `registerInteractionStep` adds kinds (0.20.0) |
| /site | Node only: vercel.json written, routed and linted, .vercelignore and licensing checks, precompression with the routed extensions, serving and smoke tests; the bin `orbcraft-site` (0.17.0) |
| /worlds | authored example packs and provenance |
| /procedural | procedural gas planet instances, host renderer, settings and baking |
| /integrations | optional independent engine bridges and 3D Tiles module |

Camera is `{longitude, latitude, zoom}` in degrees. Planet requires
`{id, name, radiusM, coordinates: 'body-fixed-east-north-degrees'}`.
Grid is north-to-south row-major Float32Array with width/height and
`bounds: [west,south,east,north]`; bounds identify the end nodes. Missing data is
NaN or explicit noData. Radius/elevation/distance units are metres.
`cogSource` samples the requested end nodes in the TIFF's CRS. PixelIsArea
uses source pixel centres and extends the edge sample to the pixel boundary.
PixelIsPoint uses the georeferenced sample positions. Outside coverage and
interpolation that depends on a NoData sample produce NaN.

`mountCesium(container, planet, camera, quality, assetsBaseUrl)` accepts a base
URL for Cesium's `Assets`, `Widgets`, `Workers` and `ThirdParty` directories.
Relative bases resolve against the document base. Cesium shares this base
across viewers on the page. Omitting it uses the host's Cesium configuration.
The vector bridge expands multipart geometry and nested geometry collections
while retaining polygon holes. A failed conversion leaves the prior layers visible.

PlanetCanvas/ThreeCanvas props share planet, camera, onCameraChange, layers,
terrain, terrainStyle, surfaceLayers, selection, onSelect, quality, style.
VectorLayer is `{id,visible,features}`. A feature has id, GeoJSON geometry,
optional label/fill/stroke/width/opacity/radius. D3 small polygon winding is
explicit; use sphericalMapCollection for appropriate planar inputs.
`onSelect(selection|null, [lon,lat])`; selection contains layerId, featureId,
position. Source coordinates/data remain owned by applications.

`quality: {preset: 'performance'|'balanced'|'quality', ...overrides}` controls
pixelRatio, adaptiveResolution, antialias, sphereSegments, lodMaxLevel,
lodMaxChunks, lodTargetPixels, labelLimit, previewPixels, interactivePixels,
refinePixels and refineDelayMs. resolveQuality validates the public options.
ThreeCanvas additionally accepts `lod: 'sphere'|'quadtree'`, lighting.
Switching antialias rebuilds its renderer while retaining controlled state.

`new PlanetObject(planet)` is a THREE.Group with unit surface radius. Call
setTerrain, setVectors, setSurfaceLayers, setQuality, setStyle and, when using
quadtree, updateLod with camera position transformed into the object's local
coordinates. Host owns placement, scale, orbit/ephemeris, lights, render loop
and disposal. PlanetObject.dispose releases its own geometry/material/texture;
dispose independently composed child modules through their own owners.
Core surfacePosition uses X prime meridian, Y east, Z north in metres;
Three unitPosition uses X east, Y north, Z prime meridian. Convert explicitly.

## Consumer obligations

`temporalScalarLayer(style, frames, time)` builds a continuous scalar overlay
from time-ordered elevation grids. Both renderers sample each grid at its own
geographic bounds before blending values and applying the palette. Gaps in
either contributing frame remain transparent. Three retains the frame textures
while the interpolation fraction changes. Class layers use nearest-neighbor sampling.

Use an `ImageryLayer` to display caller-supplied satellite, day or night imagery
in Canvas or Three. Pass decoded straight-alpha sRGB RGBA bytes as a
`Uint8Array` or `Uint8ClampedArray`. Rows run north to south. Geographic bounds
are `[west,south,east,north]`, include the first and last sample nodes, and can
extend east of 180° for imagery that crosses the antimeridian. Zero-alpha
pixels and positions outside the image leave underlying layers visible.

```ts
import {defineImageryGrid, type ImageryLayer} from '@dajiaohuang/orbcraft'

const imagery: ImageryLayer = {
  id: 'regional-imagery',
  kind: 'imagery',
  opacity: 0.65,
  grid: defineImageryGrid({
    width: 1,
    height: 1,
    bounds: [170, -20, 190, 20],
    rgba: Uint8Array.of(230, 110, 45, 255),
  }),
}
// Pass [imagery] to surfaceLayers, or to PlanetObject.setSurfaceLayers().
```

Layers composite in array order. Preserve the grid object and replace only
the layer when changing opacity to reuse its worker snapshot and GPU texture.
Replace the grid object for new pixel data. Canvas can display imagery over
a transparent base when terrain is omitted. Three composites imagery on the
globe and applies the host's surface lighting to the result. The application
owns imagery sourcing, decoding, dates and attribution.

Homo remains read-only and retains API/database ownership, historical evidence,
terrain sources, uncertainty labels and application UI. Evo retains taxonomy,
fossil records, reconstruction choices and scientific time/source policies.
Solar retains world scale, inertial positions, body orientation and orbit camera.
Keep existing supported paths until their replacement passes relevant tests.
Use the shared public entry for the implementation actually integrated, and
report the exact production call chain. A settings panel or dependency alone
does not count as a completed integration.

Coordinate shared changes with the Orbcraft writer. Consumer agents must not
edit this repository. Report missing API with the exact call site and required
behavior. Each consumer gets its own worktree and branch; preserve canonical
unknown edits and active writers. No deployment or merge is implied.

## Data loading and rendering

Import `ByteCache` and `HttpRangeReader` from `/data/cache`. Identify a
block by resource, immutable version and part. A camera move can request the
same block. Cache shared reads only within the same credential and content
negotiation scope. A caller can abort its subscription independently; the
last departing subscriber aborts the outstanding load. The reader pins a
strong ETag when an immutable asset version is unavailable.

Pass `maxEntries` to bound the entry count as well as the bytes. `peek` and `has`
read without loading or refreshing recency; `peek(key, {touch: true})` also marks
the value most recently used, for a hit served outside `get`. `delete` forgets a value that failed
to decode; a load still in flight for that key settles for its callers but is not
stored. `clear` drops everything and can abort in-flight loads. `set` stores a
value obtained elsewhere, such as a child record that arrived inside its parent's
page. A byte budget of `Infinity` with `maxEntries` gives a count-only cache.

`verifyResponse` checks a response the host fetched itself and returns the
transmitted bytes, the decoded bytes and an unread copy to store, for example in
Cache Storage. `assertSha256` returns the digest it computed. A descriptor may
record `bytes` (the gzip body as stored) and `sourceBytes` (decoded). `bytes` and
`sha256` are checked only when the body arrives gzip encoded, because a browser
may already have decoded a `Content-Encoding: gzip` response; a plain body is
checked against the source values. `createError` receives each failed request,
digest, size or byte limit, including whether the body arrived encoded, and
returns the application's own error. Without `createError` a byte limit throws
`ByteLimitError` (from `/data/stream`) with the plain `Error` name and message.

`lazyOnce(load)` shares one load, such as a manifest, among all callers and
forgets a failed load so the next call retries; `reset()` forces a reload and
`peek()` returns the current load without starting one.

`SharedFlights` runs one load per key for reference-counted holders. Each
`join(key, load)` returns the shared promise and an idempotent `release`. The
last holder to leave aborts a load that has not settled. Cleanups registered
with `onDone`, such as an admission lease, run only once the load has settled
and every holder has released, so the slot also covers each holder's own
validation of the result.

Shared helpers added in 0.10.6:

- `/data/verified`: `isSha256Hex`, `safeRelativePath(path, prefix)`, and
  `fetchVerified` options `timeoutMs`, `contentType` (a `content-type` failure
  for `createError`) and `init` (extra request options such as `redirect`).
  `retryAfterMs(response)` reads `Retry-After`; `fetchWithRetry(input, init,
  options)` retries transient statuses and transport errors, cancelling a
  retried body, and can require an advertised delay.
- `/data/concurrency`: `deadlineSignal(ms, {signal, reason})` links a caller's
  signal to a deadline with a clock recheck (`check`, `remaining`, `clear`);
  `retry(task, {attempts, retryIf, delayMs, signal})`; `WeightedAdmission`
  shares slots between request classes in a weighted round robin.
- `/data/stream`: `readBoundedStream(..., {expectedBytes})` allocates a known
  length once; `readMaybeGzip(body, limits)` decodes only a body that is still
  gzip; `readNdjsonLines(stream, {maxLineBytes})` yields bounded lines.
- `/data/cache`: `ByteCache` takes `maxAgeMs` (per cache, or per `set`/`get`)
  and `ByteCache.count(n)` builds a cache bounded by entries only.
- `/data/shards`: `nearestIndex(keys, value, {descending})` and `floorIndex`.
- `/render/worker`: `WorkerRpc` (ids, cancel messages on abort or deadline, a
  crash fails every pending call) and `LatestRequestGate` (each request owns an
  AbortController that the next one aborts).
- `/server`: `abortOnClose(res)`, `parseByteRange(header, maximumSpan)`,
  `rangeRequestHeaders(range, ifMatch)`, `relayValidator(upstream, res)` and
  extra headers for `sendJson`.
- Root: `nearestLongitude`, `circularMeanLongitude`, `equalAreaCell`,
  `ringWinding` and `rewindForD3`. `/terrain`: `bitmaskBit`, `unpackBitmask`
  and `decodeInt16Grid`.

Added in 0.10.7:

- `mapBounded` rejects with the first failure in time also with
  `waitForRunning` (peers it aborted no longer win by lane order);
  `abortReason` chooses the reason the remaining tasks see.
- `deadlineSignal` takes `controller` to abort a shared controller in place and
  `restart(ms)` to start a fresh budget after a pause. `singleFlight(task)`
  joins overlapping calls.
- `ByteCache.get(..., {abortError})` rejects an aborted subscriber with the
  application's own error.
- `/data/stream` `readDeclaredBody(response, {maximumBytes, contentType})`
  requires a `Content-Length`, allocates it once and checks the body matches.
- `/data/shards` `lowerBound`, `upperBound` (with a key accessor) and
  `nearestIndexLinear` for unsorted values.
- `/render/worker`: `LatestFrameScheduler` option `replaced(request, id)` for a
  waiting request that will never be sent; `Generation` tokens for
  invalidate-everything checks. Root: `antimeridianOffset`.

## Caching (0.10.8)

Every cache in a consumer goes through these tiers; a failed load or a copy
that fails verification is never kept.

- Memory, `/data/cache` `ByteCache<T, K>`: keys are strings, numbers or
  `{resource, version, part}`. Bounded by bytes (`sizeOf`) and/or `maxEntries`,
  `policy: 'lru' | 'fifo'`, `maxAgeMs` per cache or entry. `admit(value, key)`
  stores a clone or frozen copy (or nothing, with `undefined`); `onEvict(value,
  key, reason)` releases GPU textures, file handles or budget reservations.
  `get(key, load, options)` shares one load per key: `abandon: 'abort'`
  (default) aborts it when the last caller left, `'detach'` rejects only the
  leaving caller and still stores the result; `verify(value)` drops a stored
  value that is no longer valid and loads again. `keys()`, `invalidate(match)`,
  `loading(key)`, `peek`, `set`, `delete` and `clear` cover manual control.
  Do not hand-write Map caches, one-slot memos or per-key promise maps.
- `memoLast(compute)` is the one-slot cache for a value derived from the latest
  arguments.
- `CacheGroup(name, {channel})` collects the caches of one dataset or session.
  `clear()` bumps `generation`, aborts `signal` and clears every member; with a
  BroadcastChannel name it also clears the same group in other tabs and
  workers. `onClear` resets state that is not a cache.
- `ByteBudget(limit)` reserves bytes for resources owned outside a cache
  (decoded kernels, GPU buffers); a reservation that does not fit is refused.
- `ConditionalResource(url, {parse, equals})` polls with If-None-Match and
  returns the same value object on a 304 or an equal body, so consumers compare
  by identity.
- Persistent, `/data/persistent` `PersistentByteStore`: immutable bytes in
  IndexedDB under one LRU byte budget (`maxBytes`, a quota fraction and a free
  floor), shared by every tab. `namespaceOf(key)` names the release a key
  belongs to; a record is only returned under its own namespace, and
  `isObsolete(stored, active)` prunes old releases once per active namespace.
  Every phase times out and fails open. `load(key, load, {validate})` validates
  a stored copy (dropping it on failure, never on cancellation) and persists a
  download only after it passed; `schedule` is the bounded write-behind queue.
- Cache Storage: `cacheVerified(cache, url, {verify})` keeps a verified offline
  copy, `networkFirst(url, {cacheNames})` falls back to stored copies, and
  `pruneCacheStorage(prefixes, keep)` deletes old versioned caches.
- HTTP, `/server` `cacheControl(policy)` and `cacheHeaders(browser, cdn)` build
  Cache-Control and a CDN-specific header from named fields instead of strings.

Added in 0.10.9, so no consumer keeps a hand-written memo, lifetime or wrap:

- `/data/cache`: `memoLastReuse(compute(previous, ...args))` reuses the previous
  result's allocations; `memoWeak(compute(keyObject, ...args))` keeps one result
  per key object, released with it; `memoMap(compute)` is a per-scope memo (for
  example one recursion); `memoLastAsync(compute(signal, ...args))` shares equal
  calls and aborts superseded ones; `IdleResource({create, dispose, idleMs})`
  shares a database engine or worker and disposes it after it went idle.
- `/render/worker` `KeyedGenerations` keeps a generation per key (per parent,
  per panel). Root `wrapAngle(value, period = 360, start = 0)` wraps into
  `[start, start + period)`. `/data/stream` `checkContentLength(response, max)`
  rejects an oversized declared length before reading and cancels the body.

Added in 0.10.10, for the last hand-written plumbing:

- `/data/concurrency`: `retry` takes `attemptTimeoutMs` (a deadline per attempt,
  its signal passed to the task); `linkSignals(signals)` derives one child
  signal with `unlink`; `throttle(fn, ms)` with `flush`/`cancel`;
  `VectorAdmission({bytes, rows, ...})` admits a demand once it fits every limit.
- `/data/verified` `fetchJson(url, {maximumBytes, validate, timeoutMs})` for
  unpinned JSON (2xx, bounded, strict UTF-8). `/data/cache`
  `validateRangeResponse(response, {start, end, total, etag, allowFull})`.
- `/render/worker`: `WorkerRpc` also runs over a MessagePort, forwards partial
  replies (`{id, progress}`) to `onProgress`, fails on `messageerror` and calls
  `terminated`; `serveWorkerRpc(handle)` is the worker side with per-request
  cancellation; `LatestRequestGate.begin({deferAbort: true})` returns
  `abortPrevious()` for requests that must join shared loads first.
- Root: `LatestRequest.run(load, publish, discard)` releases superseded results;
  `wrapSigned(value, period)` wraps into (-period/2, period/2]; `wrapAngle` no
  longer adds rounding for inputs already in range. `/data/shards`
  `partitionPoint(length, predicate)`, `/terrain/grid` `countSetBits(bytes)`,
  `/server` `setHeaders(response, headers)`.

Added in 0.10.11:

- `/data/concurrency`: `debounce(fn, ms, {maxWaitMs})` and `frameCoalesce(fn)`
  (one run per animation frame with the latest arguments; an injectable frame
  source for workers and tests), both with `flush`/`cancel`/`pending`.
- `/data/verified`: `fetchJson(url, {errorBody: 'json' | 'text'})` reads a failed
  response's body (bounded by `maximumErrorBytes`) into the status failure as
  `body`/`text`; `readErrorText(response, max)` for other callers.
- `/render/worker`: `LatestFrameScheduler({preempt, abortAfterSend})` aborts
  superseded work only after the newer request was sent; `cancel({abort})`
  overrides `abortOnCancel` for one call.
- `/react`: `useDebouncedValue(value, ms)` and `useDebouncedCallback(fn, ms)`.
- `/terrain/grid` `countSetBits(bytes, bitLength, order)` takes the bit order of
  a partial last byte (default LSB-first).

Added in 0.10.12:

- `/data/concurrency`: `poll(task, ms, {immediate, whenVisible, refreshOn, signal,
  onError})` with joined overlapping runs, `refresh` and `stop`; `frameLoop(tick)`
  calls `tick(elapsedMs, now)` every frame until it returns false or is stopped.
- `/data/verified`: `fetchText(url)`, the text counterpart of `fetchJson`. Both
  take `retry` (the `fetchWithRetry` policy), `acquire` (an admission lease held
  until the body is read), `requireContentLength` and `contentType`; new failure
  kinds `length` and `contentType`.
- `/react/hooks`: the debounce hooks without the canvas and terrain engine.

Added in 0.19.0 (five lines of work merged on `next` from 0.18.0: the content
model and map-only tools; picking and camera views; labels in gestures and
placement quality; the site kit; partitions and region geometry; the
write-ups are `docs/model-0190.md`, `docs/interact-0190.md`,
`docs/labels-0190.md`, `docs/sitekit-0190.md` and `docs/geometry-0190.md`;
sizes against the 0.18.0 tarball: `docs/entry-sizes.md`). Every new option
and field left out behaves as 0.18.0 did, except the correctness fix and the
changes of default marked **Fixed** and **Changed** below: holes regrouped by
containment (#130), `tapPick` added whenever `onPick`/`onHover` is given,
`fit` keeping a turned map's bearing, the graticule's `convergence` and
`limb` rules on by default, `nestedLayout` refusing lengths that leave no
room, and what some imports weigh without their new options.

New entries (each in `package.json` `exports` with its types;
`tests/unit/package-layout.spec.ts` and `tests/browser/package.spec.ts`
check every entry): `./react/camera` (peer React), `./content/placing`,
`./content/evidence-chunks`, `./content/seed-distance` and `./raster/regions`,
all in `dist`. `./content` re-exports none of them, `./content/seeds` none of
`./content/seed-distance`, `./raster` and `./raster/worker` none of
`./raster/regions` (types only: `RegionRasterParams`, `RegionRasterLayer`),
`./react` none of `./react/camera`.

New exports, by entry:

- `/content/placing`: `placeDescribed`, `placedRef`, `PLACE_DESCRIBERS`,
  `bearingOf`, `lineAnchor`; the types `BuiltInPlaceDescription`, `Compass`,
  `DescribeContext`, `DescribedPlace`, `PlaceDescriber`, `PlaceDescription`,
  `PlacedPoint`, `PlacingFrame`, `PlacingOptions`, `PlacingResult`.
- `/content/evidence-chunks`: `splitEvidence`, `createEvidenceLoader`,
  `evidenceChunkOf`, `evidenceBucket`, `EVIDENCE_MANIFEST_FORMAT`; the types
  `Evidence`, `EvidenceChunkEntry`, `EvidenceLoader`, `EvidenceManifest`,
  `EvidenceSplitOptions`.
- `/content/model`: `sourcePointers`, `formatSourcePointer`, `placeGroups`,
  `placementDescription`, `PLACEMENT_DESCRIPTIONS`, `placeGeometryProblem`,
  `relativeBounds`, `formatRelativeSpan`; the type `FoundPointer`.
- `/content` (types and fields): `SourcePointer`, `ContentEntity.cites`,
  `NameRecord.cites`; `PlaceGeometry`, `PlaceRef.geometry` (a line or area
  place, `position` stays its anchor); `AgeInterval.relativeOlder` and
  `relativeYounger`; `PlacementBasisDefinition.description`;
  `outlineContentPack(pack, {locators: true})` keeps located links as `cites`.
- `/content/frames`: `sectionLayout`; the types `NestLength` (`padding` and
  `header` as a share or `{abs: n}`), `SectionLayoutOptions`; cells carry
  `side`.
- `/content/union`: `nestRings`.
- `/content/seeds`: `SeedPartitionOptions.cells` (types `PartitionCells`,
  `PartitionCellsInput`, `PartitionCellPath`); `PartitionSeed.kind`,
  `weight`, `props`; `PartitionBlock.props`.
- `/content/seed-distance`: `distanceCells`, `weightedDistance`,
  `warpedDistance`, `barrierDistance`; the types `DistanceCellsOptions`,
  `PartitionDistance`.
- `/content/frames` `FrameLink` `{kind: 'cylindrical', projection:
  'equirectangular' | 'mercator' | 'equal-area' | 'miller',
  standardParallel, centralMeridian, origin, unitsPerDegree}`, chained by
  `frameConverter`.
- `/overlays/pick` (also from `/overlays`): `pickAll`, `mapPicker`,
  `shapePicker`, `screenShape`, `insideRings`, `pickArea`, `areaPicker`,
  `domPicker`; the types `PickedItem`, `ScreenShape`, `ScreenArea`,
  `ShapePickerOptions`, `DomPickerOptions`; `pickFirst` and `pickNearest`
  take pickers of different items (the union of their items).
- `/overlays`: `polarKey`; `PolarRings` (type `PolarMode`) gains `'north'`,
  `'south'` and `(geometry) => mode`.
- `/view/interact`: `cameraViewGestures`, `isTapPick`;
  `mountCameraView({pick: {travelLimit}})`; `controller.fit(bounds, {margin,
  bearing})` and `CameraModel.fit(…, bearing)`; `wheelZoom({inertia: true |
  {durationMs}})` (default off).
- `/react/camera`: `useCameraView`, `CameraView`; the types
  `CameraViewProps`, `UseCameraView`, `UseCameraViewOptions`.
- `/labels`: `createLabelLayoutCache`, `graticuleProjectionCache`,
  `withFallbacks`, `shrinkOrShift`, `labelVariant`,
  `visibleRegionLabelCandidates`, `visibleRegionPieces`, `piecePole`; the
  types `GraticuleEdge`, `GraticuleProjectionCache`, `LabelFallbackOptions`,
  `LabelInteraction`, `LabelLayoutCache`, `LabelLayoutCacheCall`,
  `LabelLayoutCacheOptions`, `LabelLayoutCacheStats`, `LabelLayoutMode`,
  `LabelProjector`, `LabelStreamSink`, `LabelVariant`, `RegionLabelGeometry`,
  `RegionLabelSource`, `VisibleRegionOptions`;
  `graticuleLabelRequests({edges, convergence, limb, cache})`;
  `regionLabelCandidates({around, aroundCost})`. `LabelProjection` is an
  interface a d3 `GeoProjection` satisfies; `regionLabelAnchors` takes a
  `RegionLabelSource` (readonly coordinates, or anything with a `geometry`).
- `/raster/regions`: `serveRegionRaster`; the types `RegionRasterData`,
  `RegionRasterLayer`, `RegionRasterOptions`, `RegionRasterParams` (the last
  two also from `/raster`); `MapRasterService.pick` (optional).
- `/site`: `mapInteraction`, `buildInputs`, `brotliFolders`,
  `precompressState`, `checkNamesOnly`, `namesOnlyAudit`,
  `NAMES_ONLY_FIELDS`, `siteServeConfig`; the types `BuildInput`,
  `MapInteractionContext`, `MapInteractionOptions`, `NamesOnlyOptions`,
  `PrecompressState`, `SmokeShot`; `SmokeOptions.mark` and `screenshotAt`,
  `SmokeRoute.screenshot`, `SmokeCheck.interacts`,
  `SmokePageResult.screenshots`; site.config `namesOnly` and `deploy: false`;
  `checkVercelIgnore({buildCommand})`.
- `/perf`: `pagePaths` (reads page paths MSYS rewrote), `browserPid`; failed
  runs recorded as samples `{error}` (`onFailure`, rows `failed`).
- `/bundler`: `routePreload`, `routePreloadTable`, `routePreloadScript`,
  `routeTest`; the types `RoutePreload`, `RoutePreloadOptions`,
  `RoutePreloadPlugin`, `RoutePreloadRow`; `measureFirstScreen({route})`
  reads `.vite/route-preload.json`.

- **Fixed: holes nested by containment (#130)** (docs/geometry-0190.md).
  `dissolveTopologyLayer` and so `dissolveRegions`, `unionRegions` and
  `unionRegionGroups` gave a hole to the smallest outline holding a point of
  the hole; with an island in a lake on land that point could be on the
  island, which then took the lake as its hole (d3 filled the sphere round
  it). A hole now belongs to the smallest outline **larger than the hole**
  that holds it, at any depth, on the plane and in lon/lat. `seedPartition`
  and `splitAtAntimeridian`, right in practice, take the same size test.
  `nestRings(geometry | rings)` (`/content/union`) nests rings from elsewhere
  by containment whatever their winding. Not changed: the drainage basins of
  `src/simulation/hydrology.ts` can still give a pond on an island to the
  wrong ring.
- **Changed: `mountCameraView` adds `tapPick` whenever `onPick` or `onHover`
  is given** (#117), also after a listed `gestures` (after `doubleTapZoom`);
  `gestures: []` with `onPick` is picking only. A list that already holds a
  `tapPick` together with `onPick` answers a tap twice and gets a
  development warning. `mountCameraView` +243 B gzip (+541 minified).
- **Changed: `fit` keeps a turned map's bearing**: `rotatingCameras(model).fit`
  fits the turned outline (64 samples per edge, two passes on a sphere);
  `bearing: 0` turns north up first, as 0.18.0 did. `rotatingCameras,
  mapCameras` +404 B gzip (+849 minified).
- **Changed: graticule labels refuse more candidates by default**:
  `graticuleLabelRequests` drops a meridian candidate where a neighbouring
  meridian passes nearer than `convergence` × the label's width (default 1)
  and, with a clip angle, candidates beyond `clipAngle − limb` degrees from
  the centre (default `limb: 15`). **`convergence: false, limb: false` is
  0.17.0's and 0.18.0's behaviour.** `edges: 'split'` or a list sets the
  edges per kind (default `any`, as before). `graticuleLabelRequests` +913 B
  gzip (+2,001 minified).
- **Changed: `nestedLayout` refuses lengths that leave no room**: a share of
  padding ≥ 0.5, header ≥ 1, both ≥ 1 or negative throws a `RangeError`
  naming `{abs: n}`; valid options lay out the same cells. `NestingDiagram`
  takes cells laid out beforehand; +320 B gzip (+723 minified).
- **Placing from descriptions** (`/content/placing`, #135): centre, tenths of
  a region, beside (distance and bearing), between, stacked, or stated; each
  point gets a `Placement` with the description written out in English and
  Chinese, problems are returned rather than thrown; describers are
  pluggable. **Evidence chunks** (`/content/evidence-chunks`, #119): claims
  and sources split into packs by an FNV-1a bucket (or `chunkOf`) with a
  manifest of sizes and SHA-256; the loader fetches each chunk once.
- **Model**: `cites` on entities and names (#131, #139), place shapes (#141),
  `placeGroups` (#137), placement descriptions for readers (#129), two-ended
  relative spans (#153), `sectionLayout` (#115). `modelProfile` +767 B gzip
  (+2,533 minified), `outlineContentPack` +383 (+893).
- **Picking and camera views**: pickers of mixed items, `pickAll`,
  `mapPicker` (#114); `shapePicker`/`areaPicker` answer as the canvas's
  even-odd test without a canvas, `domPicker` uses the browser's hit test
  (#126); `./react/camera` (#127); wheel inertia (`wheelZoom({inertia})`,
  off by default; `wheelZoom` +174 B gzip, +321 minified).
- **Labels**: `createLabelLayoutCache` (`full`, `incremental`, `sticky`; at
  rest exactly `layoutLabels`), `graticuleProjectionCache` (#122, #148);
  `withFallbacks`/`shrinkOrShift` (#118); `visibleRegionLabelCandidates`
  (#152); d3 projections type-check as `LabelProjection` (#116, #136).
  `layoutLabels` is unchanged; `./labels` whole 7.7 → 14.3 kB gzip.
- **Site kit**: the smoke canvas check waits for the first frame (#120),
  screenshot timing (#146), `mapInteraction` (#128); `check` follows the
  build's inputs (#124), knows unprecompressed builds (#143), checks
  names-only over the build (#138) and sites with `deploy: false` (#147);
  `./perf` records crashed pages (#121) and reads Git Bash paths (#134);
  `./bundler` `routePreload` (#132). Node only: `./site` +4,594 B gzip,
  `./bundler` +918.
- **Geometry**: seed cells under any distance (`cells`, `distanceCells` and
  its hooks, #150); seed fields into regions (#142); polar caps by pole or by
  a function (#125); region maps drawn whole in a Worker
  (`serveRegionRaster`, #154); cylindrical `FrameLink` (#149).
  `seedPartition` +353 B gzip (+752 minified); `frameConverter` +480 (+1,658:
  the cylindrical link kinds are data and are not shaken out); the painters
  +33 to +79 (`polar` modes).
- **Known limits**: no pitch (docs/interact-0190.md says why); the incremental
  label layout recognises only a common offset (a turn or a zoom lays out in
  full); `distanceCells` costs about 32 times a plain Voronoi partition, so
  use it only for a distance hook; hydrology's basin holes as above; search
  does not index `cites`; `useCameraView` does not follow `gestures`,
  `inertia` or `camera` after mount.

Added in 0.18.0 (five lines of work merged on `next` from 0.17.0: bodies,
spherical seed partitions and portable refinement; React model components,
search facets and the site kit; editing and camera interaction; drawing and
labels; interrupted and star maps, more projections and GLSL inverses; the
write-ups are `docs/bodies-0180.md`, `docs/ui-0180.md`, `docs/edit-0180.md`,
`docs/render-0180.md` and `docs/proj-0180.md`; sizes against the 0.17.0
tarball: `docs/entry-sizes.md`). Every new option and field left out behaves
as 0.17.0 did, with the changes of behaviour marked **Changed** below: the
painters' reading of rings round a pole (`polar` defaults to `'nearer'`),
spherical `seedPartition` cells past 89°, the bytes of `sphereSurface`,
`VectorEditor.execute` returning false for a rejected step, and what some
imports weigh without their new options.

New entries (each in `package.json` `exports` with its types;
`tests/unit/package-layout.spec.ts` and `tests/browser/package.spec.ts`
check every entry): `./react/model` (peer React), `./content/search-facets`,
`./editor/check`, `./geodesy/bodies` and seven GLSL inverses
`./gpu/sinusoidal`, `./gpu/wagner-6`, `./gpu/kavrayskiy-7`, `./gpu/eckert-4`,
`./gpu/eckert-6`, `./gpu/natural-earth-2`, `./gpu/hammer` (17 in all), all in
`dist`; and under the existing `./projections/*` 29 more ids (74 in all):
`interrupted-homolosine`, `interrupted-mollweide`, `interrupted-boggs`,
`interrupted-sinusoidal`, `berghaus`, `peirce-quincuncial`,
`gringorten-quincuncial`, `baker`, `bromley`, `fahey`, `homolosine`, `august`,
`bottomley`, `collignon`, `eisenlohr`, `foucaut-sinusoidal`, `ginzburg-4`,
`ginzburg-5`, `ginzburg-8`, `guyou`, `hill`, `hufnagel`, `hyperelliptical`,
`lagrange`, `larrivee`, `laskowski`, `rectangular-polyconic`,
`van-der-grinten-2`, `van-der-grinten-3`. `./content` re-exports none of
`./content/search-facets`, `./editor` none of `./editor/check`, `./geodesy`
and `./guides` none of `./geodesy/bodies`, `./react/content` none of
`./react/model` (`tests/unit/shaking-0180-*.spec.ts`, `bodies-0180.spec.ts`).

New exports, by entry:

- `.`: the names and labels of the 29 new maps (`augustName`, `augustLabel`,
  … `vanDerGrinten3Name`, `vanDerGrinten3Label`, one pair per id, the id in
  camel case); `projectionNames` and `projectionLabels` hold them. The type
  `Camera` gains the optional `bearing` (degrees clockwise from north of the
  direction that points up; type only).
- `/projections`: `defineInterruptedProjection`, `interruptedRaw`,
  `lobeClip`, `lobedProjection`, `lobeReading`, `lobeOf`, `seamsOfLobes`,
  `interruptedFrame`, `quincuncialStar`, `quincuncialSeams`, `berghausStar`,
  `berghausSeams`; the frames `interruptedHomolosineFrame`,
  `interruptedMollweideFrame`, `interruptedBoggsFrame`,
  `interruptedSinusoidalFrame` and the 23 pseudocylindrical frames of #9
  (`bakerFrame`, `boggsEumorphicFrame`, `bromleyFrame`,
  `crasterParabolicFrame`, `eckert1Frame`, `eckert2Frame`, `eckert3Frame`,
  `eckert5Frame`, `eckert6Frame`, `faheyFrame`, `foucautFrame`,
  `homolosineFrame`, `kavrayskiy7Frame`, `millerFrame`,
  `mtFlatPolarParabolicFrame`, `mtFlatPolarQuarticFrame`,
  `mtFlatPolarSinusoidalFrame`, `naturalEarth2Frame`, `nellHammerFrame`,
  `pattersonFrame`, `timesFrame`, `wagner4Frame`, `wagner6Frame`, also from
  `/projections/frames`), each registered by its map's `register()`; the names
  and labels as in `.`; the types `InterruptedOptions`, `Lobe`, `Lobes`,
  `LobeClip`, `SeamLayout`; `ProjectionFrame.shape` may be `'interrupted'`.
- `/projections/<id>` for each new id: `definition`, `register` (as every
  `/projections/<id>`).
- `/gpu`: `glslInverseIds` and `loadGlslInverse` know the seven new ids;
  `/gpu/<id>`: `inverse` (a `GlslInverse`).
- `/geodesy/bodies`: `bodyPresets`, `bodyPreset`, `bodyShape`,
  `volumetricRadius`, `PCK00011`; the types `BodyPreset`, `BodyRadii`.
- `/guides`: `subsolarPoint`, `starDirection`, `solarDeclination`.
- `/overlays`: the option `polar` (type `PolarRings`: `'nearer' | 'd3' |
  false`) of `drawRegions`, `warmRegionPaths`, `createRegionPainter` and
  `featurePaths`, and `woundForSphere(geometry, polar)`;
  `RegionPaintStyle.labelLayout`; the type `RegionLabelRequest`.
- `/labels`: `curvedLabelCandidates`, `glyphAdvances`, `drawGlyphs`; the types
  `CurvedLabelCandidates`, `CurvedLabelOptions`; `LabelRequest.parts` and
  `gap`, `PlacedLabel.box`; `graticuleLabelRequests({seamLabels: 'both',
  minSpacingPx, inset})`.
- `/raster`, `/raster/worker`: a Worker `draw` may return `{hits, labels}`
  (type `RasterDrawn`); `RasterFrame.labels`.
- `/editor`: `sharedVertices`, `moveSharedVertex`, `insertSharedVertex`,
  `deleteSharedVertex`, `splitRegion`, `joinRegions`, `sharedTopology`,
  `splitTool`, `joinTool`, `withParts`, `createSnapIndex`, `editorGesture`;
  the command `replace-features`; the types `EditTopology`, `EditTool`,
  `EditToolContext`, `EditCheck`, `EditProblem`, `FeatureVertex`,
  `SnapExclude`, `SnapIndex`, `SplitOptions`, `SplitToolOptions`,
  `EditorGestureOptions`; `VectorEditorOptions.topology`, `tools`, `check`,
  `checkPolicy`; `VectorEditor.setTool`, `deleteSelection`, `setDraft`,
  `newId`, `fail`, `error`, `problems`; `SnapOptions.exclude` takes a list and
  `snapPointer` an `index`.
- `/editor/check`: `topologyCheck`, `featuresAsRegions`, `repairFeatures`; the
  type `TopologyCheckOptions`.
- `/view/interact`: `rotatingCameras`, `rotateGesture`;
  `CameraController.zoomGesture`, `endGesture(fling, time, zoomFling)`,
  `InertiaOptions.zoom`; the types `RotateGestureOptions`,
  `ZoomInertiaOptions`.
- `/react/model`: `PlacementBadge`, `PlacementLegend`, `placementBases`,
  `LocatorCite`, `VerificationMark`, `NameCard`, `TimeText`, `EraList`,
  `NestingDiagram`, `PLACEMENT_GLYPHS`, `VERIFICATION_GLYPHS`, `SR_ONLY`,
  `locatorCheckLabels`, `nameCardLabels`, `verificationLabels`; the types
  `PlacementBadgeProps`, `PlacementLegendProps`, `LocatorCiteProps`,
  `LocatorFormatter`, `VerificationMarkProps`, `NameCardProps`,
  `TimeTextProps`, `EraListProps`, `NestingDiagramProps`.
- `/content/search-facets`: `searchFacetsOf`, `facetFilter`, `facetCounts`,
  `facetRefs`, `mergeSearchFacets`, `PROVENANCE_FACETS`,
  `SEARCH_FACETS_FORMAT`, `placementFacet`, `verificationFacet`,
  `locatorFacet`, `checkedFacet`, `natureFacet`, `realmFacet`; the types
  `FacetDefinition`, `FacetContext`, `FacetSelection`, `SearchFacets`.
- `/content`: `SearchQueryOptions.where(doc, ref)` in `searchContent` and
  `createScanSearch`.
- `/site`: `implicitRedirect`, `measureFirstScreen`, `htmlFirstScreen`,
  `staticImports`, `FIRST_SCREEN_BUDGET`, `measureSite`, `checkPerfBudgets`;
  the types `FirstScreenBudget`, `FirstScreenFile`, `FirstScreenKind`,
  `FirstScreenOptions`, `FirstScreenReport`, `PerfBudget`, `PerfMeasure`,
  `PerfMeasureModule`, `SitePerfOptions`; `routeVercel` models `cleanUrls`,
  `trailingSlash` and folder indexes (`VercelResponse.implicit`);
  `SiteChecker.applies`; the checker `first-screen`; the bin
  `orbcraft-site size [--json]` and `orbcraft-site perf [--runs] [--preset]
  [--pages] [--origin] [--json file]`.

- **Changed: the painters read rings round a pole** (docs/render-0180.md).
  `drawRegions`, `warmRegionPaths`, `createRegionPainter`, `featurePaths` and
  `woundForSphere` take `polar`, **default `'nearer'`**: a ring that winds once
  round the pole axis bounds the cap round the nearer pole, two bound the band
  between them, whichever way they run (the reading of `ringWinding`,
  `rewindForD3` and `windForSphere` of 0.17.0). On geometry-0170's 96 polar
  polygons, drawn unsplit, 57 were filled wrong by 0.17.0's planar reading and
  0 are now. **`polar: false` is 0.17.0's reading**; `polar: 'd3'` reads such
  rings as they run (the cap on their right), for polar regions larger than a
  hemisphere. Rings that do not wind round a pole, and layers already split at
  the antimeridian, are drawn exactly as before. Each reading keeps its own
  cached paths. Weight, paid also without the option: `woundForSphere` +372 B
  gzip, `featurePaths` +397, `drawRegions` +615 and `createRegionPainter` +801
  (of which +161 is the lobed branch of the view culling, below, and
  `createRegionPainter`'s also `labelLayout`).
- **`RegionPaintStyle.labelLayout`**: the region painter hands its labels as
  `./labels` requests to a layout (`layoutLabels` has that shape), so region
  and point labels share one collision set; without it the painter places
  its own labels as before. The painter imports nothing of `./labels`.
  `drawRegions` labels are still placed without collision.
- **`./labels`: boxes of several parts, curved labels, graticule seams**:
  `LabelRequest.parts` gives the boxes a candidate covers (each tested against
  the canvas and the index, grown by the gap), `gap` a least gap per request;
  `curvedLabelCandidates` places glyphs along a line of pixels (`maxTurn`,
  `upright`, `offset`), `glyphAdvances` and `drawGlyphs` measure and draw them.
  `graticuleLabelRequests({seamLabels: 'both'})` labels a meridian on both
  sides of a map's seam (`data.side`), `minSpacingPx` (a number or `[across,
  down]`) sets the requests' gap (#16). Requests without the new fields lay
  out as before. `layoutLabels` +282 B gzip, `graticuleLabelRequests` +287;
  the grid index is unchanged.
- **`./raster`**: a Worker's `draw` may return `{hits, labels}`; the label boxes
  reach the page as `RasterFrame.labels`, for the page's own layout to keep
  out. A `draw` that returns hits works as before. `serveMapRaster` +59 B gzip.
- **Changed: spherical `seedPartition` past 89°** (docs/bodies-0180.md): a cell
  that reaches past the gnomonic square is cut again on the sphere, so masks
  whose seeds lie on one side, masks with one or two seeds and lunes are
  partitioned instead of refused (`RangeError` in 0.17.0). Cells that fit are
  computed as before, to the bit; a border ending at a pole no longer
  subdivides on its undefined longitude. `seedPartition` +699 B gzip, paid
  also by plane-only users (the same module).
- **Changed: `sphereSurface` gives the same bytes on every engine**: it uses
  sin, cos, tan, atan2 and acos made of exactly rounded operations only (an
  internal module), so a refinement made in Bun replays to the same bytes in
  Node (tested by SHA-256). Its points move from 0.17.0's by at most 9.7e-13°;
  recipes of 0.17.0 replay within that. 400 regions refined on the sphere at
  0.5° take 35–38 ms (24–26 ms in 0.17.0); `sphereSurface` +622 B gzip. The
  plane surface is unchanged.
- **`subsolarPoint`, `starDirection`, `solarDeclination`** (`/guides`, #18):
  where a star stands at the zenith on a sphere or triaxial body
  (planetographic: the star's direction; planetocentric: the point whose
  normal points at it), its inverse, and sin δ = sin ε sin Ls. `./guides`
  +220 B gzip; the earlier probes are unchanged.
- **`/geodesy/bodies`**: radii of 38 bodies from NAIF's pck00011 (the Sun, the
  planets, Pluto, Ceres, Vesta and 28 moons), in metres, each with `source:
  'pck00011'`; `bodyShape(idOrBody, latitude)` takes a preset id or an
  authored `BodyRadii` alike for `triaxialEllipsoid`. Eris, Haumea and
  Makemake have no shape in the kernel and are not given. Scientific presets
  and authored bodies stay apart: nothing is added to the table.
- **Editing** (docs/edit-0180.md): topology-keeping edits on exactly
  coincident vertices (`sharedTopology` in `VectorEditor`, or the functions on
  their own), `splitRegion` / `joinRegions` and their tools, pluggable tools
  (`tools`, `setTool`), checks per step of the history (`check`,
  `checkPolicy: 'report' | 'reject'`; `./editor/check`'s `topologyCheck` runs
  `./content`'s region topology on the features), a snap index for drags and
  hovers that answers exactly as `snapPointer` without it, and
  `editorGesture(editor)` for `attachGestures` / `mountCameraView` (a press
  the editor takes does not pan). Every edit is the new plain-data command
  `replace-features`. **Changed**: `editor.execute(command)` returns false for
  a step `checkPolicy: 'reject'` refused (it returned nothing). An editor that
  uses none of these behaves as before. Weight: `VectorEditor` +2.1 kB gzip
  (the snap index and the new members, also without them; `./react/editor`
  with it), `execute` and the state functions +112 B (`replace-features`),
  `decodeProject, encodeProject` +164 (the id list of the 29 new maps).
- **Camera** (`./view/interact`): `Camera.bearing`, `rotatingCameras(model)`
  turns any camera model (pan and anchored zoom stay exact; `fit` shows the
  rectangle north up), `rotateGesture` (twist, modifier drag, Shift + arrows;
  not in `defaultGestures()`), and zoom inertia after a pinch
  (`InertiaOptions.zoom`, on by default; `inertia: {zoom: false}` turns it
  off). A camera without a bearing is the model's to the byte.
  `createCameraController` +363 B gzip, `mountCameraView` +360.
- **Interrupted and star maps** (docs/proj-0180.md): seven maps cut into lobes
  as ordinary projections of the registry, projecting and inverting like
  d3-geo-projection's (the four interrupted to the bit), cut at their seams by
  `lobeClip`; `defineInterruptedProjection({id, name, raw, lobes})` declares a
  layout of one's own as data in d3's form. The view culling knows the four
  interrupted maps (`sphereView(...).lobed`); the three star maps are drawn
  whole (`cullingState` `off`). A lobed map's `register()` costs two requests
  on first use (the lobes chunk is shared). `/overlays viewGeometry` +161 B
  gzip (the lobed branch), paid by every map.
- **29 more projections, 74 in all; 23 more frames**: the new ids above, with
  names, labels, bounds and `centreScale`; baker, bromley, fahey and
  homolosine have pseudocylindrical frames, 18 are culled by caps, the lobed
  maps as above. 23 maps of the catalogue that the culling did not recognise
  (#9) now have frames registered by their `register()`. Weight:
  `/projections` whole 10.7 → 22.2 kB gzip, `registerExtendedProjections`
  6.7 → 16.6 kB, `. projectionNames` 1,724 → 2,522 B, `. projectionLabels`
  +736 B, `.` whole +1,566; a single name or `createProjection` is unchanged.
- **GLSL inverses: 17** (7 new), each held pixel by pixel to `invertPoint` in
  headless Chromium within the `accuracy` its module states; `/gpu` +783 B
  gzip (seven more loaders).
- **`/bundler` renames Rolldown placeholders with `$`**: `copySharedChunks`
  (`src/bundler/rename.ts`) matches `[\w$]+`, so a placeholder such as
  `!~{00$}~` is renamed too.
- **`/react/model`** (docs/ui-0180.md): one export per component, rendering the
  fields of `./content/model` with its formatters; no styles beyond layout
  (`oc-*` classes, `data-*` attributes); shape and text carry every meaning,
  `NestingDiagram` is a keyboard-operable `tree`. Extension points: bases and
  locator kinds from a profile, glyphs and labels by id, locator formatters,
  `renderClaim`, `renderRef`, `renderCell`. `./react/content` is unchanged.
- **`/content/search-facets` and `where`**: placement, verification, locator
  kind, checked, claim nature and realm as facets beside the full-text index
  (`orbcraft.facets/v1`, JSON-safe), never in it; `facetFilter` makes a
  `where` for `searchContent` and `createScanSearch` (the scan asks before it
  reads a document). A `FacetDefinition` adds a facet. `searchContent` and
  `createScanSearch` +19 and +28 B gzip.
- **`/site`**: `routeVercel` models `cleanUrls`, `trailingSlash` and folder
  indexes (the 308s of `implicitRedirect`; modelled on Vercel's documentation
  and routing utilities, not checked against a deployment; legacy `routes`
  still not); `measureFirstScreen` and the `first-screen` checker hold the
  entry and its static imports to a budget (default 160 KiB, sizes as sent);
  `orbcraft-site perf` measures pages with `./perf` (median FCP, LCP, TBT,
  bytes, requests) against `perf.budgets`. **It is not Lighthouse: no score,
  no CLS.** `./site` whole +2,583 B gzip, `runSiteChecks` +1,952.
- **Known limits**: no pitch (tilt); no inertia of the wheel itself; `fit` with
  a bearing fits the rectangle north up; a turned Equal Earth (a map whose clip
  rectangle the culling cannot carry back) is not culled; polyhedral and
  butterfly maps, Cassini and two-point equidistant are not in the catalogue;
  the star maps take no part in the culling; the painters' picking and label
  points still read a polar cap as its planar figure; `joinRegions` refuses
  two regions that share two stretches of border.

Added in 0.17.0 (five lines of work merged on `next` from 0.16.0: one label
layout engine, the site kit, cameras, gestures and picking, the content model's
provenance, time and nesting, and spherical geometry, masks, encodings and
levels of detail; the write-ups are `docs/labels-0170.md`,
`docs/sitekit-0170.md`, `docs/interact-0170.md`, `docs/model-0170.md` and
`docs/geometry-0170.md`; sizes against 0.16.0: `docs/entry-sizes.md`). Every
new option and field left out behaves as 0.16.0 did, with the changes of
behaviour marked **Changed** below: `ringWinding` and `rewindForD3` on rings
round a pole, a pack that declares a text policy validated without
`modelProfile`, and what some imports weigh without their new options.

New entries (each in `package.json` `exports` with its types;
`tests/unit/package-layout.spec.ts` and `tests/browser/package.spec.ts`
check every entry): `./labels`, `./view/interact`, `./overlays/pick`,
`./content/model`, `./content/levels`, `./content/sphere-surface` (browser)
and `./site` (Node only), all in `dist`, and the bin `orbcraft-site`
(`scripts/site.mjs`, Node or Bun, outside `dist`; it loads `dist/site.js`).
`.`, `./content`, `./view` and `./geodesy` re-export none of them;
`./overlays` re-exports `./overlays/pick` (`tests/unit/shaking-0170-*.spec.ts`).

New exports, by entry:

- `/labels`: `layoutLabels`, `gridLabelIndex`, `listLabelIndex`,
  `placedLabelBoxes`, `labelProjector`, `pointLabelCandidates`,
  `lineLabelCandidates`, `regionLabelAnchors`, `regionLabelCandidates`,
  `graticuleLabelRequests`, `graticuleRuns`, `REGIONS_FIRST`, `POINTS_FIRST`,
  `POINT_LABEL_POSITIONS`; the types `LabelBox`, `LabelCandidates`,
  `LabelRequest`, `PlacedLabel`, `LabelIndex`, `LabelIndexFactory`,
  `LabelCost`, `LabelLayoutOptions`, `LabelProjection`, `PointLabelPosition`,
  `PointLabelOptions`, `LineLabelOptions`, `RegionLabelAnchor`,
  `RegionAnchorGenerator`, `RegionAnchorOptions`, `RegionCandidateOptions`,
  `GraticuleLabelData`, `GraticuleRequestOptions`.
- `/view/interact`: `createCameraController`, `mountCameraView`,
  `mapCameras`, `planeCameras` (the function of `/view`),
  `interpolateCamera`, `attachGestures`, `defaultGestures`, `dragPan`,
  `pinchZoom`, `wheelZoom`, `keyboardNav`, `doubleTapZoom`, `tapPick`; the
  types `CameraChangeSource`, `FrameScheduler`, `InertiaOptions`,
  `CameraTransition`, `CameraControllerOptions`, `CameraController`,
  `GestureContext`, `Gesture`, `AttachGesturesOptions`, `WheelZoomOptions`,
  `KeyboardOptions`, `DoubleTapOptions`, `PickGestureOptions`,
  `CameraViewFrame`, `CameraViewOptions`; `CameraModel` (of `/view`) gains the
  optional `fit`, `interpolate` and `wraps`.
- `/overlays/pick` (and `/overlays`): `pickPoint`, `pickLine`, `screenLines`,
  `pathPicker`, `regionPicker`, `pointPicker`, `linePicker`, `pickFirst`,
  `pickNearest`, `hitPath`; the types `PickKind`, `PickHit`, `Picker`,
  `ScreenPoint`, `ScreenLine`, `PathHit`.
- `/overlays`: `borderClasses`, `borderKinds`; the types `RegionBorderStyle`,
  `RegionBorderGroup`, `RegionBorderClasses`; the style
  `RegionPaintStyle.borderClasses` of `createRegionPainter`.
- `/raster`, `/raster/worker`: `RasterHit.line` and `width`,
  `MapRaster.pick(pixel, {tolerance})`.
- `/content/model`: `modelProfile`, `modelProblems`, `modelRules`,
  `MODEL_PROFILE`, `textPolicyProblems`, `NAMES_ONLY_MAX_LINE`,
  `resolveRelativeTimes`, `relativeInterval`, `formatRelativeTime`,
  `eraInterval`, `checkOrdinalCalendar`, `formatLocator`, `locatorField`,
  `locatorKind`, `locatorProblems`, `LOCATOR_KINDS`, `regionPlacement`,
  `comparePlacements`, `placementLabel`, `placementBasis`,
  `PLACEMENT_BASES`, `realmTree`, `placeStacks`, `nameRecordsFrom`; the types
  `ResolvedTimes`, `PlaceStack`, `RelativeBounds`, `NameTableEntry`,
  `NameTableOptions`.
- `/content`: `eraAt`, `MODEL_PROFILE`; the types `Placement`,
  `PlacementBasis`, `KnownPlacementBasis`, `CitationLocator`,
  `KnownLocatorKind`, `PlaceLevel`, `NameVerification`, `RealmInfo`,
  `PackTextPolicy`, `RelativeTime`, `OrdinalCalendar`, `OrdinalEra`,
  `AuditRule`, `PlacementBasisDefinition`, `LocatorKindDefinition`,
  `FieldTarget`, `FieldValidator`, `EncodingCheck`, `RefineSurface`; the
  fields `placement` (of `PlaceRef`, `AreaRef`, `ContentEvent`, `RegionLayer`
  and `Region`), `ClaimLink.locator`, `ContentPack.textPolicy`,
  `NameRecord.verification`, `AgeInterval.relative`, `Calendar` kind
  `ordinal` (and `AgeBasis` `ordinal`), `WorldFrame.shape: 'schematic'`,
  `ContentEntity.realm`, `PlaceRef.level`; `ContentProfile.placementBases`,
  `locatorKinds`, `fieldValidators` and `auditRules`; `AuditOptions.rules` and
  `registry`; `PackValidator` is given the validation options;
  `EncodeOptions.verify`; `RefineOptions.surface` (and of
  `createEdgeRefiner` and `refineLine`).
- `/content/frames`: `nestingTree`, `frameTree`, `nestedLayout`; the types
  `NestNode`, `NestCell`, `NestLayoutOptions`.
- `/content/levels`: `encodeDetailSet`, `regionDetailEncoder`,
  `recordDetailEncoder`, `chooseDetailLevel`, `createDetailLoader`,
  `degreesPerPixel`, `DETAIL_SET_FORMAT`; the types `DetailLevelSpec`,
  `DetailSetLevel`, `DetailSet`, `DetailEncoder`, `DetailSetOptions`,
  `DetailLoader`, `DetailLoaderOptions`, `RegionDetailOptions`.
- `/content/sphere-surface`: `sphereSurface` (a `RefineSurface`).
- `/content/repair`: `roundingGuard`, `roundingGuardWith`; the type
  `RoundingGuardOptions`.
- `/content/seeds`: the types `ShapeStep`, `PartitionShape`; a mask's or a
  block's `geometry` may be steps, a block takes `kind`.
- `/content/antimeridian`: the type `SplitOptions`, `caps: 'd3'`.
- `/geodesy`: `windForSphere`.
- `/bundler`: `PRECOMPRESS_EXTENSIONS`, `PRECOMPRESS_DATA_EXTENSIONS`,
  `extensionPattern`; `precompressAssets({extensions})`.
- `/site`: `defineSite`, `vercelSiteConfig`, `siteVercelConfig`,
  `writeSiteVercelJson`, `formatVercelJson`, `routeVercel`,
  `compileVercelSource`, `matchVercelSource`, `lintVercelConfig`,
  `VERCEL_SCHEMA`, `parseIgnore`, `ignoredBy`, `checkVercelIgnore`,
  `precompressSite`, `precompressedFolders`, `precompressAssets`,
  `extensionPattern`, `PRECOMPRESS_EXTENSIONS`, `PRECOMPRESS_DATA_EXTENSIONS`,
  `SITE_PRECOMPRESS_EXTENSIONS`, `serveVercel`, `CONTENT_TYPES`,
  `HASHED_NAME`, `IMMUTABLE`, `NO_CACHE`, `runSmoke`, `smokeName`,
  `SMOKE_CHECKS`, `SMOKE_VIEWPORTS`, `licensingTemplate`, `checkLicensing`,
  `runSiteChecks`, `registerSiteChecker`, `unregisterSiteChecker`,
  `SITE_CHECKERS`, `contentGuard`, `forbiddenFields`, `listOutput`; the types
  `SiteConfig`, `SiteContext`, `SiteChecker`, `SiteCheckReport`,
  `GuardFinding`, `ContentGuardOptions`, `IgnoreRule`, `VercelIgnoreOptions`,
  `RobotsResult`, `LicensingSource`, `LicensingRecord`,
  `LicensingCheckOptions`, `ServeVercelOptions`, `ServedSite`, `SmokePage`,
  `SmokeViewport`, `SmokeRoute`, `SmokeVisit`, `SmokeCheck`, `SmokeOptions`,
  `PerfModule`, `SmokePageResult`, `SmokeReport`, `VercelHas`,
  `VercelRewrite`, `VercelRedirect`, `VercelHeaderRule`, `VercelConfig`,
  `PrecompressedFolder`, `VercelSiteOptions`, `CompiledSource`,
  `VercelRequest`, `VercelResponse`, `SiteIssue`, `LintVercelOptions`. The bin
  `orbcraft-site vercel [--check] | precompress | check [name …] | serve |
  smoke [--shots dir] | licensing-template record.json`.

- **Changed: `ringWinding` and `rewindForD3` on rings round a pole** (#111;
  docs/geometry-0170.md). `ringWinding` no longer throws for a ring that winds
  once round the pole axis: it reads it as bounding the cap round the nearer
  pole (running east it turns counter-clockwise round a northern cap and
  clockwise round a southern one). `rewindForD3` winds such caps, and bands
  between two such rings, as d3 reads them. Both still throw for a ring with
  no area or one that winds twice. Both serve from the same core as
  `windForSphere`. `ringWinding` alone +186 B gzip, `rewindForD3` +315.
- **`splitAtAntimeridian` and `splitLayerAtAntimeridian` take `caps: 'd3'`**
  (#108, #111): a lone ring round a pole is read as d3 reads it (the cap on its
  right) instead of closing along the nearer pole, so a polar cap larger than a
  hemisphere is no longer turned into its complement. The default is
  unchanged. The painters fill polar caps and bands right once the layer is
  split; they do not split it themselves.
- **`windForSphere`** (`/geodesy`, #103): any GeoJSON object with every polygon
  wound for d3 by its figure on the longitude/latitude plane, whichever way its
  rings run (poles and bands as above); objects needing no change are the same
  objects, the input is never changed. `sphereArea` and `sphereCentroid` keep
  d3's reading and their bytes: measure `sphereArea(windForSphere(g), radius)`.
  A polygon meant to cover more than its planar figure must not go through it.
- **`seedPartition` masks** (#106, #112, #83): a `geometry` is polygons, which
  may now overlap, or steps (`{add}` / `{subtract}`) applied in order; on the
  sphere a mask without `geometry` is the whole sphere (what the masks before
  it leave); a fixed block takes `kind`. Without them the output is 0.16.0's to
  the bit; `seedPartition` +326 B gzip. **Limit** (unchanged): on the sphere a
  cell reaching 89° from its seed is refused (`RangeError`); a mask whose seeds
  all sit on one side of the globe can meet it.
- **`RefineOptions.surface` and `/content/sphere-surface`** (#111): edges
  subdivided along great circles and displaced on the sphere; the recipe
  records the surface's name and `createEdgeRefiner` refuses a recipe whose
  surface it is not given. A `RefineSurface` is `{name, length, displace}`.
  `sphereSurface` uses trigonometry: its points are reproducible on one engine
  and **may differ in the last bits between engines** (the plane, the default,
  uses exactly rounded operations only). `refineRegionLayer` +66 B gzip.
- **`EncodeOptions.verify` and `roundingGuard`** (#110): with `digits`, the
  encoders hand their bytes to `verify`, which keeps them or throws.
  `roundingGuard` (`/content/repair`) decodes and checks every layer at every
  level of detail and, when anything is found, repairs every source layer
  with `repairRegionLayer(layer, {digits})`, ranks again, encodes and checks
  once more; what is still found throws a `RangeError` with `problems`.
  **A repair changes the geometry: areas move** (on 300 rough regions, total
  area by 1e-14, 1e-4 and 5e-6 at 1, 2 and 3 digits; the regions keep their
  neighbours). With nothing found the bytes are those of the plain encoding;
  without `digits` the hook is not called. `encodeRegionLayers` +72 B gzip;
  `./content/repair` whole +4,809 (`roundingGuard`); a named import of
  `repairRegionLayer` is unchanged.
- **`/content/levels`** (#104): one file per level of detail and a manifest
  (`orbcraft.detail-set/v1`); the region encoder keeps every level a valid
  partition (the full level is byte for byte `encodeRegionLayers`), the record
  encoder thins each line on its own (neighbours may part by the tolerance).
  The loader imports no decoder (the caller's `load`). A `DetailEncoder` is
  `{format, encode(input, levels)}`.
- **Changed: validation of the content model's fields needs `modelProfile`**
  (#101, #102, #106, #108, #109, #111, #112; docs/model-0170.md). The new
  fields are types of `/content`; what checks, resolves and formats them is
  `/content/model`, reached through profiles: compose `modelProfile` into the
  world or registry (`defineWorld({profiles: [coreProfile, modelProfile,
  …]})`) and `validateContentPack` checks them; `modelRules` are the audit's
  (`AuditOptions.rules` or `ContentProfile.auditRules`). A pack validated
  without it is checked as before, **except that a pack that declares
  `textPolicy` is reported when `modelProfile` is not composed** (`textPolicy:
  checked only with orbcraft.model …`): a policy is a promise that must not
  pass unchecked. This is on purpose. Without the new fields every function of
  `/content` gives 0.16.0's output to the byte (22 outputs on two packs).
  Also in `/content` itself: outlines strip a placement to its basis and
  carry `textPolicy`, as chunks and fills do; a merge keeps a policy only when
  all packs agree; the audit treats realm parents and relative-time anchors as
  references and counts a link with a locator as located; `checkPosition`
  does not demand longitude and latitude in a schematic frame; `defineWorld`
  requires a schematic frame to be illustrative and `frameDistanceM` refuses
  one; `formatTime` writes ordinal eras by name. Weights:
  `parseContentPack` +96 B gzip, `auditContentPack` +324,
  `outlineContentPack` +165, `TimeAxis` +77, `./content/frames` whole +786.
- **`/labels`** (#76, #87, #108, #110, #112, #113; docs/labels-0170.md): one
  layout for region, point, line and graticule labels: requests of a kind,
  priority, size and candidates (flat `[x, y, cost]` triples), ranked by
  `order` and `priority`, each taking its cheapest candidate on the canvas,
  clear of `keepOut` and of the labels before it. Generators, cost, the
  collision index and the ranking are plain functions a site can replace.
  `labelProjector` puts a position clipped away by a d3 projection nowhere, so
  graticule and region labels stay off the hidden hemisphere by default. The
  older label functions (`placeMapLabels`, `mapLabelBoxes`, `graticuleLabels`,
  `graticuleLabelBoxes`, the painter's labels, `regionLabelPoint`) are
  unchanged to the byte. **Limits**: `graticuleLabelRequests` makes no second
  label for the same meridian at the seam of a plane map (`graticuleLabels`'s
  `seamLabels` and `side` have no counterpart); line labels are upright boxes.
- **`/view/interact`** (#107; docs/interact-0170.md): a camera controller over
  any `CameraModel` (`mapCameras(kind)` for a map of a sphere, `planeCameras`
  for a plane frame, a site's own): jumps, pans, anchored zooms, eased and
  interrupted transitions (`animateTo`, `animateZoom`, `fit`), inertia for pans,
  `prefers-reduced-motion`, `onChange` with its source, `onSettle`,
  `onActive`. Gestures are objects in a list (`defaultGestures()` is what
  `mountMapView` does: drag, pinch, wheel, keys); `mountCameraView` puts a
  viewport, a controller and gestures together. **`mountMapView` is unchanged
  to the byte.** `planeCameras` gains `fit` (+158 B gzip). **Limits**: no
  rotation or tilt gesture (no `Camera` has a bearing), no inertia for zooms.
- **`/overlays/pick`** (#108, #112): in CSS pixels of the projection's output
  from the top left of the canvas (hit tests reset the context's transform);
  `pickRegion` now says so. `pickLine` measures exact distance to segments with
  no canvas; `screenLines` gives the runs d3 draws of a geometry on a map of a
  sphere; `pickFirst` asks pickers in order, `pickNearest` takes the closest.
  A picker is `(pixel, tolerance) => {item, kind, distance} | null`. `./raster`
  picks lines in the Worker with the same `hitPath` (`serveMapRaster` +91 B
  gzip); answers for areas are as before. `./overlays` whole +1,356 (`export
  *` takes the pickers and `borderClasses`).
- **`borderClasses`** (#109): `RegionPaintStyle.borderClasses` strokes each
  class of borders with its own pen; `borderClasses(classify, styles)` makes
  one, `borderKinds` names a class by the kinds of both sides. The classifying
  is a separate export; `createRegionPainter` +208 B gzip without classes.
  `drawRegions` has no per-edge pens.
- **`/site` and `orbcraft-site`** (#105, #110; docs/sitekit-0170.md, Node
  only): vercel.json written from a `site.config.mjs`, read as Vercel reads it
  (`routeVercel`) and linted against the build; `.vercelignore` checked;
  precompression with exactly the extensions the generated rules route; the
  build served by its own vercel.json (`serveVercel`); smoke tests in the
  site's Playwright through `./perf`'s browser (closed with
  `closeBrowser`'s process-tree kill); licensing records written and checked;
  checkers and content guards as extension points. `routeVercel` models
  neither `cleanUrls` nor `trailingSlash` nor the legacy `routes`.
- **`/bundler` precompression** (#105): `precompressAssets({extensions})`
  takes the list `vercelBrotliRoutes({extensions})` takes (with `include` it
  throws); `PRECOMPRESS_DATA_EXTENSIONS` (`bin`, `pbf`, `wasm`, `geojson`,
  `topojson`). The defaults of both are unchanged. `./bundler` +152 B gzip.

Added in 0.16.0 (four lines of work merged on `next` from 0.15.9: two batches
of library needs of the new setting sites, data, repair and location, and
rendering and measuring; the write-ups are `docs/worlds-0160.md`,
`docs/worlds2-0160.md`, `docs/data-0160.md` and `docs/render-0160.md`; sizes
against 0.15.9: `docs/entry-sizes.md`). Every new option left out behaves as
0.15.9 did, with the changes of behaviour marked **Changed** below:
`featurePaths` winding polygons for the sphere, `auditContentPack` counting
region-layer refs as defined, and what `drawRegions`, `createRegionPainter`
and `mountMapView` weigh without their new options.

New entries (each in `package.json` `exports` with its types;
`tests/unit/package-layout.spec.ts` and `tests/browser/package.spec.ts`
check every entry): `./content/seeds`, `./content/days`, `./content/frames`,
`./content/antimeridian`, `./content/nearest`, `./content/transform`,
`./content/repair`, `./content/union`, `./data/shapefile`, `./data/contours`,
`./geodesy/locate`, `./raster`, `./raster/worker` (all in `dist`), and
`./perf` with the bin `orbcraft-phone-perf` (`scripts/phone-perf.mjs` and
`scripts/phone-perf.d.mts`, Node only, outside `dist`). `./content`, `./data`,
`./geodesy` and `./view` re-export none of them
(`tests/unit/shaking-0160-*.spec.ts`).

New exports, by entry:

- `/content/seeds`: `seedPartition`; the types `PartitionSeed`,
  `PartitionMask`, `PartitionBlock`, `SeedPartitionOptions`, `SeedPartition`.
- `/content/days`: `createDayCalendar`, `formatDay`, `dayToAxis`,
  `axisToDay`, `dayInterval`, `dayEra`, `yearOfEra`, `gregorianDays`; the
  types `DaySlot`, `LeapRule`, `DayEra`, `DayWeek`, `DayCalendarDefinition`,
  `DayDate`, `DayDateInput`, `DayCalendar`, `DayNames`, `FormatDayOptions`.
- `/content/frames`: `frameToParent`, `parentToFrame`, `frameConverter`,
  `frameAncestry`; the type `FrameConverter`.
- `/content/antimeridian`: `splitAtAntimeridian`, `splitLayerAtAntimeridian`,
  `isSeamStep`, `isSeamEdge`.
- `/content/nearest`: `nearestRegion`; the types `NearestRegionOptions`,
  `NearestRegion`.
- `/content/transform`: `transformRegionLayer`, `densifyGeometry`,
  `densifyEdge`; the type `TransformRegionOptions`.
- `/content/repair`: `repairRegionLayer`, `linkEdges`; the types
  `RepairOptions`, `RepairAction`, `RepairReport`.
- `/content/union`: `unionRegions`, `unionRegionGroups`; the type
  `UnionOptions`.
- `/content`: `regionLayerRef`; the type `FrameLink`; the fields
  `WorldFrame.parent.link`, `RegionLayer.ref` and `Claim.verbatim`.
- `/data/shapefile`: `readShapefile`, `readDbf`, `readProjection`,
  `ShapefileError`; the types `ShapefileInput`, `ShapefileOptions`,
  `ShapefileField`, `ShapefileProjection`, `ShapefileValue`, `Shapefile`.
- `/data/contours`: `contourLines`, `contourAreas`, `contourBands`; the types
  `ContourLines`, `ContourArea`, `ContourBand`.
- `/geodesy/locate`: `locateOnSphere`; the types `LocateConstraint`,
  `LocateOptions`, `LocateResidual`, `LocateResult`.
- `/raster`: `createMapRaster`, and `afterFirstPaint`, `runAfterFirstPaint`
  (the functions of `/view`); the types `RasterFrame`, `MapRaster`,
  `RasterPort`, `RasterProjection`, `RasterRequest`.
- `/raster/worker`: `serveMapRaster`; the types `RasterDraw`, `RasterHit`,
  `MapRasterService`, `RasterScope`.
- `/view`: `createPlaneProjection`, `panPlaneCamera`, `zoomPlaneCamera`,
  `normalizePlaneCamera`, `invertPlanePoint`, `planePixelsPerUnit`,
  `fitPlaneCamera`, `fitPlaneZoom`, `planeCameras`, `planeScaleBar`,
  `fitCamera`, `afterFirstPaint`, `runAfterFirstPaint`; the types
  `PlaneCameraFrame`, `CameraModel`, `PlaneScaleBar`, `AfterPaintOptions`; the
  field `MapViewState.cameras`.
- `/overlays`: `woundForSphere`; the options `featurePaths(…, {asWound})`
  (and `warmFeaturePaths`), `seams` of `createRegionPainter` and
  `drawRegions`, `RegionPaintStyle.labelBoxes`.
- `/perf`: `measurePages`, `visit`, `serveStatic`, `launchBrowser`,
  `closeBrowser`, `killProcessTree`, `processAlive`, `median`, `PRESETS`,
  `CLOSE_TIMEOUT_MS`; the types `PhonePreset`, `VisitOptions`, `Visit`,
  `PageMeasure`.
- New options of existing functions: `seedPartition({fixed})`,
  `outlineContentPack(pack, {datings})`, `auditContentPack(pack, {verbatim,
  nonEntityRefs, orphans})`.

- **Changed: `featurePaths` winds polygons for the sphere** (#97;
  docs/render-0160.md). Under a projection of a sphere (one with `rotate`)
  `featurePaths` and `warmFeaturePaths` draw a copy of each Polygon and
  MultiPolygon (also inside Features, FeatureCollections and
  GeometryCollections) wound by the planar turn of its rings, as `drawRegions`
  has done since 0.14 (`woundForSphere`, now exported, is that same function).
  GeoJSON wound as RFC 7946 writes it (and `decodeRecords` returns it, bytes
  unchanged) no longer fills the whole globe. The copy is made once per object;
  the input is never changed; plane projections get the object as it is.
  **A site that wound a polygon counter-clockwise on purpose, to draw the
  complement (more than half the globe), passes `asWound: true`.** Rings are
  read as plane rings, so one that crosses ±180° without being cut is read
  wrong (`splitLayerAtAntimeridian` cuts it). `featurePaths` alone is +424 B
  gzip.
- **Changed: what imports weigh without the new options**
  (docs/entry-sizes.md). `drawRegions` +270 B gzip (its outlines without
  `seams`, drawn by `drawRegions` alone: `drawPlaneRegions` is the same to the
  byte), `createRegionPainter` +241 (`seams` and `labelBoxes`), `mountMapView`
  +47 (the branches for `MapViewState.cameras`), whether or not a site uses
  them.
- **Changed: `auditContentPack` and region-layer refs** (#86;
  docs/data-0160.md). A claim about a whole region layer has the ref
  `regionLayers/<id>`, or the layer's own `RegionLayer.ref`
  (`regionLayerRef(layer)`); the audit counts both as defined (they were
  dangling refs before) and the search document of a layer carries the same
  ref. This is the one change of the audit without options: on five real packs
  its default output is otherwise byte for byte 0.15.9's. The options:
  `verbatim(text, path, field)` (texts it accepts are not missing translations,
  counted in `totals.verbatimTexts`; `Claim.verbatim: true` says so of a
  claim's statement), `nonEntityRefs` (a list or a function: refs to things
  that are not entities, not dangling, counted in `totals.nonEntityRefs`),
  `orphans` (`true` as before, `false`, or a function choosing the entities
  that count). A site that used a bare layer id as a subject sets
  `layer.ref` to it.
- **`WorldFrame.parent.link`** (#75; docs/worlds-0160.md). A new type,
  `FrameLink`: `{kind: 'local-plane', projection, center, origin?,
  metresPerUnit, rotation?}` (a plane on a sphere parent, about `center`, true
  scale there; five azimuthal projections), `{kind: 'affine', origin, scale,
  rotation?}` (a plane in a plane), `{kind: 'body'}` (the child is one point of
  its parent; also the meaning of a parent without `link`). Types only in
  `/content`; `/content/frames` converts: `frameToParent`, `parentToFrame`,
  `frameConverter(frames, from, to)` (any number of steps through the nearest
  common ancestor; null where a position has no counterpart),
  `frameAncestry` (refuses cycles).
- **`outlineContentPack(pack, {datings: true})`** (#81): keeps the `datings`
  of events and entities with their `claims` emptied. The default leaves them
  out: every outline is byte for byte what it was.
- **`/content/seeds` `seedPartition`** (#73, #83): a `RegionLayer` from
  seeds in masks, on the plane or the sphere (each seed owns the part of its
  mask nearer to it than to any other seed of the mask; seeds naming one region
  merge), with `fixed` blocks that own their geometry before any cell.
  Neighbours share borders vertex for vertex: `checkRegionTopology` finds
  nothing, no `snapRegionLayer` needed. On the sphere a cell reaching 89° from
  its seed is refused (`RangeError`), and masks must not cross the antimeridian.
- **`/content/days`** (#74): calendars of days as plain data (slots,
  intercalary and leap days, leap rules, eras, weeks); `dayToAxis` puts a day
  on the world's time axis as `dateToBP` places Earth's days; `gregorianDays`
  counts from 1970-01-01. Names are the caller's (`formatDay`). `formatTime`
  and `Calendar` of `/content` are unchanged.
- **`/content/antimeridian`** (#78): `splitLayerAtAntimeridian` cuts regions
  written for the sphere at ±180° and closes rings that wind round a pole
  along it; every source vertex is kept, added ones lie on ±180° or ±90°,
  regions that need no cut are the same objects. `isSeamStep` / `isSeamEdge`
  tell the edges that are no boundary on the sphere: pass `seams: isSeamStep`
  to the painters and `lock: edge => isSeamEdge(edge.a, edge.b)` to
  `refineRegionLayer`. More than two pole-winding rings in a polygon, or a ring
  winding twice, is refused.
- **`/content/nearest` `nearestRegion(layer, point, {surface, maxDistance,
  radiusM?, depth?})`** (#80): `{region, distance}` (0 inside; metres on the
  sphere, frame units on the plane) or null beyond `maxDistance`.
- **`/content/transform`** (#82): `transformRegionLayer(layer, transform,
  {maxSegment, layer?})` densifies every edge from its lesser end (both sides
  of a shared edge alike) and moves every point; a point the transform has no
  place for is refused.
- **`/content/repair` `repairRegionLayer(layer, {digits, tolerance?,
  passes?, overlap?})`** (#94): rounds, snaps, splits crossings, turns loops
  into holes or removes twists and spikes, and gives overlaps to one side;
  `{layer, report}` with `before`, `remaining`, `actions`, `rounded`,
  `changed`, `passes`. The input is not changed. **Limits**: it sees what
  `checkRegionTopology` sees, so an overlap with no crossing edge, no edge on
  the same side and no ring inside the other (two regions on the same side of
  a shared edge without a crossing) is neither found nor repaired; at 2 digits
  one such overlap of zero area stays in Census New England. Check
  `report.remaining`.
- **`/content/union`** (#98): `unionRegions(layer, ids)` and
  `unionRegionGroups(layer, groups)` (groups may share regions) over one arc
  topology; null for an empty list, a `RangeError` for an unknown id. They need
  a clean layer.
- **`/data/shapefile`** (#88): shape types 1, 3, 5, 8 and their Z and M forms
  (MultiPatch throws `ShapefileError`); polygons in RFC 7946 order, holes in the
  smallest larger exterior that contains them (`orphanHoles` counts the rest);
  the table typed or as text (`values: 'text'`), the encoding from the option,
  the `.cpg` or UTF-8. **The `.prj` is read and reported (`projection.kind`
  `geographic`, `projected`, `unknown`), never applied**: coordinates are as
  stored.
- **`/data/contours`** (#100): marching squares over an `ElevationGridView`;
  outside the grid and at `noData` the value is −∞, so areas close along the
  edge; bands share their boundaries exactly; thresholds must increase.
- **`/geodesy/locate` `locateOnSphere(constraints, {radius, fixed, robust?,
  starts?, sequentialStarts?, seed?})`** (#100): Levenberg–Marquardt in each
  point's tangent plane (Huber weights with `robust`) over `distance`,
  `bearing`, `longitude-difference`, `same-distance`, `position`, `latitude`
  and `longitude` statements; positions, residuals, `sigma` (east and north
  metres), cost, rms. An estimate from authored statements, not a
  measurement: show `sigma` and the residuals with it.
- **`/raster` and `/raster/worker`** (#90; docs/render-0160.md). The Worker
  decodes the site's data (`decode`, the site's own) and draws whole frames on
  an OffscreenCanvas (`draw`, the site's own, given a projection made in the
  Worker from `{kind: 'map', id, camera}` or `{kind: 'plane', frame,
  camera}`), returning hits for picking; the page's `createMapRaster(worker)`
  has `supported` (false without OffscreenCanvas: draw on the page's thread),
  `load`, `render` (latest wins; a replaced request resolves to null),
  `paint(ctx, camera?)`, `pick`, `dispose`. A map of `./projections` must be
  registered in the Worker. On lovecraft-atlas's data under the `mobile`
  preset the page's blocking time went from 1,131 to 0 ms (medians of 5);
  Chrome's CPU throttling does not slow a Worker, so on a phone the frames
  themselves come about four times later than measured. A frame of a map of a
  sphere is not reprojected while the next is drawn.
- **`/view` plane cameras and fits** (#85, #89, #96): a plane frame's camera is
  the usual `Camera` (`longitude`, `latitude` the frame's x and y; 256 · 2^z
  pixels across the extent, or `unitWidth`); exact pan, anchored zoom,
  clamping, inversion, `fitPlaneCamera`, `fitPlaneZoom`, `planeScaleBar`, and
  `planeCameras(frame)` for `MapViewState.cameras`, so `mountMapView`'s
  gestures pan and zoom a plane exactly. `fitCamera(kind, [west, south, east,
  north], …)` fits a rectangle on a map of a sphere (west > east across
  ±180°).
- **`afterFirstPaint` and `runAfterFirstPaint`** (#91): after the first
  contentful paint (or the page's own mark) and idle time, `timeoutMs` where
  paint timing never reports, at once in a Worker, never inside the caller's
  task.
- **`/perf` and `orbcraft-phone-perf`** (#77, #93; docs/worlds-0160.md,
  docs/render-0160.md). Lighthouse's mobile preset applied in the browser
  (not Lighthouse; compare numbers of one machine), with the site's own
  Playwright; presets `mobile`, `mobile-devtools`, `desktop`, `none`. The
  browser runs as a Playwright browser server whose process is known:
  `closeBrowser` waits `closeTimeoutMs` (10 s, `--close-timeout`) and then
  ends the process tree (`killProcessTree`: `taskkill /PID <pid> /T /F` by its
  full path under `%SystemRoot%\System32` on Windows, so a PATH too long to
  search or without System32 does not stop it; `pgrep -P` and SIGKILL
  elsewhere); a visit has a time limit too, and the command exits once it has
  printed its results.
- **`/bundler` types** (#84): the hooks of `splitModules()`,
  `copySharedChunks()` and `firstScreenGuard()` name Rollup's `meta` too, so
  they type-check in `plugins` of Vite 7 (Rollup 4) as of Vite 8
  (`tests/types/bundler-plugins.ts`); no cast needed. The code is unchanged.

Added in 0.15.9 (four lines of work merged on `next` from 0.15.8: triaxial
measures and their entry, chunks and projection messages, view culling, and
the encoding of records that are not a partition; the write-ups are
`docs/geodesy-0159.md`, `docs/bundle-0159.md`, `docs/view-0159.md` and
`docs/content-0159.md`; sizes against 0.15.8: `docs/entry-sizes.md`). Every
new option left out behaves as 0.15.8 did, with the changes of behaviour
marked **Changed** below: `sphereLength` of polygons, the messages of the
projection errors in a production build, what `copySharedChunks` moves and its
default limit, and the decoded geometry of records no longer shared with other
layers.

New entry: `./geodesy/triaxial` (`dist/geodesy-triaxial.js`, with its types),
in `package.json` `exports`; `tests/unit/package-layout.spec.ts` checks every
entry.

New exports, by entry:

- `/geodesy/triaxial`: `triaxialPolygonArea`, `triaxialSurfaceArea`,
  `triaxialLength`, `triaxialGeodesicLine`, `triaxialGeodesicCircle`,
  `triaxialRhumbDestination`, `triaxialRhumbInverse`, and the geodesics of
  `/geodesy` (`triaxialGeodesicDirect`, `triaxialGeodesicInverse`,
  `triaxialGeodesicCut`, the same function objects); the types
  `TriaxialMeasure`, `TriaxialRhumb`, `TriaxialBody`, `TriaxialGeodesicCut`,
  `TriaxialGeodesicDirect`, `TriaxialGeodesicInverse`.
- `.` and `/projections`: `projectionLabels`.
- `/overlays`: `pointInView`.
- `/bundler`: `defaultCopyMaxBytes`, `DEFAULT_LIBRARY_COPY_MAX_BYTES` (4096),
  `isLibraryModule`.
- `/content`: `encodeRecords`, `decodeRecords`, `encodeRecordLayers`,
  `decodeRecordLayers`, `RECORD_ENCODING_FORMAT` (`'orbcraft.records/v1'`) and
  the types `GeometryRecord`, `RecordGeometry`, `RecordEncodeOptions`.

- **Triaxial measures** (#44, #45; docs/geodesy-0159.md). Only in the new
  entry, so an import of all of `/geodesy` carries none of them; `/geodesy`
  keeps every export it had. The body is `triaxialEllipsoid` from `/guides`.
  `triaxialPolygonArea(body, polygon | multiPolygon | feature)` and
  `triaxialLength(body, geojson)` give `{value, shortest}` (square metres,
  metres; d3's orientation and ring summing; polygon rings closed;
  `shortest` true when every edge's geodesic was certified shortest by
  `triaxialGeodesicInverse`; null where an edge has no geodesic).
  `triaxialSurfaceArea(body)` is the whole surface.
  `triaxialGeodesicLine(body, a, b, {steps})` gives `{line, distance,
  shortest}`, a LineString of `steps` + 1 equally spaced positions.
  `triaxialGeodesicCircle(body, center, radius, {steps})` gives a Polygon of
  the points at the radius by the shortest path, correct beyond the cut locus
  (null when the disc covers the whole body); azimuth sampling can miss an
  excluded range narrower than its spacing.
  `triaxialRhumbDestination(body, start, azimuth, distance)` and
  `triaxialRhumbInverse(body, a, b)` (`{distance, azimuth}`, null where
  Newton's method does not converge): **a rhumb line on a triaxial body is
  defined as a curve that crosses every meridian of the body's coordinates at
  the same azimuth** (clockwise from north, in the tangent plane). On an
  ellipsoid of revolution it is the ordinary loxodrome. On a triaxial body the
  parallels are not at right angles to the meridians (azimuth 90° is the
  orthogonal trajectory of the meridians, not a parallel), no map draws every
  rhumb line straight, and the curve depends on the kind of latitude
  (planetocentric or planetographic). A line straight on a map of the body's
  coordinates is `rhumbRoute` of `/guides`; the shortest path is the
  geodesic. A line that reaches a pole stops there.
- **Changed: `sphereLength` closes polygon rings** (`/geodesy`). d3's
  `geoLength` leaves out the closing edge of every ring of a polygon;
  `sphereLength` now adds it, so a polygon measures as its closed LineString
  and polygon perimeters are larger (correct). LineStrings are unchanged.
- **Changed: projection errors carry the id alone in a production build**
  (#59, #64; docs/bundle-0159.md). `registerProjection`, `register()` of each
  `/projections/<id>`, `createProjection` and `fitZoom` of an unknown id,
  `matchZoom` of a definition without `centreScale`, `fitZoom` of one without
  bounds, and a definition without `unitWidth` or bounds throw `Error(id)`
  when `process.env.NODE_ENV` is `'production'` (and in a browser loading
  `dist` without a bundler); a development build and Node keep the full
  message. **A site that matches these errors by their text must match the
  id.** The `RangeError` of a margin that leaves no room is unchanged.
  matchZoom's table holds one number per map, the same zoom to the bit.
- **`projectionLabels`** (#37): the 50 labels by id (the same objects as the
  `Label` constants), names alone, without families or properties.
- **Changed: `/bundler` `copySharedChunks`** (#53, #58, #26, #28, #29). A
  top-level value with state (a `new Map()`, a literal, the result of a call of
  a chunk function that only makes things) is moved into the one importer that
  needs it; a chunk with such a value is copied only when no two importers
  need the same one and every importer takes its copy. The default `maxBytes`
  is per chunk (`defaultCopyMaxBytes`): 4,096 characters for a chunk made only
  of d3's modules and this package's `dist`, 1,024 (`DEFAULT_COPY_MAX_BYTES`)
  for any other; a number or function given as `maxBytes` decides as in
  0.15.8. Each map chosen later is one request (45 maps: 53 → 45 requests). A
  first screen that holds d3 but not the registry and registers with
  `m.register()` still takes 2–3 requests a map: register with
  `registerProjection(m.definition)` there (`docs/bundling.md`). A worker
  that loads maps on demand needs `worker.format: 'es'` (an `iife` worker
  inlines every `import()`).
- **`/overlays` `pointInView(projection)`** (#9): a function of a position that
  is false only where d3 surely draws nothing of a Point; true for a plane, a
  view that cannot be told, and a position that is not finite. Not bundled
  without the import.
- **View culling** (#46, #47, #49, #67, #9; docs/view-0159.md). The conic and
  transverse Mercator frames moved into the core; `/overlays` exports the
  same names, and the deep paths `src/overlays/frames/*` (never package
  exports) are gone. The clip circle of a map without a frame is asked of d3
  with the clip rectangle taken off (32 points; 0.15.8 up to 58). Regions
  beyond a zoomed azimuthal view are culled, and ring points are thinned under
  a clip circle too: d3 is given fewer points, and what it draws is the same,
  command for command.
- **`/content`: `orbcraft.records/v1`** (#9; docs/content-0159.md).
  `encodeRecords(records, {digits})` → `Uint8Array<ArrayBuffer>`,
  `decodeRecords(bytes | ArrayBuffer)`, and `encodeRecordLayers` / `decodeRecordLayers` for region
  layers that overlap or leave gaps. A record is any object with a GeoJSON
  `geometry` (Point … MultiPolygon, or null). The bytes own their whole
  `ArrayBuffer` (transfer with `postMessage(bytes, [bytes.buffer])`); without
  `digits` every coordinate comes back bit for bit. A geometry object held by
  several records in one call is decoded as one object; position arrays are
  not shared. `GeometryCollection`, `bbox` and mixed position lengths are
  refused with a `RangeError`. The region encodings (`orbcraft.regions/v1`,
  `/v2`) are unchanged byte for byte. **Changed for a site that packed records
  itself and moves to this**: decoded records share no geometry object with
  another layer or file, and lane ends no longer share the systems' point
  arrays; compare by id, not by identity.

Added in 0.15.8 (four lines of work merged on `next` from 0.15.7: `/bundler`
limits per chunk, GLSL inverses of the projections, certified triaxial
geodesics, and regions and graticule labels on the canvas; the write-ups are
`docs/bundler-0158.md`, `docs/glsl-0158.md`, `docs/geodesy-0158.md` and
`docs/view-labels-0158.md`; sizes against 0.15.7: `docs/entry-sizes.md`). Every
new option left out behaves as 0.15.7 did, with the changes of behaviour
marked **Changed** below: the triaxial inverse's answer, the regions left out
on world maps without a clip rectangle, and the bytes of three functions.

New entries: `./gpu` and ten `./gpu/<id>` (`equal-earth`, `mercator`,
`orthographic`, `equirectangular`, `natural-earth`, `azimuthal-equal-area`,
`azimuthal-equidistant`, `stereographic`, `gnomonic`, `mollweide`), each in
`package.json` `exports` with its types; `tests/unit/package-layout.spec.ts`
checks every entry.

New exports, by entry:

- `/gpu`: `inverseShader`, `inverseUniforms`, `glslInverseIds`,
  `hasGlslInverse`, `loadGlslInverse` and the types `GlslInverse`,
  `GlslInverseAccuracy`, `GlslInverseNames`, `GlslInverseUniforms`,
  `GlslInverseId`.
- `/gpu/<id>`: `inverse` (a `GlslInverse`).
- `/geodesy`: `triaxialGeodesicCut` and the type `TriaxialGeodesicCut`.
- `/guides`: `graticuleLabelBoxes` and the type `GraticuleLabelBox`.
- `/overlays`: `mapLabelBoxes` and the type `CullingStateOptions`.
- `/view`: `mapLabelBoxes`.
- `/bundler`: the type `CopyCandidate`.

New options and results on existing exports: `CopyChunksOptions.maxBytes`
takes a function; `triaxialGeodesicInverse(...)` returns `shortest`;
`RegionStyle.unculled`; `warmRegionPaths(projection, layer, {view})` reads
`view` under a projection of a sphere too; `GraticuleLabelOptions.extent` and
`.avoid`; `cullingState(projection, {canvas})` and the `CullingMode`
`'canvas'`.

- **`/gpu`: GLSL inverses of ten projections** (docs/glsl-0158.md).
  `inverseShader(inverse, {name})` writes `<name>Raw`, `<name>Direction` and
  `<name>` (default `orbcraftInverse`) for GLSL ES 1.00 and 3.00; each returns
  false where d3's map shows nothing. `inverseUniforms(inverse, camera,
  viewport)` places the camera as `createProjection` does (zoom 0 … 14), in
  doubles. `loadGlslInverse(id)` loads one map's module on demand (undefined
  for a map without one); `hasGlslInverse(id)`, `glslInverseIds`. Each module
  states `accuracy: {maxZoom: 14, pixels, degrees}`, the largest error
  measured against d3's `invertPoint` at zoom 0 … 14, rounded up: equal-earth
  0.3 px / 0.04°, mercator 1 / 0.006, orthographic 0.6 / 0.0003,
  equirectangular 0.3 / 0.006, natural-earth 0.3 / 0.006,
  azimuthal-equal-area 0.5 / 0.0003, azimuthal-equidistant 0.3 / 0.0012,
  stereographic 0.15 / 0.00003, gnomonic 0.5 / 0.00003, mollweide 0.3 /
  0.006. **Measured on SwiftShader only (32-bit floats, headless Chromium):
  GLSL leaves the precision of `sin`, `cos`, `atan`, `asin` and `exp` to the
  GPU, and a real GPU's built-in trigonometry may be coarser; no real GPU was
  measured.** The other projections have no GLSL inverse (`hasGlslInverse`
  false). The unit tests of `/gpu` need headless Chromium and fail, never
  skip, without it.
- **Changed: `triaxialGeodesicInverse` is certified the shortest** (#44).
  It returns `{distance, initialAzimuth, finalAzimuth, shortest}`.
  `shortest: true` means certified by the cut-point criterion (Itoh–Kiyohara
  2004, Jacobi's separation): the end comes no later than the cut point of
  the geodesic's start, checked by the code along the geodesic it computed;
  the theorem is cited, not proved in code. Where it cannot certify, the
  shorter geodesic found comes back with `shortest: false`. On Karney's test
  set (Zenodo 12510796, CC0) 0.15.7's inverse returned 6 of 4,998 answers
  that were not the shortest (up to 6% longer); 0.15.8 gives the shortest,
  2 of 4,998 left uncertified (on the cut locus, β₁ + β₂ = 0). **Changed: the
  end tolerance is relative**: a micrometre, or 1e-12 of the longest radius
  on a smaller body (0.15.7: an absolute 1e-6, coarse on a body of radius 1).
  `triaxialGeodesicCut(body, start, azimuth)` gives `{distance, position,
  kind: 'meeting' | 'conjugate'}`; a geodesic is the shortest to its end
  exactly when its length is at most `distance`. No new entry: named imports
  already shake the triaxial code out (#45).
- **Changed: regions off the canvas of a world map without a clip rectangle**
  (#68). `drawRegions`, `warmRegionPaths({view})` and `createRegionPainter`,
  under a projection of a sphere with no `clipExtent` and no clipping of its
  own (`postclip`), leave out the regions that cannot reach the canvas (grown
  by the widest stroke and two device pixels): such a region gets an empty
  path and is judged again by the next draw. Every other path is d3's path
  of all of the region, call for call; labels are placed as before.
  `style.unculled: true` builds every path. `cullingState(projection,
  {canvas: [x0, y0, x1, y1]})` reports such a map as `'canvas'`; without
  `canvas` it reports what `viewGeometry` does (`off`, `unjudged`). The
  development warning names the option.
- **Graticule labels on the canvas and beside other labels** (#69, #57).
  `graticuleLabels(lines, {extent: [[x0, y0], [x1, y1]]})` leaves out labels
  whose anchor is off the canvas (under `seamLabels: 'both'` a seam label on
  the canvas then gets its `side`); `avoid: boxes` keeps labels clear of
  rectangles `[left, top, right, bottom]` in the projection's pixels.
  `graticuleLabelBoxes(labels, {projection, measure})` and
  `mapLabelBoxes(placed, gap)` give the boxes to pass between
  `graticuleLabels`, `placeMapLabels` (`keepOut`) and the region painter
  (`labelKeepOut`). Without `extent` and `avoid` the labels are 0.15.7's to
  the byte.
- **`/bundler`: `maxBytes` per chunk** (#70). `copySharedChunks({maxBytes})`
  takes `number | ((chunk: CopyCandidate) => number)`; `CopyCandidate` is
  `{fileName, moduleIds, bytes}`. A number, or none, writes what 0.15.7
  wrote. **An entry named without a hash** (`main.js`, `sw.js`) keeps its
  name while its content changes with the plugin on or off: serve it with
  `Cache-Control: no-cache` or give it a hash; keep only hashed files
  `immutable`.
- **Registering a map loaded on demand**: `registerProjection(definition)`
  saves first-chunk bytes only when the callback takes the definition alone,
  `import('…/projections/<id>').then(m => m.definition)`; keeping the whole
  module gains nothing (measured on Warhammer).
- **Downstream builds**: the library's `dist` is built with Vite 8.4.2 since
  0.15.7, which moves a site's file names and contents without changing
  behaviour; compare a site's upgrade by pixels, not bytes.
- **Sizes** (gzip, against the 0.15.7 tarball): `drawRegions` +327 B,
  `createRegionPainter` +368 B, `warmRegionPaths` +313 B and
  `graticuleLabels` +169 B, **paid also by a page that uses none of the new
  options**; `cullingState` +147 B; `./overlays` +628 B, `./guides` +306 B,
  `./view` +51 B; `./geodesy` +1,228 B (`Ellipsoid` alone unchanged;
  `triaxialGeodesicDirect, triaxialGeodesicInverse` +906 B);
  `copySharedChunks` +56 B (build time). `drawPlaneRegions` −29 B;
  `viewGeometry` alone no larger than in 0.15.7. New: `./gpu` 2.3 kB, each
  `./gpu/<id>` 0.2 … 0.4 kB.

Added in 0.15.7 (a release of corrections to `/bundler`, one line of work
merged on `next` from 0.15.6; the write-up is `docs/bundler-0157.md`, the use
`docs/bundling.md`; sizes against 0.15.6: `docs/entry-sizes.md`). Only
`/bundler` changed; it runs at build time in Node. **No browser entry changed
in code** (the library is now built with Vite 8.4.2, whose minifier moves every
browser entry by −12 … +7 B gzip). Every new option left out behaves as 0.15.6
did, with the changes of behaviour marked **Changed** below: the names
`copySharedChunks()` writes, the text of its copies, and what
`firstScreenGuard()` reports.

New exports, by entry:

- `/bundler`: `renameChanged`, `hashIn`, `precompressAssets`,
  `vercelBrotliRoutes`, `ACCEPTS_BROTLI`, `PRECOMPRESS_FILES`,
  `BUNDLER_MODULES` and the types `HashedChunk`, `RenamedFile`,
  `RenameOptions`, `RenameResult`, `PrecompressOptions`, `PrecompressResult`,
  `PrecompressedFile`, `VercelBrotliOptions`, `VercelRoutes`.

New options on existing exports: `CopyChunksOptions.names` (`'auto' | 'short'
| 'readable'`), `.hashCharacters` and `.onRename` (`copySharedChunks` and
`copyChunks`).

No entry is added or removed: `package.json` `exports` has `./bundler` (with
its types, `dist/types/bundler/index.d.ts`, which declares every new export)
since 0.15.3, and `tests/unit/package-layout.spec.ts` checks every entry of
`exports`.

- **Changed: `copySharedChunks()` renames what it changes** (#65). It changes
  the importers of a copied chunk after Rollup or Rolldown hashed their names;
  0.15.6 kept the names, so one name could hold two contents (with and without
  the plugin; Warhammer: 8 files, the first-screen entry among them) and a cache
  that keeps hashed files `immutable` could serve the old bytes. Now each
  changed chunk whose name has a hash, and each chunk whose code names a renamed
  one (up to the entry), gets a new hash from its final code and that of every
  chunk it names (SHA-256, the same characters and length as the bundler's).
  Under Rollup the bundle's keys move; under Rolldown (Vite 8) the chunk's
  `fileName` changes and Vite's HTML, manifest and preload lists name the new
  file. The code, `imports`, `dynamicImports` and every asset that named an old
  name are rewritten; `onRename(list)` is told `{from, to}`. **A name without a
  hash keeps its name** (Rollup's `[name].js` entries such as `main.js`, and
  `index.html`): its content still differs with and without the plugin, so do
  not cache such files `immutable`. `renameChanged(bundle, changed, options)` and
  `hashIn(chunk)` are the step alone. Checked at the release on two sites built
  with the plugin and without: Warhammer (Vite 8.4.2) 0 of 429 names in both,
  Arda (Vite 7.3.8) 0 of 27; `index.html` differs in both, as it should.
- **Changed: the copies are written as a minifier would** (#63). For a minified
  (one-line) chunk the copied bindings take the shortest names free in both
  codes (0.15.6: `$oc0`, `$oc1`, …, an alias where the importer's name was a
  word of the chunk, and `;;`). All 45 maps under Vite, each map's chunk and
  what it loads beyond the first screen, gzip summed: 36,461 → 35,146 B
  (Mollweide 937 → 905, Winkel tripel 1,195 → 1,141). `names: 'readable'` keeps
  `$oc…` (the default for code on several lines, as Rollup without a minifier
  writes it).
- **Changed: `firstScreenGuard()` passes the bundler's own modules** (#66): an
  id that starts with `\0` (`BUNDLER_MODULES`: Rolldown's
  `\0rolldown/runtime.js`, which Vite 8.4 puts in the first chunk of a site with
  a CommonJS dependency, Vite's preload helper, Rollup's CommonJS helpers) is
  always allowed, also by `misplacedModules`. An `allow: /^\0/` (Homo) or
  `allow: /^\0?rolldown\/runtime\.js$/` (Warhammer) can go. **An output built as
  one file is not checked**: under `inlineDynamicImports`, `codeSplitting:
  false`, or the `iife` or `umd` format (Vite's default for a worker) the
  report is empty. A worker built with `worker.format: 'es'` is checked as
  before.
- **`precompressAssets({dir, out, quality, include, concurrency})`** (#61)
  compresses each file of `dir` that `include` takes at Brotli quality 11 (Node's
  zlib), checks that each copy decodes to the built bytes (or throws), and
  places the copies: `out: 'vercel'` (default) moves each file to
  `<dir>-identity/` and writes its copy to `<dir>-br/`; `{br, identity}` names
  the two; `'sibling'` writes `<file>.br` beside each file (nginx
  `brotli_static`, Caddy). The default `include` is `PRECOMPRESS_FILES`: `.js`,
  `.mjs`, `.cjs`, `.css`, `.json`, **`.map`, `.svg`, `.txt`**, `.xml`, `.wat`.
  `vercelBrotliRoutes({path, br, identity, extensions, cacheControl})` gives
  the vercel.json `rewrites` and `headers` that serve them (put them before the
  project's own), and `ACCEPTS_BROTLI` is the `Accept-Encoding` pattern of the
  sites' rules (refuses `br;q=0`).
  **⚠ A site that keeps its own vercel.json rules for `js|css|json` only must
  pass `include` with the same extensions** (`include: /\.(?:js|css|json)$/`):
  with the default, its `.svg`, `.map` and `.txt` files are moved out of `dir`
  and no rule of the site sends their URLs to the new directories, so they
  answer **404**. Rules from `vercelBrotliRoutes()` with its default
  `extensions` cover the default `include`; pass the same list to both.
- **Two ways to register a map loaded on demand** (#64; nothing changed in the
  library): `import('…/projections/<id>').then(m => m.register())` puts
  nothing in the first chunk and the registration in each map's chunk;
  `registerProjection(m.definition)` puts the registration once in the first
  chunk and only the definition in each map's chunk (about −100 B gzip per map,
  +50 B once). A page that loads maps on demand often takes the second; a page
  that should carry nothing for maps it may never load (Evo's workers) keeps
  `register()`. Both give the same registry.
- **Sizes**: `/bundler` is build time only and is measured for Node: the entry
  20.3 → 27.9 kB minified, 7.4 → 10.7 kB gzip (+3,244 B); `copySharedChunks`
  +1,873 B gzip (with `renameChanged`), `firstScreenGuard` +80 B,
  `splitModules` +3 B; `precompressAssets` 1.0 kB, `vercelBrotliRoutes` 0.5 kB,
  `renameChanged` 1.3 kB gzip. No plugin import carries the precompression or
  zlib. **Browser entries: unchanged.**

Added in 0.15.6 (four lines of work merged on `next` from 0.15.5: graticule
labels and the select tool, the `/bundler` plugins, projection bounds and
centre scales, and the view culling in development; the write-ups are
`docs/labels-0156.md`, `docs/bundler-0156.md`, `docs/proj-0156.md` and
`docs/cull-dev-0156.md`; sizes against 0.15.5: `docs/entry-sizes.md`). Every
new option left out behaves as 0.15.5 did, with the changes of behaviour marked
**Changed** below: graticule labels under `seamLabels: 'both'` and under
`measure`, the bounds of three maps and of a site's measured bounds, the
centre scales `matchZoom` reads and the definitions it refuses, `register()`,
the development warning and the points the culling asks of a framed map, and
the sizes.

New exports, by entry:

- `/overlays`: `cullingState` and the types `CullingState`, `CullingMode`,
  `CullingReason`.
- `/projections`: `measureCentreScale`.
- `/editor`: the type `PointerDownOptions`.
- `/bundler`: `copySharedChunks`, `copyChunks`, `DEFAULT_COPY_MAX_BYTES`,
  `firstScreenGuard`, `misplacedModules` and the types `CopiedChunk`,
  `CopyChunksOptions`, `CopySharedChunksOptions`, `CopySharedChunksPlugin`,
  `FirstScreenGuardOptions`, `FirstScreenGuardPlugin`, `FirstScreenModule`.

New fields and options on existing exports: `ProjectionDefinition.centreScale`
(`.` and `/projections`); `GraticuleLabelOptions.order` and `.step`, and
`GraticuleLabel.side` (`/guides`); `VectorEditorOptions.keepSelection` and
`pointerDown(pixel, projection, {keepSelection})` (`/editor`, and
`useVectorEditor` of `/react/editor` passes it on).

No entry is added or removed; the new functions are in the entries that hold
their kind (`/bundler` is build-time and runs in Node), and a page that does
not import them carries none of their code (the shaking tests of each line hold
this).

- **`graticuleLabels`** (`/guides`): `order: 'roundest' | 'parallels-first'`
  (default `roundest`, 0.15.5's; `parallels-first` lets every parallel claim
  its room before every meridian, Evo's rule) and `step: [lonDeg, latDeg]`
  (only lines on multiples of the steps are labelled; others take no room).
  The result is still in the order of `lines`.
  **Changed under `seamLabels: 'both'` (#54):** an anchor is somewhere only if
  the projection gives a finite pixel and its `stream` keeps the point (d3's
  clip angle and clip extent both count): an azimuthal map with `clipAngle`
  (Stellaris, 179.999°) no longer gets a second 180° off its disc; a label
  whose anchor is nowhere is left out. **Changed (#56):** a linear plane frame
  (`planeFrameProjection`, d3's `geoIdentity`) has no seam, and a ±180°
  meridian there is now labelled at both ends. **Changed under `measure`
  (#55):** two boxes whose gap is exactly 0 crowd (the later is left out;
  0.15.5 kept both); with `minSpacingPx` a gap equal to it is still enough.
  Each label of a meridian labelled at both edges carries `side: 'left' |
  'right'` (others have no `side`, so their JSON is 0.15.5's). Without these
  options the result is 0.15.5's to the byte.
- **`VectorEditor` `keepSelection`** (#52): `new VectorEditor({keepSelection:
  true})`, or for one press `pointerDown(pixel, projection, {keepSelection:
  true})`: a press of the select tool on nothing leaves the selection and
  reports `{action: 'deselect', dragging: false, hit: null}`. Default false
  (clears, as before).
- **Changed: projection bounds measured between whole degrees** (#43).
  `measureUnitBounds` climbs from the farthest whole-degree points to 1e-9°,
  so bounds only move outward and stay points d3 draws. The catalogue's
  carried bounds change for three maps: loximuthal (x 2.9393051376 →
  2.9393222956), Bonne (x 2.1354150924 → 2.1354346034, south y −2.4833550566 →
  −2.4834477608) and polyconic (y 2.4076245433 → 2.4076333597); the other 37
  measured maps are unchanged to 11 digits. A camera on loximuthal is
  8.4e-6 of a zoom smaller, on Bonne 1.3e-5; `fitZoom`/`matchZoom` move by
  the same (polyconic's `fitZoom` by 5.3e-6). A site's own definition with
  `bounds: measuredBounds(create)` gets bounds larger by what whole degrees
  missed: 0 to 3.7e-5 of the extent for maps like the catalogue's, up to
  3.2e-3 for d3's transverse Mercator (x 3.1316 → π). One measure takes
  3–30 ms (2–15 before).
- **`ProjectionDefinition.centreScale`** (#59): `number | ((latitude) =>
  number)`, the scale at the middle of the map in projection units per radian.
  `matchZoom` reads it instead of measuring the d3 projection at each call;
  every map of the catalogue carries it, and the core five and the four
  azimuthal maps stay in its table (known before their modules load).
  `measureCentreScale(create, camera)` (`/projections`) measures it as 0.15.5
  did. **Changed:** `matchZoom` refuses a site's own definition with neither a
  table entry nor `centreScale` (`Projection <id> gives no centreScale`); pass
  `centreScale: measureCentreScale(create, camera)` to keep 0.15.5's result to
  the bit. **Changed:** the nine maps of `camera: 'longitude'` (Lambert
  cylindrical, Behrmann, Gall–Peters, Albers' conic, Miller, Gall's
  stereographic, Patterson, the conformal and equidistant conics) use closed
  forms: their zooms move by at most 5.3e-10 to ±85° and 6.3e-7 near the poles
  (the error of 0.15.5's central differences); the 32 maps of `camera:
  'rotate'` are within 5e-13 of 0.15.5; the core five and the four azimuthal
  maps take the same code as before.
- **Changed: `register()` of `/projections/<id>` no longer calls
  `registerProjection`** (#51): it registers its own id (refusing another
  definition under it, `Projection <id> is already registered`), its frame and
  clears the latitude range cache. A worker that uses `createProjection` and
  `import()`s maps no longer keeps `registerProjection` in its first chunk
  (Evo: −54 B gzip); each map's chunk carries its registration (+80 B).
  `registerProjection` itself is unchanged; registering twice is harmless.
- **`cullingState(projection, options?)`** (`/overlays`, #48): `{mode,
  reason}` for how `viewGeometry` and `drawRegions` judge a view (`'frame' |
  'caps' | 'plane' | 'off'`; `reason` for `'off'`: `'own-stream' | 'rotation' |
  'clip' | 'circle' | 'unjudged' | 'not-a-projection'`). Meant for development
  and tests. **Changed: a development build warns once per reason** in the
  console when `viewGeometry`, `drawRegions` or the region painter meet a
  view of a sphere they cannot cull (a host that wraps `projection.stream`
  anew on each call: keep one wrapper per sink in a `WeakMap`). The test is
  `(typeof process !== 'undefined' || nodeEnvWritten()) &&
  process.env.NODE_ENV !== 'production'`: Vite's dev server warns in the
  browser; a production build of Vite, Rollup with `@rollup/plugin-replace`,
  webpack, Next or Bun with `--define` carries neither the warning nor
  `cullingState`'s module; a page without a bundler gets no warning and no
  error; tests under `NODE_ENV=test` get it.
- **Changed: a framed map is not asked points of its clip circle** (#49): a
  map whose registered frame fits no longer sends up to 58 probe points through
  `projection.stream` per view (a host counting its stream counts 38–58 fewer
  on globes and azimuthal maps; the picture is the same). Maps without a frame
  under a clip circle are still probed.
- **Changed: Ginzburg VI, IX and Van der Grinten IV culled right without a
  frame** (#46): the point opposite the rectangle's cap counts as shown when d3
  draws it where the map puts it (and four points round it are checked), so a
  formula or inverse that misses the middle of the map no longer hides lines
  there (0.15.5: 2–4 of 250 views wrong).
- **`planeFrameProjection` draws the Sphere** (#56): its stream draws the Sphere
  as the outline of the frame's extent, so `geoPath(projection).bounds({type:
  'Sphere'})` and fitting work (they threw).
- **`/bundler`** (build time, Node): `copySharedChunks({maxBytes, include,
  onCopy})` copies small stateless chunks that only lazy chunks share into each
  importer (`DEFAULT_COPY_MAX_BYTES` 1024; a map chosen through
  `/projections/<id>` is one request, not two; the first-screen chunks are not
  changed); `copyChunks(bundle, parse, options)` is the same on a bundle
  object. `firstScreenGuard({entries, allow, level, onReport})` fails a build
  whose statically loaded chunks hold a module reached only through `import()`
  (`level: 'warn'` reports); `misplacedModules(bundle, importedIds, options)` is
  the check alone. `splitModules()` is unchanged in behaviour (+7 B gzip
  imported alone, a shared scope walker; build time only).
- **Changed: sizes** (gzip, against the 0.15.5 tarball, d3 external,
  production builds): `/guides graticuleLabels` +336 B (`./guides` +313);
  `/projections registerExtendedProjections` +409 B and `./projections`
  (`export *`) +835 B (45 centre scales, the longer measures);
  `measureUnitBounds` +319 B; `viewGeometry` +191 B, `drawRegions` +205 B,
  `createRegionPainter` +102 B (the #46/#49 fixes and `cullingState`'s hook;
  the warning is not in a production build); `./overlays` +384 B;
  `planeFrameProjection` +82 B; `. matchZoom` −114 B and Homo's
  `createProjection, normalizeCamera, registeredProjections, matchZoom` −83 B;
  `register()` of Mollweide, the azimuthal equal-area map, transverse
  Mercator and Albers' conic about −53 B each, of the conformal conic +7 B;
  `/editor VectorEditor` +21 B; `./bundler` +3.8 kB (the two plugins).

Added in 0.15.5 (five lines of work merged on `next` from 0.15.4: what a press
of the editor did and graticule labels kept apart by their boxes, zoom and
names of the projections, point writers and triaxial bodies, and two lines of
frames for the view culling; the write-ups are `docs/edit-labels-0155.md`,
`docs/zoom-names-0155.md`, `docs/writers-triaxial-0155.md`,
`docs/frames-more-0155.md` and `docs/frames-core-0155.md`; sizes against
0.15.4: `docs/entry-sizes.md`). Every new option left out behaves as 0.15.4
did, with the changes of behaviour marked **Changed** below: `pointerDown`'s
result and the still click, -0 in the KML and GPX writers, `matchZoom` and
`fitZoom` on the four azimuthal maps, the culling of maps that turn or clip
otherwise than they say and of the four maps whose definitions now carry
frames, the sizes, and an inverse triaxial geodesic that is not proved the
shortest.

New exports, by entry:

- `.`: `ProjectionLabel` and one label per projection (`mollweideLabel`,
  `equalEarthLabel`, ... `winkelTripelLabel`; 50).
- `/projections`: the same 50 labels and `ProjectionLabel`; the frames
  `conicConformalFrame`, `conicEqualAreaFrame`, `conicEquidistantFrame`,
  `transverseMercatorFrame`; the types `FrameReading` and `FrameBox`.
  `/projections/conic-conformal`, `conic-equal-area`, `conic-equidistant` and
  `transverse-mercator` each export their frame as well.
- `/overlays`: the four frames, `setViewIdle`, `sliceIdle`, and the types
  `IdleScheduler` and `IdleDeadline`.
- `/editor`: the types `PointerDownResult` and `PointerDownAction`.
- `/data/points`: `writeKmlPoints`, `writeGpxWaypoints` and the type
  `XmlWriteOptions`.
- `/guides`: `groundFrame` and `triaxialDistortion`.
- `/geodesy`: `triaxialGeodesicDirect`, `triaxialGeodesicInverse` and the
  types `TriaxialBody`, `TriaxialGeodesicDirect`, `TriaxialGeodesicInverse`.

No entry is added or removed; the new functions are in the entries that hold
their kind, and a page that does not import them carries none of their code
(the shaking tests of each line hold this).

- **Changed: `VectorEditor.pointerDown(pixel, projection)` returns a
  `PointerDownResult`** `{action, dragging, hit}`: `action` is one of
  `'drag-vertex' | 'insert-vertex' | 'drag-feature' | 'select' | 'deselect' |
  'add' | 'finish' | 'pending' | 'none'`; `dragging` is true when the press
  grabbed something that follows the pointer until `pointerUp` or
  `pointerCancel` (a host that pans the map on drag pans only when it is
  false, and need not call `pickFeature` first); `hit` is what the select
  tool picked. It returned `undefined` before; callers that ignore it are
  unaffected. **A still click moves nothing**: a drag moves nothing until the
  pointer leaves the pixel it was pressed at, so pressing and releasing a
  vertex, a point or an edge without moving leaves the features the same
  objects and adds no history step (0.15.4 moved the line, by 0.07° on an
  edge at Mercator zoom 2, and recorded an undo step). A move of one pixel
  still moves; pressing an edge of the selected feature still inserts a
  vertex (one step).
- **`graticuleLabels`** (`/guides`) takes, each with `projection`:
  `measure(text, label) => [width, height]` or `[width, height, dx, dy]`
  (labels whose boxes overlap, or lie closer than `minSpacingPx` across and
  down, are left out; roundest values first); `minSpacingPx: [x, y]` (paired
  spacing; a number keeps 0.15.4's distance between anchors without
  `measure`); `seamLabels: 'both'` (a meridian on the map's seam is labelled
  on both edges; globes get nothing added). Without these options the result
  is 0.15.4's to the byte.
- **`matchZoom(from, to, camera)`** takes a `ProjectionDefinition` for either
  map (the `definition` of `/projections/<id>`, or a site's own, registered or
  not), and knows the core five and the four azimuthal maps (equal-area,
  equidistant, stereographic, gnomonic) without their definitions: a site can
  match the zoom of an azimuthal map before its module has loaded.
  **Changed:** the four azimuthal maps' centre scale and width are written as
  closed forms (stereographic's centre scale is 0.5; widths 4, 2π, 2 tan 71°,
  2√3; their bounds π, 2, tan 71°, √3), so `matchZoom` and `fitZoom` to or
  from them move by at most 8e-6 of a zoom (equidistant 8.0e-6,
  gnomonic 5.8e-8, stereographic 4.1e-8, equal-area 1.0e-8); every other pair
  of maps gives 0.15.4's result to the bit.
- **The registry is its own module** (`core/projectionRegistry.ts`);
  `core/projection.ts` re-exports its functions, so every import path of
  0.15.4 works. `register()` of a `/projections/<id>` imports the registry
  alone and no longer carries the core table (about 0.5 kB gzip less;
  `. registerProjection` −0.6 kB, −9.0 kB with d3 bundled). `createProjection`
  carries the module boundary: +20 B gzip for a page that imports only it.
- **Labels** (`.` and `/projections`): `mollweideLabel: ProjectionLabel =
  {en, zh}` and one per projection, the `name` of the matching `Name`
  constant as a literal of its own, so neither brings the other (a label is
  about 64 B gzip smaller than its name). The `Name` constants and
  `projectionNames` are unchanged.
- **Point writers** (`/data/points`): `writeKmlPoints(features, options)` and
  `writeGpxWaypoints(features, options)` write Point features (and, for KML,
  placemarks without a geometry) with the bytes of `writeKml` and `writeGpx`,
  and refuse any other geometry with a `TypeError` naming the full writer; a
  bundle of them carries no code for lines, polygons, routes or tracks
  (`writeDelimited, writeKmlPoints, writeGpxWaypoints` is 0.42 kB gzip
  smaller than `writeDelimited, writeKml, writeGpx`). `XmlWriteOptions.
  quoteEntities: true` (all four XML writers) writes `"` as `&quot;` and `'`
  as `&apos;` in text and attributes; the readers give back the same
  features; default off, 0.15.4's bytes. **Changed: a coordinate or height of
  -0 is written as `0`** by `writePointTable`, `writeKml`, `writeGpx` and the
  point writers (0.15.4 wrote `-0`); property values and `writeDelimited`
  cells keep -0. **Changed:** the full `writeKml`/`writeGpx` grow by 125 B
  gzip.
- **Triaxial bodies.** `/guides`: `groundFrame(projection, at, body, step?)`
  is `localFrame` in pixels per metre of ground (`north` along the meridian,
  `east` at right angles to it in the tangent plane); `triaxialDistortion(
  projection, at, body, radius)` is Tissot's indicatrix of a map of the body
  at a nominal scale of `projection.scale()` pixels per `radius` metres (`h`,
  `k`, extremes `a`, `b`). `body` is `triaxialEllipsoid({a, b, c,
  latitude})`. `distortion`, `localFrame`, `scaleBar` and
  `tissotIndicatrices` are unchanged. `/geodesy`:
  `triaxialGeodesicDirect(body, start, azimuth, distance)` gives the end
  `{position, finalAzimuth}` (RK4 on the geodesic equation, steps of at most
  1/1024 of the least radius); `triaxialGeodesicInverse(body, a, b)` gives
  `{distance, initialAzimuth, finalAzimuth}` or null where it does not
  converge (near the antipode), and refuses poles as ends. **Not claimed (in
  0.15.5; since 0.15.8 the inverse is certified by the cut-point criterion
  and returns `shortest`, see "Added in 0.15.8"): the inverse geodesic on a
  triaxial body is not proved to be the shortest**; on
  ellipsoids of revolution every answer equals Karney's shortest within
  0.7 µm, and a fan of 360 geodesics finds none shorter on the 3:2:1 test
  body, but there is no proof for all pairs. A WGS84 inverse takes about
  5 ms, the direct problem about 0.3 ms. No polygon areas, rhumb lines or
  circles on a triaxial body.
- **Frames that read their own bounds** (`/overlays` and `/projections`):
  `ProjectionFrame.shape` takes `'conic' | 'transverse'`, with the optional
  fields `read(projection)` (a `FrameReading`: `raw`, `beyond`, `share`,
  `first?`) and `roll` (degrees the map turns the sphere about its middle
  beyond the third angle of `rotate()`). `conicConformalFrame`,
  `conicEqualAreaFrame` and `conicEquidistantFrame` know d3's conic maps
  with any parallels that make a cone, any rotation, scale and translate
  (not `angle()` or reflections); `transverseMercatorFrame` knows
  `geoTransverseMercator` with any rotation (`roll: 90`). **Changed: the
  definitions of `conic-conformal`, `conic-equal-area`, `conic-equidistant`
  and `transverse-mercator` carry these frames**, so `createProjection`,
  `registerProjection`, `registerExtendedProjections` and `register()` of
  their `/projections/<id>` register them: these maps are now culled by their
  formula (steady frames 26–80% faster from zoom 3.6 in the write-up's
  measure). To keep their first frame at 0.15.4's cost, a reading says from
  what share of the sphere a line seen the first time goes to d3 whole and
  is prepared in idle time (`FrameReading.first`, measured): 0 on the cones
  (always whole first), 0.2 on transverse Mercator; every other map keeps
  `LINES_WHOLE_FIRST` = 0.4. As in 0.15.4 this needs an idle callback; with
  none every first view is judged.
- **Changed: maps that turn or clip otherwise than they say.** Transverse
  Mercator **without** a registered frame was culled on `rotate()`, a quarter
  turn off what d3 applies, and drew wrong under a clip circle in 0.15.4
  (39 views in the 20-seed polar corpus): the culling now recognises d3's
  transverse Mercator formula on the hidden turn and takes that turn for the
  marks, seam, poles and circle, with no formula bounds. A projection that
  makes a new stream for each sink (the polyhedral, interrupted and Gilbert
  maps, Armadillo, Berghaus, Gingery, HEALPix), and a view whose clip circle
  d3 does not draw where the culling assumes (`circleHolds`, a check of a few
  points: Hammer retroazimuthal under circles up to 100°), are no longer
  culled: everything goes to d3, as for an unknown map. `geoGinzburg6`, `geoGinzburg9` and `geoVanDerGrinten4` (not in
  the catalogue) still draw wrong in 2–4 of 250 frameless views, as in
  0.15.4.
- **Long lines under any azimuthal clip circle** (#11): runs and groups of
  lines go at once under clip circles other than a hemisphere when their cap
  keeps 3e-6 rad clear of d3's chord (`capChordFree`); d3 draws the same.
- **Idle preparation in a worker** (`/overlays`): `setViewIdle(scheduler |
  null)` sets the scheduler the culling uses in place of the realm's
  `requestIdleCallback` (null reverts; what is queued moves over);
  `sliceIdle(slice = 2, delay = 0)` is one built on `setTimeout`, giving each
  callback `slice` ms. In a worker: `setViewIdle(sliceIdle())`. With neither
  nothing changes from 0.15.4.
- **Changed: sizes** (gzip, against the 0.15.4 tarball, d3 external):
  `viewGeometry` +810 B, of which +549 B is the fix of maps that turn or clip
  otherwise than they say (every import that judges views carries it;
  `drawRegions` +723, `createRegionPainter` +707; no frame code); Azeroth's
  map chunk 17,891 → 18,746 B. `. createProjection` alone +20 B. `writeKml`,
  `writeGpx` (with `writeDelimited`) +125 B. Each `/projections/conic-*`
  `register` carries its frame: +1.1 kB over the registry split alone,
  +0.6 kB against 0.15.4 (1.7 kB); `/projections/transverse-mercator`
  `register` is still 0.17 kB smaller than in 0.15.4. `/projections`
  (`export *`) +1.9 kB, `registerExtendedProjections` +1.0 kB, `.`
  (`export *`, the labels) +0.8 kB, `/overlays` +2.1 kB, `/geodesy` +1.5 kB,
  `/guides` +0.7 kB, `/editor` +0.13 kB.

Added in 0.15.4 (three lines of work, each cut from 0.15.3: smaller APIs the
sites asked for, names and chunks of the projections, and frames, zoom and
first views of the view culling; the write-ups are `docs/misc-apis.md`,
`docs/names-chunks.md` and `docs/frames-0154.md`; sizes against 0.15.3:
`docs/entry-sizes.md`). Every new option left out behaves as 0.15.3 did, with
three changes of behaviour, each marked **Changed** below: lines seen the first
time near the 55% rule, `splitModules()`'s default, and the size of the
catalogue.

- **Point writers** (`/data/points`): `writeDelimited`, `writePointTable`,
  `writeKml`, `writeGpx` and `writeGeoJSON`, the inverses of
  `parseDelimited`, `readPointTable`, `readKml` and `readGpx`, plus GeoJSON
  text. A writer writes what the caller passes and nothing else (no notice,
  licence or source line; a site passes its own as a name, description,
  metadata, property or row). What a writer cannot write so that its reader
  gives it back is refused (`TypeError` for a wrong kind of value or geometry,
  `RangeError` for a value out of range: NaN, ±Infinity, a longitude outside
  −180…180 or a latitude outside −90…90, characters XML 1.0 does not allow),
  never dropped or changed silently; `writeGpx` takes `unwritable: 'skip'` to
  leave out what GPX has no element for (ids, polygons, other properties).
  Numbers are written as the shortest text that gives back the same double.
  `writeDelimited` writes RFC 4180 records (CRLF by default, `bom`,
  `formulaGuard` for spreadsheet formulas); `writePointTable` writes Point
  features without a height as `longitude`, `latitude`, the id and one column
  per property; `writeKml` writes KML 2.2 with `folders`, ExtendedData and
  Multi geometries as MultiGeometry (read back as GeometryCollection);
  `writeGpx` writes GPX 1.1 (`creator` required) with waypoints, routes and
  tracks. None changes its input. A page that imports only the readers loads
  the same bytes as before.
- **Paths of any feature** (`/overlays`): `featurePaths(projection,
  {pointRadius})` returns a function that gives the `Path2D` of any GeoJSON
  object under the projection as it is when called, written by d3 into the
  Path2D, so `ctx.fill(path)` and `ctx.stroke(path)` draw the pixels of
  drawing through d3 into the context. Paths are kept per object (by
  identity, weakly), one projection at a time (by `projectionKey`): call
  `featurePaths` again after the projection changes, and do not change an
  object after its path is made. `warmFeaturePaths(projection, objects,
  {pointRadius, budgetMs = 8, signal})` builds them in time slices and
  resolves true when they are ready for the projection as it is at the end,
  false when it changed meanwhile; an aborted `signal` rejects. `mapPath`
  (`/view`) is typed `MapPath`, whose `digits` also takes null, as d3-geo 3.1.
- **`createViewRaster().prepare(projection, paint, {width, height,
  transform?, key?})`** (`/overlays`) paints and keeps the bitmap that `draw`
  would paint for a context of that size and transform, without a canvas;
  a later `draw` with that size, transform (compared number for number),
  projection and key shows it without painting and returns `'reused'`.
- **`graticuleLabels(lines, {minSpacingPx, projection})`** (`/guides`) leaves
  out labels whose projected anchors lie closer than `minSpacingPx` to a label
  kept before them, taking the roundest values first (90, 60, 45, 30, ... of a
  degree; meridians before parallels of the same rank); a label the projection
  puts nowhere is kept. Without `minSpacingPx` the labels are 0.15.3's;
  `minSpacingPx` without `projection`, or negative, is a `RangeError`.
- **Triaxial ellipsoids** (`/guides`): `triaxialEllipsoid({a, b, c, latitude:
  'planetocentric' | 'planetographic'})` with the caller's radii in metres
  (the library holds none); `nightHemisphere`, `terminator` and
  `solarAltitude` take it as `body`, and `scaleBar` in place of the radius.
  The night's vertices are exact; on a planetographic body the polygon is the
  sphere's; on a planetocentric body at depression 0 the terminator is a
  great circle, at other depressions d3's great-circle edges stand off the
  true line by at most 0.003° at the default precision of 2°. `a = b = c`
  gives the spherical answers. `distortion`, `localFrame`,
  `tissotIndicatrices` and the geodesy of `/geodesy` still use the sphere or
  an oblate ellipsoid.
- **Names by id** (`.` and `/projections`): one constant for each of the 50
  projections, its id in camel case with `Name` (`equalEarthName`,
  `eckert4Name`, `mtFlatPolarQuarticName`, ...), the very objects
  `projectionNames` lists, in the same order. A page carries the constants it
  imports and no other; one that imports `projectionNames` carries all 50.
- **`/projections/<id>` is one chunk.** Each definition carries its bounds as
  numbers (`measureUnitBounds` rounded outward to 11 significant digits, within
  1e-9 of the measure; transverse Mercator keeps its square of 2π), and the
  four azimuthal maps write their d3-geo 3.1.2 formulas each in its own
  module (every point and inverse equal to d3's, to the bit). An entry imports
  only `core/projection.js`, `core/frames.js` where it has a frame, and d3,
  which a map page has on its first screen already. A map of
  d3-geo-projection still brings that package's `math.js` (214–250 B gzip)
  beside the first such map a page loads. `measureUnitBounds` and
  `measuredBounds` stay exported from `/projections`; the module that holds
  them is `projections/bounds.js` (it was `define.js`, which no entry
  exports).
- **Changed: the catalogue is larger.** `/projections` and
  `registerExtendedProjections` carry 180 numbers of bounds and four copies
  of the azimuthal inverse instead of the code that measured the bounds:
  `registerExtendedProjections` +678 B gzip, `/projections` (`export *`, with
  the names and `matchZoom`) +1,665 B. A page that offers a few maps can load
  their `/projections/<id>` entries instead, each 0.5–0.6 kB gzip smaller
  than in 0.15.3.
- **`/bundler`**: `splitModules({include?, minPartSize?})`,
  `DEFAULT_MIN_PART_SIZE` (100), `isSplitPart(id)` and `splitSource(id)`.
  **Changed:** after the split, parts under `minPartSize` bytes of source that
  read only such parts (d3's constants, aliases and one-line helpers) become
  one part, so they no longer make chunks of a few bytes (Solar's 34 B of
  `Math.abs`, Stellaris's 139 B). `minPartSize: 0` splits byte for byte as
  0.15.3. A part's id stays the module's id with `?orbcraft-split=` and a
  number; the number is not part of the interface, `isSplitPart` and
  `splitSource` are. The hooks carry filters and splits are cached by id and
  code for the process: a cold `vite build` of Stellaris or Solar costs
  21–24 ms more than without the plugin instead of 45–70 ms.
- **Winkel tripel is known by its formula.** `ProjectionFrame.shape` gains
  `'monotone'` (x odd in the turned longitude and even in the latitude, y the
  other way round; x rising with the longitude and its size falling away from
  the equator; y rising with the latitude and its size away from the middle
  meridian). Internally the culling's view frame (`sphereView(projection).frame`
  in `overlays/caps`, not exported) gains `monotone`, and `cylindrical` stays
  true for pseudocylindrical maps only.
  `winkelTripelFrame` (`/projections` and `/projections/winkel-tripel`) is
  d3-geo-projection 4.0.0's `winkel3Raw` step for step, and the definition of
  `winkel-tripel` carries it, so `createProjection`, `registerProjection`,
  `registerExtendedProjections` and `register()` register it; a map made with
  `geoWinkel3()` is known by it once registered. Fourteen definitions of
  `projectionCatalog` now carry a frame. d3 draws the same picture; it is
  given 35% of the points of lines instead of 59%. Registering a `monotone`
  frame asserts that shape. Aitoff and Hammer have it and are not given
  frames; transverse Mercator and the conic maps are not culled by a frame.
- **`matchZoom(from, to, camera)`** (`.` and `/projections`): the zoom at
  which `camera` on `to` shows the point in the middle of the viewport at the
  scale it has on `from` (the root of the product of the two principal
  scales there; on a map with `camera: 'longitude'` the point of the central
  meridian at the camera's latitude). The core five come from their formulas
  and bring no d3 projection; other registered maps are measured on their d3
  projection. Not clamped; an unregistered id throws, as `fitZoom` does.
  Equirectangular to azimuthal equal-area is log2(π / 2) out.
- **Changed: lines seen the first time near the 55% rule go to d3 whole.**
  Where the realm has `requestIdleCallback` (a page's main thread), a view
  that shows `LINES_WHOLE_FIRST` = 0.4 of the sphere or more and less than
  0.55 returns a LineString or MultiLineString it has not prepared as it is
  (the argument itself) and queues it; idle time then makes its stretches,
  runs and groups (sixteen lines between looks at the clock), so the next view
  judges it at the cost of a steady view. A geometry judged on its first view
  has its runs and groups made in idle time too. `viewGeometry` asks for the
  callback itself, with a timeout of 200 ms, after which it takes 2 ms of a
  busy frame. What d3 draws is the same, command for command; only what it is
  given differs. **Without `requestIdleCallback` (Node, Bun, a worker)
  nothing changes from 0.15.3.** Below 0.4 the first view is judged as before.
  On Homo's coasts at 4× CPU slowdown, phone Mercator at zoom 1.6 (0.503 of
  the sphere) draws its first frame as fast as drawing whole, so Homo's
  Mercator exception can go.
- **Sizes of the culling.** `viewGeometry` returns the same as 0.15.3 with
  0.9 kB minified less code for the same work; the monotone shape (+1.2 kB
  minified, +0.43 kB gzip, in every bundle of the culling) and the idle
  preparation (+1.0 kB, +0.44 kB) are added on top, so Azeroth's map chunk
  is 45,999 / 17,891 B minified / gzip against 44,633 / 17,264 in 0.15.3
  (d3 external). The formula of Winkel tripel is in its entry only.

Added in 0.15.3 (four lines of work: map formulas registered one map at a
time, editor and projection APIs, `/bundler`, and the cost of `viewGeometry`;
every new option left out behaves as 0.15.2 did; the full write-ups are
`docs/cull-split.md`, `docs/editor-api.md`, `docs/bundling.md` and
`docs/view-cost.md`; sizes against 0.15.2: `docs/entry-sizes.md`):

- **The view culling knows a map by a registered frame.** Since 0.15.0 the
  culling of `/overlays` (`viewGeometry`, `drawRegions`, `warmRegionPaths`,
  `createRegionPainter` and what is built on them) knows thirteen maps by their
  formula (`sphereView(projection).frame`). In 0.15.3 each formula is a
  `ProjectionFrame`, `{shape: 'azimuthal' | 'pseudocylindrical', raw(lambda,
  phi)}`, and the culling knows only the maps whose frame is registered:
  - `createProjection(id, ...)` (directly or through `mountMapView`) registers
    the frame of every map it makes, in the realm where it makes it (a worker
    that makes its own projection registers in that worker);
    `registerProjection(definition)`, `registerExtendedProjections` and
    `register()` of `/projections/<id>` register the frames of the definitions
    they register (`ProjectionDefinition.frame?: ProjectionFrame`).
  - **A site that makes its d3 projections itself** (`geoOrthographic()`,
    `geoEqualEarth()`, ... handed to `viewGeometry` or `drawRegions`) must
    register the frames of the maps it draws, once, before drawing:
    `registerProjectionFrame(equalEarthFrame, orthographicFrame, ...)`. Without
    that, such a map is culled by its clip circle and the cap of what its clip
    rectangle shows, as any unknown map: d3 draws the same picture, but is
    given more of what lies off the map, so the frame is slower (with no frame
    registered the thirteen-map corpus gives d3 23.4 million of 35.0 million
    points instead of 16.9 million). Nothing warns about a missing frame.
  - `registerProjectionFrame(...frames)` and `registeredProjectionFrames()`
    (`.` and `/projections`); registering twice changes nothing, registration
    is global to the realm and cannot be undone, and the order changes only
    how many formulas are tried (at most one matches a projection, at ten
    points, azimuthal ones only under a clip circle).
  - The thirteen frames: `equalEarthFrame`, `mercatorFrame`,
    `orthographicFrame`, `equirectangularFrame`, `naturalEarthFrame` from `.`
    (also re-exported by `/projections`); `stereographicFrame`,
    `azimuthalEqualAreaFrame`, `azimuthalEquidistantFrame`, `gnomonicFrame`,
    `sinusoidalFrame`, `mollweideFrame`, `eckert4Frame`, `robinsonFrame` from
    `/projections`, each also from its own `/projections/<id>`. A bundle carries
    the formulas it registers and no other. The four azimuthal frames are the
    raw functions on which the catalogue draws those maps (d3-geo 3.1.2's, to
    the bit); a map d3 makes itself is known by them all the same.
  - Registering a frame asserts that the formula has its shape (azimuthal:
    s(X)·(Y, Z) with s positive and falling; pseudocylindrical: x = λ·f(φ),
    y = g(φ), g rising, f even and falling away from the equator). The
    library's thirteen are sampled for it by the unit tests; nothing checks a
    frame a site writes itself.
- **`viewGeometry` costs less, and gives lines whole on far views.**
  - `beyondFrame` reads a frame from tables made on its first call (f or s at
    129 grid points, and the latitudes where the map crosses the top and the
    bottom) and evaluates the formula only for a cap within a few millionths
    of a side; every answer is the formula's.
  - The first view of a geometry makes only the caps of its stretches, as
    0.15.0 did; the caps of whole lines and runs, and the groups of a
    MultiLineString, are made by its second view. What is returned is the
    same on both.
  - **The 55% rule.** Where the view's clip rectangle shows 55% of the
    sphere's surface or more (`LINES_WHOLE_FROM`, internal; measured for maps
    whose frame is known), every LineString and MultiLineString is returned as
    it is (the argument itself), so d3 strokes it whole. Polygons are still
    judged. The orthographic globe never shows more than half the sphere, so it
    always judges; plane frames are not affected; a map without a registered
    frame never takes the rule. Homo's phone views reach 0.55 at the zooms
    where its own exceptions (a canvas over half the map's box) gave lines to
    d3 whole, so those exceptions can go.
  - The kept caps live in WeakMaps keyed by the input arrays; nothing in the
    input is changed.
- **`VectorEditor` on a plane, on click, with hover** (`/editor`, and
  `useVectorEditor` of `/react/editor`):
  - `surface: 'plane'` (default `'sphere'`, fixed for the editor's life):
    positions are `[x, y]` in the host's units, never wrapped, clamped or
    checked against degrees, only NaN and ±Infinity refused; edges are straight;
    `move-feature` translates; the outer ring is clockwise with y up; picking
    uses the even-odd rule; the pointer functions take a `PlaneView` (an affine
    `[x, y] → pixel` with `invert`, `geoIdentity` is one). `VectorEditState`
    gains an optional `surface`; `applyCommand`, `checkPosition`, `fixWinding`,
    `validateGeometry`, `validateFeature`, `selfIntersection`, `snapPointer`,
    `pickFeature` and `pointerToLonLat` take an optional surface; new
    `pointerToPlane`, `segmentsMeet`, `ringsContain`, `ringArea2`, `lerp`,
    `translationBetween`. A 0.15.2 state has no `surface` and stays on the
    sphere.
  - `addOn: 'click'` (default `'press'`, as 0.15.2) with `clickTolerancePx`
    (default 4 CSS px): a draw tool adds at pointer up, only if the pointer
    never moved farther than the tolerance, so a host can pan on drag while a
    draw tool is chosen. The select tool grabs on press either way.
    `pointerCancel()` drops a pending click and takes back a drag without a
    history step.
  - `subscribeHover(listener)` tells each change of the hover snap (null on the
    select tool and on `pointerLeave()`); `subscribe` listeners still hear only
    state changes.
- **Projection names and fitting** (`.` and `/projections`):
  `projectionNames`, the id, name, family and properties of all 50 as plain
  data (1.5 kB gzip alone, no d3); `fitZoom(kind, viewport, margin = 0)`, the
  zoom at which the whole world of a registered projection fits the viewport
  `margin` px clear of every edge with the camera at 0°, 0°, not clamped (an
  unregistered id throws the unknown-projection error, a custom projection
  without `bounds` throws, a margin that leaves no room is a `RangeError`).
- **`/projections/<id>`**: one entry per catalogue id (the pattern export
  `./projections/*`, exactly the 45 ids of `extendedProjectionIds`), exporting
  `definition` (the very object `/projections` holds) and `register()`, and
  for the eight maps with a frame, that frame. The four azimuthal maps
  (`azimuthal-equal-area`, `azimuthal-equidistant`, `stereographic`,
  `gnomonic`) are now written on d3-geo's public `geoProjection` with d3-geo
  3.1.2's raw functions, scales and clip angles (every point, inverse and
  outline equal to d3's, to the bit), so a lazy entry leaves none of d3's
  azimuthal code in the importer's chunk. Under Vite a page that loads two
  azimuthal maps later grows by 133 B gzip with the entries, against 721 B with
  `registerExtendedProjections`.
- **`/bundler`** (build time only, nothing reaches a browser bundle):
  `splitModules({include?})`, a Vite, Rollup and Rolldown plugin (`enforce:
  'pre'`, `apply: 'build'`) that splits d3-geo's and d3-array's single
  published files (`DEFAULT_SPLIT_MODULES`) into a module for each group of
  declarations, so a chunk loaded on demand carries the d3 only it uses
  instead of putting it in the first screen's chunk. Each binding is declared
  once, so every function is the same object in every chunk; a module it
  cannot split exactly is left whole. Do not put `d3-` modules in a
  `manualChunks` group with it; a worker that loads d3 parts on demand needs
  it in `worker.plugins` too. It replaces the sites' own d3-geo copy plugins
  (Stellaris `surface-d3-geo`, Azeroth `lazy-d3-geo-copy`). Under Vite 8 a lazy
  `/projections` adds 313 B gzip to the first screen instead of 950 B, a lazy
  `/editor` 181 B instead of 807 B.

Fixed in 0.15.2 (tree shaking of the core projection module; no export and no
behaviour changed; sizes against 0.15.1: `docs/entry-sizes.md`):

- **Importing an angle function brings no projection.** 0.15.0 and 0.15.1
  registered the core five at the top of the module that also held
  `wrapAngle`, `wrapSigned` and `wrapLongitude`, so an application that
  imported only one of them bundled d3-geo's five projections: under Vite, with
  d3 bundled, `wrapSigned` alone took 122 B brotli in 0.14.4, 8,155 B in 0.15.1
  and takes 122 B again in 0.15.2. The angle functions (`wrapAngle`, `wrapSigned`,
  `wrapLongitude`, `nearestLongitude`, `antimeridianOffset`) now live in
  `src/core/angles.ts` and are exported from the same entries under the same
  names.
- **The core definitions are read when first needed.** The module has no
  statement at its top that runs code: `coreProjectionDefinitions` is a list of
  plain literals, and the registry looks the core five up there on first use
  and keeps only what is registered beyond them. `normalizeCamera` and
  `invertPoint` know the latitude range of the core five without their
  definitions (only Mercator has one), so `normalizeCamera`, `invertPoint`,
  `visiblePointProjector` and `registeredProjections` bundle no projection
  either; `createProjection`, `panCamera`, `zoomCamera`, `projectionDefinition`
  and `registerProjection` bring the core five, as before.
- **The registry behaves as in 0.15.1.** `registeredProjections()` lists the
  core five first and then every registered id in the order of registration,
  also when `registerProjection` or `registerExtendedProjections` is the first
  call into the module; an id that is taken by another definition, a core id
  included, throws `Projection <id> is already registered`, and registering a
  definition again is harmless; an unknown id throws the same `Unknown
  projection` error. On four orders of registration, the outputs of
  `createProjection`, `invertPoint`, `normalizeCamera`, `panCamera` and
  `zoomCamera` for all 50 projections under four cameras are byte for byte
  those of the 0.15.1 package; `tests/unit/shaking-0152.spec.ts` bundles the
  imports with Bun and Vite and runs each order in a fresh process.
- **Same kind, fixed too.** `/projections`: `measureUnitBounds`,
  `measuredBounds` and the re-exported `registeredProjections` no longer bring
  the 45 further projections (`extendedProjections` is built of calls marked
  `/*#__PURE__*/`, and `projectionCatalog` of a marked `concat`). `/editor`:
  `encodeProject` no longer carries the list of catalogue ids, which
  `isProjectionId` builds on first use. Entries that create no projection
  (`/overlays`, `/canvas`, `/three`, `/three/react`, `/editor`,
  `/react/editor`, `/adapters`) are each about 0.5 kB gzip smaller.

Added in 0.15.1 (label keep-outs and judged runs of long lines; every new
option is additive and, left out, gives exactly what 0.15.0 gave; proofs and
measurements: `docs/label-keepout-geometry-cache.md`; sizes against 0.15.0:
`docs/entry-sizes.md`):

- **`placeMapLabels(labels, width, height, {keepOut})`** (`/overlays`, also
  re-exported by `/view`): `keepOut` is a list of `MapKeepOut` rectangles,
  `[left, top, right, bottom]` in the map's CSS pixels, such as the boxes of
  the map's own controls with whatever gap the host wants round them. A
  candidate position whose 14 px tall box meets a rectangle is passed over for
  the next of the four positions (right/above, right/below, left/above,
  left/below), and a label with no position left is dropped, as one that
  collides with a label placed before it is. Touching an edge is not meeting
  it. Without `keepOut`, or with an empty list, every label is placed as
  0.15.0 placed it (`tests/unit/labels-keepout.spec.ts`, 400 random sets);
  with rectangles, as the Arda atlas's own `placeLabelsClear` places them.
  New types: `MapKeepOut`, `MapLabelOptions`.
- **`createRegionPainter(...).draw(ctx, projection, style)`** takes
  `style.labelKeepOut`, the same rectangles: a region label whose box meets one
  is left out, as one that would cover a label placed before it is, and
  `labels` in the result counts only the labels drawn. `drawRegions` takes no
  rectangles, and the canvas and three.js backends place their own feature
  labels without them.
- **Migration, Arda**: replace `placeLabelsClear(labels, width, height,
  controlKeepOuts(width, height))` with `placeMapLabels(labels, width, height,
  {keepOut: controlKeepOuts(width, height)})`, type `controlKeepOuts` with
  `MapKeepOut`, and remove `placeLabelsClear`.
- **`viewGeometry` judges runs of a line and groups of lines first**
  (`/overlays`), with no change to what it returns. Under a view of a sphere
  it keeps, besides the cap of each stretch of up to 32 points, a cap of each
  line of more than one stretch, a cap of each run of 8 stretches of a line
  of more than 8, and, per MultiLineString, groups of its lines (no wider than
  10°) in 10° cells with a cap of each group. Each frame asks the view about a
  group, a line or a run first and leaves out at once what it does not show;
  the rest is judged stretch by stretch as before. Runs and groups are judged
  only without a clip circle or under one of half the globe. Their caps are
  made from the caps of their members, are not used beyond 80° from their
  centre, and are kept in WeakMaps keyed by the line and by the array of lines;
  nothing in the input is changed. d3 draws the same path as when every
  stretch is judged by itself (`runCorpus` with `crowd`, 20 seeds of 400 views
  of 13 maps; `tests/unit/view-runs.spec.ts`). On Homo's coastline overview
  (5,748 lines, 57,767 points, 390 × 844, zoom 3.6, `precision(0)`) a frame's
  call takes 1.24 → 0.27 ms on Mercator, 0.78 → 0.22 ms on the orthographic
  globe and 1.43 → 0.37 ms on Equal Earth in Node 24; in Chromium with the CPU
  slowed 4×, 8.01 → 1.73 ms and 4.81 → 1.31 ms. The first frame of a new
  geometry takes as long as before, and the overview's kept caps grow from
  5.67 to 6.07 MB.
- **`sendCached`** (`/server`) is documented as it behaves since 0.14.4: its
  answer carries `Content-Length` for the bytes it sends, so a caller that
  compresses the answer after this call (a compression middleware wrapping
  `response`) must drop that header, or a client waits for bytes that never
  come; give a compressed body through `encoding` instead. Nothing changed in
  what it does.
- **Sizes** (gzip, against 0.15.0): `viewGeometry` +860 B, `placeMapLabels`
  +77 B, `createRegionPainter` +36 B, all of `/overlays` +990 B, `/view` +84 B
  (it re-exports `placeMapLabels`); `drawRegions` and every other entry are
  the same size.

Added in 0.15.0 (seven lines of work: projections, geodesy and guides, data
adapters, vector editing, drainage and illustrative climate, culling on more
maps, and polygons round a pole, with the fixes that keep culled geometry
drawn as d3 draws the whole; the line documents keep the proofs, the
algorithms and the measurements: `docs/projections.md`, `docs/geodesy.md`,
`docs/adapters.md`, `docs/editing.md`, `docs/simulation.md`, `docs/cull.md`,
`docs/cull-poles.md`, `docs/cull-exact.md`; sizes of every entry against
0.14.4 are in `docs/entry-sizes.md`):

- **Changed: projections are a registry.** `createProjection`,
  `normalizeCamera`, `invertPoint`, `panCamera`, `zoomCamera`, the canvas
  renderer and the terrain raster take any registered `ProjectionDefinition`.
  The core registers the five of 0.14 with the scale divisors and clipping
  they had (the values of 9dc971d are a unit-test fixture).
  - **`createProjection` and `normalizeCamera` throw** for an id that is not
    registered, with a message that says to register it. Before, an unknown
    id silently gave an equirectangular map. `invertPoint` keeps its old
    answer for an unknown id (the whole sphere, no latitude limit).
  - **`ProjectionId` is wider**: `CoreProjectionId | ExtendedProjectionId |
    \`custom:${string}\``. A `switch` over it that was exhaustive over the five
    is not any more; code that lists the five itself should take
    `projections` (the core five, as before) or `registeredProjections()`.
  - Root: `registerProjection(definition)`, `projectionDefinition(id)`,
    `registeredProjections()`, `coreProjectionDefinitions`, the types
    `ProjectionDefinition`, `ProjectionFamily`, `ProjectionProperty`,
    `UnitBounds`, `CoreProjectionId`, `ExtendedProjectionId`. Registering a
    second, different definition under a taken id throws; custom ids start
    with `custom:`.
  - `builtInBackends` still lists the core five for the canvas backend: it is
    a constant and cannot know what a page registers.
- **`/projections`** (depends on `d3-geo-projection@4.0.0`, installed with the
  package): `registerExtendedProjections(ids?)`, `extendedProjections`,
  `projectionCatalog` (all 50 definitions with English and Chinese names,
  family and whole-map properties), `measureUnitBounds(create, latitudeRange)`
  and `measuredBounds(create)` for custom definitions. 45 projections, all
  invertible; interrupted, polyhedral and non-invertible projections are not
  in the catalogue. `PlanetCanvas`'s terrain worker imports `/projections` by
  itself (one lazy chunk) when a frame asks for a catalogue projection it does
  not know; a `custom:` projection is unknown to the worker, so its terrain
  frames fail while its vector layers draw.
- **`/editor` accepts every catalogue id and any `custom:<name>`** in a project
  file (`isProjectionId`, used by `decodeProject`), registered or not.
- **`/geodesy`**: measures on a sphere of an explicit radius
  (`sphereDistance`, `centralAngle`, `initialBearing`, `finalBearing`,
  `sphereDestination`, `interpolateGreatCircle`, `greatCircleLatitudeAt`,
  `greatCircleLongitudesAt`, `rhumbDistance`, `rhumbBearing`,
  `rhumbDestination`, `sphereArea`, `sphereLength`, `sphereContains`,
  `sphereCentroid`, `sphereBounds`, `geodesicCircle`, `wrapLongitude`) and
  Karney's geodesics on an ellipsoid of an explicit equatorial radius and
  flattening (`new Ellipsoid(a, f)` with `inverse`, `direct`, `edgeArea`,
  `ringArea`, `c2`; `geodesicPolygonArea`). Nothing defaults to the Earth;
  `WGS84` is exported as plain `{a, f}`. Metres, square metres, degrees,
  bearings clockwise from north; rings in d3's orientation. Prolate
  ellipsoids throw; rhumb lines and circles are sphere only.
- **`/guides`**: `graticule`, `graticuleLabels`, `graticuleText`,
  `distortion(projection, at)` (Tissot: `h`, `k`, `a`, `b`, `areaScale`,
  `angularDistortion`, the drawn ellipse; null where the map does not show
  the point), `localFrame`, `scaleBar(projection, at, planetRadius)`,
  `tissotIndicatrices`, `nightHemisphere`, `terminator`, `solarAltitude` (any
  body, from its subsolar point; spherical body, point star, no refraction),
  `greatCircleRoute`, `rhumbRoute` (cut at the antimeridian at the exact
  crossing latitude). Distortion takes the map to be of a sphere.
- **`/data/mvt`**: `decodeMvt(bytes, z, x, y, {layers})`, `readMvt(source,
  z, x, y)` (gunzips gzip bodies with `DecompressionStream`),
  `mvtFeaturesInView(source, bounds, z, {layers, maxTiles, concurrency,
  signal})`, `tilesInBounds`, `MvtFormatError`. Winding as d3 draws it (the
  opposite of RFC 7946); buffer points keep positions past ±180°; 64-bit
  values outside the safe integers are exact decimal strings; a feature that
  spans tiles comes once per tile, clipped by it.
- **`/data/topojson`**: `topoFeature`, `topoMesh`, `TopoJsonError`, the
  results of `topojson-client`'s `feature` and `mesh`; no writing, `merge` or
  neighbours.
- **`/data/terrain-tiles`**: `decodeTerrainPixel`, `decodeTerrainRgba`,
  `encodeTerrainRgba` (Terrarium and Terrain-RGB; alpha 0 is NaN both ways;
  out-of-range heights throw unless `outOfRange: 'clamp'`),
  `mosaicTerrainTiles` (tiles of one zoom onto an equal-angle
  `ElevationGrid`; bilinear or nearest; nodes without coverage or beyond
  ±85.0511° are NaN) and `terrainTilesFor`. Pixels come in as RGBA; image
  files are not decoded.
- **`/data/points`**: `readPointTable` (RFC 4180 CSV/TSV, strict numbers,
  coordinate ranges checked, `invalid: 'skip'` lists rejected rows),
  `readGpx`, `readKml` (KML 2.2 placemarks; overlays, models, tracks and
  network links throw; KMZ must be unzipped), `parseDelimited`,
  `strictNumber`, `parseXml`, `PointFormatError`, `XmlError`.
- **`/editor` vector editing** (new modules; a page that imports only the
  terrain brush and project file bundles what it did): plain-data
  `VectorEditState` with `createEditState`, `execute`, `undo`, `redo`,
  `applyCommand`; commands `add-feature`, `delete-feature`, `move-vertex`,
  `insert-vertex`, `delete-vertex`, `move-feature` (a rotation of the sphere,
  shape and area kept), `set-properties`, `split-line`, `merge` (no boolean
  union), `batch`; `validateGeometry`, `validateFeature`, `fixWinding` (d3's
  winding); `pointerToLonLat`, `snapPointer`, `pickFeature`, `straightOnMap`,
  `segmentPath`; `VectorEditor` (fits `useSyncExternalStore`) and
  `attachVectorEditor(element, editor, () => projection)`. Inputs are never
  mutated; untouched features are shared between states. Plane frames are not
  covered; one pointer only.
- **`/react/editor`**: `useVectorEditor(options) → {editor, state}`, kept out
  of `/react`.
- **`/simulation`, illustrative** (results carry `illustrative: true`; new
  modules, so `diffuseTerrain`, `reconstructPlateDrift` and `runSimulation`
  bundle what they did): `sphereGridGeometry(grid, radiusM)`; drainage
  (`fillDepressions`, `flowDirectionsD8`, `flowDirectionsDInf`,
  `flowAccumulationD8`, `flowAccumulationDInf`, `extractRivers`, `riverLayer`,
  `drainageBasins`, `extractLakes`, `analyzeDrainage`; `radiusM` required,
  `seaLevelM`, `sinks`, `openEdges`); insolation, the one physical part
  (`dailyInsolation`, `solarLongitudeAt`, `periodInsolation`,
  `annualMeanInsolation`, with every `OrbitalParameters` field explicit);
  `illustrativeClimate(grid, options)`; `koppenType`, `koppenLayer`,
  `whittakerBiome` and their `ClassLayer`s. `runSimulation` takes
  `{kind: 'drainage'}` and `{kind: 'climate'}` jobs. A grid spanning 360° wraps
  and copies column 0 into its last column.
- **`TimeAxis` (`/react/content`) holds the page still while it zooms**: its
  wheel listener is not passive and calls `preventDefault` when the turn
  changes the window. A horizontal turn, a zoom held at `limits` and an axis
  without `onWindowChange` leave the page to scroll. `onWindowChange` is no
  longer called with an unchanged window.
- **Culling on more maps** (`/overlays` `viewGeometry`, `drawRegions`;
  `/canvas` `paintMapGeometry(…, {view})`; `docs/cull.md`):
  - `sphereView(projection).frame` (`ViewFrame`) knows thirteen maps by their
    formula, not three: the azimuthal orthographic, stereographic, azimuthal
    equal-area, azimuthal equidistant and gnomonic maps of d3-geo, taken only
    under a clip circle (the gnomonic map only under one narrower than a
    quarter turn); and the pseudocylindrical Mercator, equirectangular, Equal
    Earth and Natural Earth 1 of d3-geo and sinusoidal, Mollweide, Eckert IV
    and Robinson as d3-geo-projection 4.0.0 computes them, always. A map is
    known by what it does: ten points of the turned sphere are projected and
    compared with the formula. A projection turned on the canvas (`angle`),
    mirrored, made with other parameters or another formula, transverse
    Mercator, the conic maps, Winkel Tripel, Aitoff, Hammer and Natural
    Earth 2 are judged as before. orbcraft does not import
    d3-geo-projection for this; the formulae are written out as it has them.
  - On such a map a stretch of a line, or a polygon, whose cap the map puts
    wholly beyond one side of the clip rectangle is left out at any precision,
    `precision(0)` included: everything d3 passes to the rectangle is then the
    map of a point of the cap.
  - Under a view without sides (`precision(0)`, or a view that shows most of
    the globe) on a known map without a clip circle, a polygon of 64 ring
    points or more is given without the runs of ring points whose cap lies
    beyond one side; each run is replaced by its two ends, so d3 cuts and
    closes the outline as before and `geoPath.centroid` is the same. Not done
    under a clip circle, within 10° of a pole of the turned sphere, for a
    polygon that the cut or a pole asks about, or where what is left would
    wind the other way. `drawRegions` does the same.
  - `paintMapGeometry(…, cache, {view})` (`/canvas`) takes an optional ninth
    argument. With `{view: viewGeometry}` from `/overlays` each shape's
    geometry (after the preview detail) is given to d3 as `view(projection)`
    gives it; `/canvas` does not import `/overlays` itself. A shape of which
    nothing is drawn is neither painted nor returned as a hit; hits keep the
    index of the shape in `shapes`; the result counts `culledPaths`. A shared
    `MapGeometryPathCache` keeps that nothing was drawn of a geometry, so pass
    the option on every paint that shares a cache, or on none.
- **Polygons round a pole under a clip circle** (`/overlays` `viewGeometry`,
  `drawRegions`; `docs/cull-poles.md`): a polygon whose cap holds a pole of
  the turned sphere or reaches the cut of the map was given to d3 whole under
  any clip circle, and so was every polygon that crossed the circle; on an
  orthographic globe the poles of the turned sphere lie on its edge, so the
  regions round them always were. Now such a polygon is left out when its cap
  lies wholly outside the circle, or beyond one side of the clip rectangle of
  a known map while it lies wholly inside the circle or crosses a circle that
  is half the globe (the orthographic default among them), and `circleHeld`
  finds, following d3's `clipCircle` and `clipRejoin`, that everything d3
  draws of it is the map of a point of its cap. Nothing is told where the last
  digits could change d3's reading (points near a pole, the start's meridian,
  the circle, or coinciding crossings). `SphereView` gains `turn`, and a cap
  of polygons a seventh number, the least area one of its polygons encloses
  clockwise. On Warhammer's zoomed globe the region points given to d3 a
  frame fall from 40,629 to 6,690 and `drawRegions` from 7.6 to 2.1 ms, with
  the same 4,754 points written.
- **`drawPlaneRegions` and `warmPlaneRegionPaths`** (`/overlays`): the
  arguments of `drawRegions` and `warmRegionPaths`, without `caps.ts` or the
  sphere view (9.0 kB minified, 4.0 gzip, where `drawRegions` is 28.8 and
  11.9). On plane frames they draw, label, hit and cache as `drawRegions`
  does, call for call over 30,000 seeded views; under a sphere projection
  they draw geometry unwound and keep their cache entries apart (`'|plain'`).
- **Culled geometry is drawn as d3 draws the whole** (`docs/cull-exact.md`):
  - On a map without a clip circle (Mercator among them) a part of a line no
    longer starts at a point d3 may take for one on the cut of the map: within
    2·10⁻⁶ rad of the turned antimeridian or of a pole of the turned sphere.
    A line from a point to a south pole on the antimeridian and on to the
    north pole was drawn down the map in 0.14.4; the stretch before such a
    point is kept now.
  - Under a clip circle that is not half the globe, an edge whose two ends lie
    within 2·10⁻⁶ rad of the great circle through the centre of the circle and
    the poles of the turned sphere is one for which d3 may draw a chord of the
    circle. `viewGeometry` keeps a stretch of a line with such an edge, gives a
    polygon with one whole where it would have left it out or thinned it, and
    `drawRegions` and `createRegionPainter` do the same; the painter keeps a
    border arc with one. This is data on the meridian a globe is centred on
    (a border along 0° on a globe centred at 0°) under a stereographic,
    equal-area or equidistant map with its default circle.
  - Under a circle of half the globe, every point of a ring must lie more than
    2·10⁻⁶ rad from the circle before `circleHeld` leaves the polygon out; a
    point at 90° to the last digit under `clipAngle(90.000001)` is shown by d3.
  - Checked against every command d3 writes: 1.28 million views of the cull
    corpus and 4 million of the pole corpus, a fifth of the geometries on exact
    meridians and poles, and 600,000 plane views, without a difference.
- **Sizes**: the core registry adds about 0.7 kB gzip to `.` and to the
  entries that create projections (`/view`, `/canvas`, `/terrain`, `/three`,
  `/react`, `/adapters`); `drawRegions` and `viewGeometry` grow by about
  2.4 and 2.5 kB gzip: about 1.1 and 1.0 of it from the culling on more maps,
  1.0 from polygons round a pole and 0.25 and 0.5 from the parity fixes.
  All of `/overlays` grows by 3.3 kB gzip. The whole table is in
  `docs/entry-sizes.md`.
- **Tooling**: `bun tools/bun-cache.ts [--fix]` finds and removes patched
  dependencies whose unpatched copy in Bun's global cache already holds the
  patch, which makes every `bun install` of a checkout fail on that patch.

Added in 0.14.4 (what the sites reported after taking 0.14.3; see
`docs/shared-content-design.md` §21):

- **What lies beyond one side of a clip rectangle is told from the formula of
  the map** (`/overlays`: `viewGeometry`, `drawRegions`) on the orthographic
  map of a globe and on Mercator and equirectangular maps: at any precision, at
  `precision(0)` too, and for a globe whose edge crosses the canvas. A host
  that draws coastlines at `precision(0)` makes `viewGeometry(projection)` of
  the projection as it draws with it. Described under `viewGeometry` below,
  "Maps known by their formula".
- **`planeGeometry(projection, {view, room, cut})`** (`/overlays`):
  `viewGeometry` for plane frames alone, in a module that does not load what a
  view of a sphere takes (5.5 kB minified, 2.4 gzip, where `viewGeometry` is
  19.0 and 7.8).
- **`localeNumber` writes negative numbers without a formatter** too, for
  `en-US` and `zh-CN`: the grouped digits after a hyphen-minus, which is the
  text of `Intl.NumberFormat`. The negative zero stays the formatter's.
- **`sendCached` sets `Content-Length`** (`/server`) to the bytes it sends,
  which Node leaves out of an answer to HEAD.
- **Changed: `sendCached` gives a gzip body that it passes through an entity
  tag of its own**, `"abc-gzip"` for `etag: 'abc'`, as it does for Brotli. A
  client that holds the plain tag of such an answer gets a 200 once after the
  upgrade and a 304 from then on.
- **`PersistentByteStore.delete` and `clear` wait for the writes they touch**
  (`/data`), hold back writes that come meanwhile, and give back the byte
  budget of queued entries they remove.
- **Two lines that 0.14.3 left out wrongly** on a Mercator or equirectangular
  map with a clip circle set by hand are given to d3 whole again; see "What it
  does not do" under `viewGeometry`.

Added in 0.14.3 (three corrections to what a view of a sphere leaves out, found
while the same rules were being prepared for lines; those rules for lines and
any other geometry a host draws, as `viewGeometry`; and five smaller things the
sites reported; see `docs/shared-content-design.md` §17 to §20):

- **A clip rectangle is asked only of a projection that draws arcs where they
  lie** (`/overlays`). d3 cuts at a clip rectangle after it has drawn: what it
  cuts are straight lines on the map between the points it projected. A
  projection that resamples puts points on every arc until those lines lie within
  its `precision()` of the arc. One set to `precision(0)` does not, and the line
  between two projected points then runs wherever the map puts it: on a Mercator
  map the arc from 30° east, 20° south to 170° west, 60° south goes by way of the
  far south, and the straight line between the two crosses a view at 40° south
  that the arc keeps clear of. 0.14.1 and 0.14.2 judged what a clip rectangle
  shows by caps on the sphere, which hold the arcs and not those lines, so under
  such a projection `drawRegions`, `warmRegionPaths` and `createRegionPainter`
  could leave out a region that d3 draws: a ring round the south pole with one
  long edge, seen from the far side of the pole, fills the whole canvas (378,201
  of 400,000 pixels in the test) and was not drawn at all.
  - **How often.** With shapes made for it (3 to 7 points on circles of up to 70°,
    placed so that the view lies near their rim, as polygons and as lines, eleven
    projections): at `precision(0)` d3 draws something of 99 of the 51,621 that
    were left out (lines under five projections; polygons at the cut of the map
    under Mercator, 20, and conic conformal, 2); at d3's own precision of 0.707
    none of 51,621; at 0.001, 2, 5, 20 and 100 none of 35,639 each; at 1,000, 12 of
    35,639. It takes edges long enough to stray. No site hands the library a
    projection without resampling (one sets `precision(0)` for coastlines that
    it draws itself).
  - **Now** the rectangle is asked only when `projection.precision()` exists and
    returns more than 0 and no more than 4 pixels or a thirty-second of the
    shorter side of the rectangle, whichever is less, and what is told is told
    of the rectangle made wider by twice that precision on every side (the
    third correction, below). Otherwise nothing is told of the rectangle. A
    clip circle is still used, at any precision: d3 cuts along it on the sphere,
    arc by arc, so what lies behind a globe is left out as before. Under a map
    projection without resampling every region is projected for every view
    again, as before 0.14.1, and the picture is d3's.
  - d3's default (0.707) and `createProjection` (0.5) are far inside the bound,
    so nothing changes for them. The check against d3 at the bound itself, on
    canvases down to 40 pixels, is among those listed below.
- **A point that d3 may take for the one before it stays, with its neighbours**
  (`/overlays`). The clip circle of d3, which every azimuthal projection has,
  leaves out a point that lies within a millionth of a radian of the point
  before it in both turned coordinates, and measures the next point against the
  one it left out. Of a chain of such points only the first is drawn, however far
  the chain goes: in the case found, 1,488 points over 36 pixels became one
  straight line. What d3 draws of a ring that dense therefore depends on which of
  its points are neighbours, and thinning gives the two ends of a run new ones.
  One of 14,700 thinned shapes differed for it in a path (one number, 0.94
  pixels along the edge of the canvas) once canvases down to 40 pixels were among
  the views; with rings made 25 times as dense, 12 of 3,843 did, all under clip
  circles. The 90,000 views checked for 0.14.2 had not met one.
  - **Now** an edge shorter than 1.5 millionths of a radian is given to d3 with
    both its ends and with the point after it, and where the last point of a run
    would get the first for a neighbour and lies that close to it, the point
    before the last stays too. d3 then draws both ends of every run as it would
    have drawn them among all the points. Rings without such edges are thinned as
    before: on the political map of an atlas (146,000 ring points) d3 is given the
    same 20,234, 1,552 and 192 points at three zooms, and finding them takes 0.75,
    0.27 and 0.21 ms a frame where it took 0.68, 0.24 and 0.19.
  - **For a host:** under a globe, d3 itself draws a chain of points closer than a
    millionth of a radian (6.4 m on a body the size of the Earth) as a straight
    line from the first of them, whatever the library does. Give it a level of
    detail that suits the scale (`createRegionPainter` picks one by pixel
    tolerance; `drawRegions` draws the geometry it is given).
- **How far a view reaches is read off its rectangle more carefully**
  (`/overlays`). What a clip rectangle shows is told by a cap round the middle
  of 64 points on its border. 0.14.1 and 0.14.2 made that cap as wide as the
  farthest of the points and twice the largest gap between two neighbours, which
  holds a border that turns little from one point to the next.
  - **Where that failed.** With the whole globe a few pixels wide and the middle
    of the map next to the edge of the rectangle, the border runs most of the
    way round the globe between two of the points. Of 34,000 views made that way
    (twelve projections, 4 to 2,048 pixels round the equator), 2,665 were told
    of, and in 94 of those the border reached beyond the cap, by up to 114°. So
    it did in 16 of 28,789 views taken at the smallest scale at which their
    rectangle was still told of, and in none of 25,693 views taken at random. A
    region out there could be left out though the canvas shows it. No site draws
    such a view and none reported one: it was found by measuring the rule
    against the border itself, 1,536 points of it a view.
  - **Now** the border is taken for an arc from each point to the next, whose
    farthest reach is exact (it lies beyond both its ends only where the view
    reaches more than a quarter turn from its middle), and a slack for what the
    border strays from those arcs. The slack is read off the points: at each,
    the angle by which the border turns there times the longer of the two steps
    to its neighbours; the largest of these, and a sixteenth of the largest gap
    at the least. A border that turns evenly strays by an eighth of that, one
    that turns all at once by no more than that. Where it comes to more than a
    quarter of the largest gap, 64 points are too few to say where the border
    runs, and nothing is told of the rectangle. The points are taken on the
    rectangle made wider by twice the precision of the projection, because d3
    draws into the rectangle what passes that close to it: it keeps the middle
    of each straight line within the precision of the arc, and the rest within
    1.56 times that while the arc bends one way.
  - **What it gives.** A tighter view: the cap is 1.017 times as wide as the
    farthest point of the border on the views taken at random, where it was
    1.238 times, and more views have sides (11,616 of 12,079 told, where 11,190
    of 12,090 had). In the browser suite d3 is given 54%, 30% and 36% of the
    ring points of the regions in view at 12, 40 and 160 times the whole map,
    where it was given 67%, 32% and 36%; on the political map of an atlas
    (146,000 ring points) it is given 13,837, 1,069 and 160 points at three
    zooms, of which it draws 13,400, 954 and 71, where it was given 20,234,
    1,552 and 192.
  - **What it costs.** A view that shows most of the globe on a map is no
    longer told of by its rectangle where its border turns too much: an
    equirectangular map 800 by 420 pixels at 170 pixels a radian (270° of
    longitude) is the nearest case found, a hair over the limit. Such a view
    left out next to nothing before; every region is now given to d3 for it.
    Reading a view takes 13 µs for a Mercator map and 19 µs for a globe.
- **Checked against d3**, in what d3 writes to a canvas, with the rules as they
  are now. The border: 66,000 views of twelve projections (a third at random, a
  third at the smallest scale that is told of, a third with globes of a few
  pixels), 27,231 told of: none whose border, or what d3 may draw beside it,
  reaches beyond the cap or one of the sides. Polygons: 108,000 random views
  (canvases down to 40 pixels, precisions up to the bound, rings up to 25 times
  as dense, the middle of the map on and off the canvas), 499,536 shapes, 130,435
  thinned, 19,245 left out by thinning and 76,292 by their caps: every command of
  every path is the same, and every label point. At the cut of the map: 20,000
  views, 18,394 polygons left out and 48,825 judged to close inside their caps,
  of none of which d3 draws anything. Lines are listed under `viewGeometry`.
  Each rule was weakened in turn, 78 in all with those of 0.14.2, and a
  unit test fails for each. For the three corrections: the rectangle asked
  whatever the resampling, at `precision(0)`, at any precision, without the
  bound of 4 pixels, without regard to its size, by its longer side, of a
  projection that does not tell its precision; a close point let go, close
  taken as a third of a millionth of a radian, the point before a close one let
  go, the point after it, the point after one that d3 may have left out, a run
  going on through a close point, a run starting at one, the end of a run next
  to its start; the rectangle not widened, or by once or three times the
  precision; the slack without its floor, with half or twice the floor, without
  the turns; a border let turn twice or half as much, or as it likes; the turn
  taken with the shorter step, the one before or the one after, between chords,
  to one hand only, from the way back, or at a corner of the rectangle; an arc
  taken for its ends, for more than its ends at any distance, at twice or half
  its length; the gap taken straight through the globe; the last of the points
  left out; the point opposite the middle of the view not looked for. In a
  browser, `drawRegions`, paths made by `warmRegionPaths` and the painter draw
  the ring round the pole as d3 does at both precisions, pixel for pixel, and
  180 views of nine projections as before.
- **What the thinning keeps in memory** (not said in 0.14.2): the ring points of
  a region as unit vectors, 24 bytes a point, from the first view that shows a
  region of 64 ring points or more in part, or that has any region beyond it at
  the cut of the map, until the geometry object of that region is dropped. For a
  layer of 146,000 ring points that is 3.5 MB once every region has been judged
  that way.
- **`viewGeometry(projection, {view, room, cut})`** (`/overlays`) gives a host
  the same for what it draws itself with `geoPath`: coastlines, rivers, borders,
  graticules, routes. It returns a function for the projection as it stands,
  which returns of a geometry, a feature or a list of features what d3 needs for
  the picture it would draw of all of it: the argument itself when nothing can
  be left out, `null` when nothing of it is drawn, and otherwise a copy that
  shares the positions of the argument and holds fewer of them. Nothing in the
  argument is changed. Make the function again when the projection has changed.

  ```ts
  import {viewGeometry} from '@dajiaohuang/orbcraft/overlays'

  const needed = viewGeometry(projection)       // once a frame, or once a view
  for (const line of coastlines) {
    const left = needed(line)                   // the line, parts of it, or null
    if (left) path(left)                        // path = geoPath(projection, context)
  }
  ```

  - **On a sphere, lines.** A line is kept as stretches of up to 32 points
    within 15° of the first, each with a cap and the length of its longest edge.
    d3 is given the parts that are left when every stretch is taken out of which
    it draws nothing: those behind a clip circle, those beyond what the clip
    rectangle shows, and those beyond one side of that in edges short enough to
    be drawn where they lie (the rules of 0.14.2 for the ring points of a
    region). A part runs from the first point of a stretch to the last point of
    a later one, so every edge that crosses the rectangle keeps both its ends.
    d3 ends a subpath where a line leaves its clip rectangle anyway: the path is
    the same, command for command, and a dashed stroke keeps its dashes. A line
    that comes back in several parts is a `MultiLineString`.
  - **Clip circles.** Under half a globe (`clipAngle(90)`) a stretch that the
    edge of the globe cuts through goes like any other when the view does not
    show it and both its ends lie more than two millionths of a radian clear of
    the edge. Under any other circle such a stretch is always given to d3,
    which may draw along the circle what the line itself does not hold. No
    stretch ends at a point that d3 would take for the one before it.
  - **On a sphere, the rest.** A polygon is left out when nothing of it is
    drawn, and of 64 ring points or more it comes without the runs of ring
    points beyond one side of the view, as `drawRegions` gives it. Each polygon
    of a `MultiPolygon` is judged by itself; rings are read as d3 reads them,
    clockwise for an outline, and one that d3 takes for the rest of the globe is
    given as it is. Points are returned as they are. A feature keeps its id and
    properties, a list its other members.
  - **Under a plane frame** (`planeFrameProjection`, any `geoIdentity`), whole
    lines and whole polygons are left out, each line of a `MultiLineString` and
    each polygon of a `MultiPolygon` by itself: those that the clip rectangle of
    the projection cuts away, and, when `view: [x0, y0, x1, y1]` is given in the
    coordinates the projection puts out, those that lie more than `room` (64 by
    default, for the width of a stroke or a shadow) clear of it. A line of more
    than 64 edges also comes without its runs of 32 edges that the clip
    rectangle cuts away, with the same path for d3 to draw. Without a clip
    rectangle d3 draws all of a line, and a part of it would start its dashes
    elsewhere; there a long line is cut at `view` only with `cut: true`, which
    is for lines drawn without dashes. A browser may then shade the edge of a
    stroke a little otherwise, for the path is another one: in Chromium up to 7
    levels of 255, in 154 of the 5,851 pixels a test draws on. A page that
    draws only plane frames takes `planeGeometry(projection, {view, room,
    cut})` instead, which does this and nothing for a sphere, and does not load
    what a view of a sphere takes: bundled by itself and minified it is 5.5 kB
    (2.4 gzip) where `viewGeometry` is 19.0 (7.8), d3-geo left out of both.
  - **Maps known by their formula (0.14.4).** On the orthographic map of a
    globe and on Mercator and equirectangular maps, however the sphere is
    turned, a stretch of a line or a polygon also goes when the map itself puts
    all of it beyond one side of the clip rectangle. Every point d3 passes to
    the rectangle is then the map of a point beyond that side, and d3 has only
    straight lines between such points to draw, so this holds at any precision,
    at `precision(0)` too, and where a corner of the canvas lies off the map.
    The map is known by what it does (ten points are compared with the
    formula), so one that is turned on the canvas or mirrored is not taken for
    it. Of a line of 120,001 points round the world on a canvas of 390 by 700:
    a globe of 326 pixels a radian, whose edge crosses the canvas, is given
    24,801 points where it was given 60,048 (d3 takes 1.9 ms instead of 5.5,
    and 8.1 for the whole line); a globe of 494 pixels a radian at
    `precision(0)` 16,462 instead of 60,048; a Mercator map at zoom 4 at
    `precision(0)` 11,534 instead of all of them (0.4 ms instead of 5.8). In
    Chromium a globe whose edge crosses the canvas is given 15,134 of 382,616
    line points instead of 195,837 and takes 5.0 ms a frame, where all of them
    take 86.9, with the same pixels.
  - **What it does not do.** Under any other projection, a clip rectangle that
    cannot be judged leaves only what its clip circle hides to be told, and
    without a circle everything is returned: no clip rectangle, `precision(0)`
    or a precision above the bound of the first correction, a view that shows
    most of the globe, and a canvas with a corner off the map. Under a clip
    circle that is not half the globe, a line that touches a pole of the turned
    sphere is always given whole, and so is, under a circle wider than a
    quarter turn, a line that touches the half circle along which a map is cut:
    d3 draws things of its own there (0.14.3 left such lines out on a Mercator
    or equirectangular map that was given a clip circle by hand).
  - **Measured** (Bun, a canvas of 390 by 700, d3 writing to a context that
    counts; median of 41 runs, with the judging): one line of 120,001 points
    round the world on a Mercator map at 163, 326 and 652 pixels a radian, 8.2 →
    6.0, 8.7 → 1.5 and 11.0 → 0.6 ms (87,287, 23,173 and 6,483 points given); on
    a globe at 81 and 652, 8.5 → 5.5 and 12.0 → 0.9 ms. A coast of 300 lines of
    500 points: Mercator at zooms 3, 5 and 7, 10.3 → 1.8, 17.4 → 0.4 and 20.5 →
    0.1 ms (31,095, 3,934 and 499 of 150,000 points given); a graticule of 2,573
    points at zooms 5 and 9, 0.45 → 0.05 and 1.26 → 0.04 ms. A map that shows
    everything gets everything, at the cost of the judging (0.03 ms). The first
    call makes the stretches: 3.0 ms for 150,000 points, and they take 4.7 bytes
    a point until the array of positions is dropped. In Chromium, 382,616 points
    of lines on a canvas of 800 by 500: a close view of a map 77.8 → 0.7 ms a
    frame (2,620 points given), of a globe 92.8 → 1.5 (4,320), a stereographic
    map 122.3 → 8.9 (26,568), each with the same pixels.
  - **Checked against d3**: 128,000 random views of twelve projections (clip
    circles of half the globe and others, none, dense lines, lines along the
    edge of the globe, canvases down to 40 pixels, the middle of the map on and
    off the canvas), 665,340 lines, 414,425 given in part and 68,975 not at
    all, 1,245 million points made 281 million: the same path from d3, command
    for command, for every one. (For 174 of them d3 itself fails on the whole
    line, and on what is left of it alike.) Plane frames: 4,000 views, 24,000
    shapes, the same paths. Of 102 rules weakened in turn a unit test fails for
    100; the other two change no result (a line of one point, and making the
    runs of a line that is not cut).
- **`mountViewport` reads the size of its host when it has changed** (`/view`).
  It read `getBoundingClientRect()` for every frame, which makes the browser lay
  the page out there and then: a frame that follows a change to the page paid for
  that layout inside the drawing (an atlas reported the read). The size is now
  read when it is first needed and after a `ResizeObserver` has told of a
  change; the frames between use it as read (20 frames without a read in the
  browser test, one read after a resize). New `frame()` returns the frame from
  the size as last read;
  `measure()` and `flush()` read it anew, for a host whose box changed in a way
  the observer does not tell of (a CSS transform) or within the same task.
  `mountMapView` pans and zooms with `frame()`.
- **`localeNumber(value, locale)`** is exported from `/content`: the digits of
  a number in groups of three, as `Intl.NumberFormat` of `en-US` or `zh-CN`
  writes them, without making a formatter for a whole number that is not
  negative (0.14.2) or, new, for a positive number with one to three digits
  after the point, as the edge of a window of years has (4,031.5; an atlas
  measured 25 to 54 ms at a quarter of the processor's speed for the first
  formatter its home page made for such a label). The same text as the
  formatter for 320,000 numbers of each of the two locales; everything else
  goes to the formatter as before.
- **`sendCached` passes Brotli through** (`/server`). `{etag, body, encoding:
  'br'}` sends the Brotli copy a build made as it is to a client that accepts
  `br`, under the entity tag with `-br` appended and `Vary: Accept-Encoding`,
  and decoded under the plain tag to the rest; `encoding: 'gzip'` says what
  `gzip: true` says. A CDN compresses an answer itself, and much less than a
  build does at quality 11 (a site measured 56.0 kB instead of 34.6 for its
  largest document). `acceptsEncoding(request, 'br' | 'gzip')` tells before the
  bytes are fetched: a coding counts when Accept-Encoding names it with a
  weight above zero, which now holds for gzip too (`gzip;q=0` used to be taken
  for acceptance).
- **Telling the legs of a journey apart no longer brings their routes along**
  (`/content`). `isEndpointLeg`, `isCrossFrameLeg`, `legProgress` and
  `anchorFrame` shared a module with the code that draws routes, and a bundler
  puts a module in one chunk: a first screen that used one of them got the
  routes and what they take of d3-geo. They are in a module of their own now,
  without d3; `anchorPosition` and `portalEndpoints` in another, with d3's
  centroid of an area only. The names are imported from `/content` as before.
  For a page that tells legs apart at once and draws routes later, the first
  chunk falls from 10.5 kB (4.4 gzip) to 2.2 (1.1); with `portalEndpoints` on
  the first screen, from 10.7 (4.4) to 7.8 (3.3). The second figure holds for
  a page that takes nothing else of d3-geo: d3-geo is one module file, so
  where a later chunk draws a map with it, a bundler that finds it wanted on
  the first screen too puts all of it there (an atlas measured 10.2 kB more
  in its entry and kept `portalEndpoints` out of it).
- **No narrow entries for names of the root entry**: with one file for each
  module, one name imported from the root brings only what it needs (`wrapAngle`
  0.09 kB, `wrapSigned` 0.09, `definePlanet` 0.25, `LatestRequest` 0.31,
  `mapDisplayDetail` 5.5, `createProjection` 19.7 with d3's projections;
  minified by Vite 8).
- **`createViewRaster`, two things not said before**: `draw` puts its bitmap
  on the canvas over what is there, so clear the canvas first when the picture
  does not cover all of it; and `paint` draws on a larger canvas with the
  transform of the context moved by the margin, so it may add to that transform
  but not replace it (`setTransform`, `resetTransform`).

Added in 0.14.2 (regions off the canvas not projected under plane frames; of a
region partly in view on a sphere, only the points the view needs; a map kept as
a bitmap shown only where it holds a picture; one file for each source module in
the package; smaller outlines, whole years without a number formatter and a
faster scan search; see `docs/shared-content-design.md` §12 to §16):

- **Regions off the canvas are not projected under a plane frame** (`/overlays`).
  0.14.1 left out what a projection of a sphere cannot show. A plane frame
  (`planeFrameProjection`, any `geoIdentity`) clips nothing by itself, so
  `drawRegions` still built the path of every region for each new view. It now
  reads the canvas off the context it draws on (its size through the current
  transform, so a device-pixel scale and the offset of a bitmap with a margin
  count) and does not project a region whose shape cannot leave a mark there: its
  box, placed by the projection, lies clear of the canvas grown by half the widest
  stroke (the selected region's, times `miterLimit` when the context joins with
  mitres) and two device pixels. A region wholly outside the projection's
  `clipExtent` gets the empty path d3 would produce, as under a sphere; a region
  that the clip rectangle cuts is always projected. Nothing is remembered about
  the canvas: each draw judges again, so one layer object can be drawn on canvases
  of several sizes, and a region left out by one draw gets its path from the next
  that shows it. Until then it is returned with an empty path, so `pickRegion`
  finds what is on the canvas.
- **Labels of regions left out.** A label stands where d3 puts the centroid of the
  projected rings, and that need not be on the region: parts that run opposite
  ways, a ring that crosses itself or a hole outside its outline put it beside the
  region, and rings whose areas cancel put it wherever rounding does. The label of
  a region that is left out is therefore judged on its own. Its point is the
  centroid of the plane carried over by the projection, with a bound on what
  rounding does to d3's sums far from the origin; the text is measured with the
  context's font as it is at that draw. When the point cannot be told that way
  (areas that all but cancel, a speck far from the origin, a clip rectangle that
  cuts the region), d3 works it out as before and the label is drawn if it shows.
- **When nothing is left out.** The context has a shadow or a filter, composites
  with an operation that paints outside a shape (`copy`, `source-in`,
  `source-out`, `destination-in`, `destination-atop`), has no `getTransform`, or
  the projection clips in a way of its own (`postclip`) or is not callable. And on
  request: `unculled: true` in the style builds every path, for returned paths
  that are used on another canvas or picked from off the canvas.
- `warmRegionPaths(projection, layer, {view: [x0, y0, x1, y1]})` prepares only
  what a view needs, in the units of the projection's output (for a canvas drawn
  on at its own size, `[0, 0, width, height]`), with 64 units of room; the draw
  builds what it shows beyond that. Without `view` it prepares every region.
- The picture is the same pixel for pixel. Checked against a draw under a
  projection that nothing can be read off, on 19,800 random views besides the 360
  of the test suite: 1 to 60 times the whole map and up to 18,000 times, mirrored
  and turned frames, contexts scaled by 0.5 to 3, moved and turned, pens of 0.3 to
  9 with mitre limits of 1 to 10 and round and bevel joins, selected and hovered
  regions, labels in two fonts, clip rectangles smaller than, equal to and three
  times the canvas, over a partition with regions that try each rule (spikes
  whose mitre reaches the canvas from outside, long names, label points off the
  region, rings without area, positions that are no number). The same draws
  return the same regions and pick the same region at 112,000 points. Each rule
  was then weakened in turn (no room for the pen, for mitres, for a label's
  width; the label point taken to lie in the box; the clip rectangle off by six
  pixels; regions cut by it left out; an omission kept for the next canvas; the
  context's transform ignored) and the test fails for each. The two device pixels
  for antialiasing are a margin of safety that no test shows to be needed. The
  rules about d3 are tested against d3 directly (`tests/unit/plane-cull.spec.ts`):
  a box clear of the clip rectangle produces nothing, a box inside it is passed on
  as it is, and the label point lies within the stated bound on 44,000 shapes and
  views up to 1e9 pixels from the origin, where the largest error is 0.07% of the
  bound.
- Cost of a frame under a new view, 576 regions with 76,524 ring vertices: 14.4 ms
  with all of it in view (14.7 ms when every path is built); 3.2, 1.0 and 0.6 ms
  at 4, 12 and 40 times that zoom, where building every path takes 6.1, 3.7 and
  3.4 ms; with a label on every region 3.8, 1.5 and 0.9 ms, where it takes 9.7,
  8.2 and 7.6 ms. A site that filters regions by its own view box before drawing
  can pass the whole layer instead: the paths are then kept per layer object, and
  `warmRegionPaths` has something to prepare.
- **The painter leaves room for the pen under a plane frame.** `createRegionPainter`
  already skipped what lies off the canvas there, judging borders and outlines by
  their boxes alone: a border, or a region outlined with `outline`, up to half the
  pen's width outside the canvas was skipped although that half of its stroke
  shows (on a pen of 6, a band of three pixels along the edge of the canvas). They
  are now kept when the pen brings them into view (half its width and two device
  pixels). Which regions count as in view, and so which are filled, labelled and
  counted in `regions`, is as before.
- **Of a region partly in view on a sphere, d3 is given the points the view
  needs** (`/overlays`). 0.14.1 left out a region that lies wholly outside the
  view and handed every other one to d3 with all its points: a landmass of 20,000
  points cost the same whether the canvas showed all of it or one bay, since d3
  turns, cuts and resamples every point before the clip rectangle drops it.
  `drawRegions`, `warmRegionPaths` and `createRegionPainter` now give d3, of a
  region of 64 ring points or more, the points in and near the view. A view gets
  eight sides: for each of eight directions round its centre, 45° apart, the part
  of the globe that lies farther that way than any point of the view (measured on
  the 64 border points that already bound the view, with the same slack). Of ring
  points that lie beyond one side in a row, only the first and the last stay; a
  hole that lies beyond one side altogether is left out, and so is a region all
  of whose rings do. The arc between two points beyond a side stays beyond it,
  and so does everything between that arc and the points it stands for, so the
  edges that enter the view are the ones the region had: d3 cuts them where it
  did, and the path comes out the same command for command, as does the label
  point (the centroid d3 makes of what it is given). Nothing changes for a host.
  - **Only short edges are kept from d3.** d3 draws an arc as a few straight
    lines, and where the middle of an arc falls on the line between its ends it
    draws that line, up to 30° long, wherever the rest of the arc runs. An edge
    across the equator of a map bends one way and then the other, so this is the
    rule there and not the exception: of 734 such edges of 4° to 30°, each of four
    map projections drew every one as a single line, up to 0.05° off its arc. On a
    canvas that shows 0.008° of a Mercator map, an edge of 28° is drawn through
    the view although its arc passes 1,600 pixels outside it. A point
    therefore goes only when it is near the first point of its arc: no farther
    than half the radius of the view, or than a quarter of the way from the centre
    of the view to the nearer of the two, and never farther than 10°. A longer
    edge is given to d3 with both its ends, whichever side it lies beyond, and a
    ring that has one is not left out. The cap tests are not touched by this: a
    cap is at most 80° wide, and the lines d3 drew for those 734 edges stay inside
    every cap of 80° through their two ends.
  - **At the cut of the map.** 0.14.1 handed a region to d3 whenever its cap
    touched the antimeridian of the turned sphere or held one of its poles,
    however far from the view that was: on a map of a whole world seen from close
    by, the regions on its far side were projected in full for every frame.
    Whether d3 draws anything of such a region outside its cap follows from its
    rings alone: how often they cross the cut each way, and whether the pole that
    d3 then closes them round lies in the cap. A region whose cap lies beyond the
    view is now asked that, and left out when d3 keeps to the cap. A region with a
    ring that passes within 0.006° of a pole of the turned sphere, crosses the cut
    more than once on balance or goes round the other pole is left to d3 as
    before, and so is every region under a clip circle.
  - **A projection that turns the sphere otherwise than its `rotate()` says is not
    judged at all.** `geoTransverseMercator` applies a quarter turn of its own, so
    the cut and the poles are not where the library would look for them; under it
    nothing is left out any more, where 0.14.1 judged by the rotation it was told.
  - **What is not thinned.** A region of fewer than 64 ring points; a view that
    reaches more than 87° from its centre, which may hold the middle of a side; a
    projection with `precision(0)`, under which d3 joins the ends of an arc by a
    straight line that runs elsewhere than the points it would stand for; a region
    whose cap comes within 10° of a pole of the turned sphere, where a map bends
    arcs most, or touches the cut while it is in view; a region that would no
    longer enclose its area clockwise on balance (d3 would read what is left as
    the rest of the globe), which is given whole.
  - **Checked against d3**, in what d3 writes to a canvas. Paths: 90,000 random
    views of eleven projections (the nine of 0.14.1, conic conformal and azimuthal
    equidistant; web-map zoom levels 0 to 11, any centre, now and then a third
    turn or another precision, canvases of 200 to 1,600 pixels) with 375,000
    shapes (outlines of 6 to 1,800 points, bands and strips with a few long edges,
    spirals, holes, up to forty parts, regions round the view), of which 88,000
    came out thinned and 11,700 were left out: every command of every path is the
    same, and every label point. Polygons at the cut: 24,000 views under fourteen projection
    settings, 57,400 polygons left out, and d3 draws nothing of any of them. Arcs:
    1.1 million arcs as long and as near the view as the rules allow, and 875,000
    edges of the kind that goes with a run; d3 draws none into the view, and the
    nearest stays 11.8% of the shorter side of the canvas away from it. Each of 38
    rules was then weakened in turn (the slack of the sides, runs that change
    sides, arcs of any length, the two long-edge rules, the edge that closes a
    ring, the balance, each rule about the cut and the poles), and the unit tests
    fail for each. In a browser the suite draws 180 views of nine projections of a
    partition whose regions have 325 points on average, with the regions that try
    every rule of 0.14.1: the pixels, the labels and 1,080 picks are those of
    projecting every point. It also counts the points d3 is given: all of them
    with the whole layer in view, and 67%, 32% and 36% of those of the regions
    that show at 12, 40 and 160 times that zoom.
  - **Measured** on the political map of one of the atlases (74 regions, 146,000
    ring points, equal-earth, 390 by 520 at a pixel ratio of 2, a new camera for
    every frame), in Chromium with fills and strokes, 0.14.1 and now: 27.4 and
    7.0 ms a frame at the zoom where the map first shows its full detail, 19.0 and
    1.1 ms two levels nearer, 16.2 and 1.3 ms four levels nearer; on a processor
    slowed four times 128.7 and 34.7, 87.2 and 4.7, 79.0 and 2.2 ms. With the
    site's own filter in front of 0.14.1 (the boxes of regions against the
    inverted view) those frames took 16.6, 7.2 and 5.3 ms; in front of this version
    the filter changes nothing, so it can go. The two builds paint the same pixels
    on 36 frames. d3 is given 20,200 points a frame instead of 83,100 at the first
    zoom (it draws 13,400), 1,550 instead of 48,100 two levels nearer (950 drawn)
    and 190 instead of 42,500 four levels nearer (70 drawn); finding them takes
    0.6, 0.2 and 0.2 ms of the frame. On the layer of the earlier measurements (576
    regions, 76,524 ring vertices) a frame at 4, 12 and 40 times the zoom takes
    16.1, 2.3 and 0.9 ms where 0.14.1 took 20, 3.9 and 1.2, and a frame with all of
    it in view takes what it took. What is left at the first zoom is the room the
    rules keep: 20,200 points given for 13,400 drawn.
- **Two smaller costs, with the same results.** `selectCubeLod` (`/terrain`, run by
  the 3D planet for each frame drawn under `lod: 'quadtree'`) scored every node
  again before every split; a node's score does not change, so it is now worked
  out once: 116 to 15 microseconds at the default budget of 96 chunks, 1.0 ms to
  48 microseconds at 384. The nodes and their order are the same on 24,042 cameras
  and budgets, cameras on axes where scores tie among them. `invertPoint`, run
  once per pixel by the raster painters, measured its round trip with
  `Math.hypot`, which takes ten times as long as the root of the squares: a scan
  takes 4 to 7% less, and keeps the same pixels on 25.8 million of them over seven
  projections (the round trip nearest to the threshold of 0.1 pixel misses it by
  0.00016).
- **A map kept as a bitmap is shown only where it holds a picture**
  (`createViewRaster`). A projection with a clip rectangle draws nothing beyond
  it, and `createProjection` puts that rectangle on the edge of the canvas, as a
  site may do for a plane frame: the margin of the bitmap of such a view is empty.
  It was shown moved and reduced all the same. A drag of a plane frame clipped at
  the canvas left the strips that came into view empty (16% of a canvas of 420 by
  300 after 40 by 24 pixels, 24% after 100 by 4), and a map that was zoomed out
  showed its reduced picture in an empty band (26% of the canvas at 85% of the
  size, 42% at 75%), until the gesture ended. Now:
  - the bitmap is shown moved or scaled only when what was painted of it, within
    the clip rectangle it was painted under, covers what the canvas has to show;
  - a moving view that has to be painted and follows the last painted one by a
    move in the plane (a drag of a plane frame, a zoom about the centre of a
    rotated projection) is painted with room around the canvas, for the views that
    follow: on the sides where the clip rectangle lies on the edge of the canvas or
    beyond, it is moved out past the edge of the bitmap. `projection.clipExtent` is
    set for the time `paint` runs and put back, also when `paint` throws, so
    `paint` has to draw with the projection that `draw` was given. Views that are
    turned from one frame to the next (a drag under a rotation) are painted
    without room, as before: no bitmap can follow them;
  - a view at rest is always the picture `paint` draws under the projection as it
    was given, the line included that a pen draws along the edge of the canvas
    where the clip rectangle cuts a region; a bitmap painted with room is not
    copied for it. While a gesture lasts, that line is out of sight;
  - a clip rectangle inside the canvas (a map in a frame of its own) is never moved
    out, and a bitmap shown moved or enlarged is cut to it, so that nothing shows
    beyond the frame.
  Nothing changes for projections without a clip rectangle
  (`planeFrameProjection` as it comes), nor for a site that widens the clip
  rectangle itself. A drag of 30 frames of 8 by 3 pixels on a plane frame clipped
  at the canvas paints 3 of them and moves the bitmap for the others, with no
  empty pixel in any; zooming out to half the size in twenty views paints two. The first moving view
  after a view at rest is now painted (it was a copy with empty strips).
- **`drawRegions` leaves out what it is asked to leave out**, as
  `createRegionPainter` does. A `fill` that returns `null` leaves the region
  unfilled, which is what its type said; it was given the default colour of its
  kind, which `undefined` still asks for. A `strokeWidth` of zero draws no outline,
  for the selected and the hovered region neither: a canvas ignores a line width
  of zero, so the outlines were drawn with whatever width the context came with.
- **One file for each source module in the package.** The entries keep their
  names and what they export; nothing changes in an application's imports. `dist`
  now holds a file for each module behind the entries (141 scripts where there
  were 77) instead of one file for an entry and a few shared ones. A bundler puts
  a file in one place, so with one file for an entry whatever an application
  loaded later from an entry came with the first name it imported from it. Three
  sites met it: search meant to load later landed in the first screen, and
  importing `createScanSearch` in the first screen brought the rest of `/content`
  along (21 KiB after gzip). Measured on small applications, minified, as script
  of the first screen with its size after gzip in brackets:

  | first screen, then loaded later | Vite 8 (Rolldown) | Vite 7 (Rollup) |
  | --- | --- | --- |
  | a world and its frames, then search, audit, topology, refinement | 45.4 (17.7) to 13.3 (5.4) kB | 45.2 (18.3) to 12.8 (5.3) kB |
  | `createScanSearch`, then pack and region tools | 73.4 (27.0) to 4.9 (2.4) kB | 72.8 (28.1) to 4.5 (2.3) kB |
  | text, time and relations, then search and the ledger | 7.1 (3.1) to 5.9 (2.6) kB | 17.5 (8.0) to 5.4 (2.5) kB |

  What left the first screen is in the part loaded later; the two together are
  the same size or a little smaller. An application gets this by being built
  again with the new package, provided its bundler honours `"sideEffects": false`,
  which the package declares. The files beside the entries are not interface:
  import what `exports` in `package.json` names, as before. A process that imports
  a whole entry without a bundler reads more files: `/content` takes 27 ms where
  it took 17 in a fresh Node process, and 10.6 where it took 9.2 under Bun. The
  tarball grew by 20 kB with this; that of 0.14.2 as a whole is 773 kB where that
  of 0.14.1 was 734.
- **An outline without the places of entities and without relations**
  (`/content`). `outlineContentPack(pack, {places: false, relations: false})`
  leaves out two more things a list, a search box and a time axis do not read;
  `summaries` and `regions` are as before, and each is kept unless it is `false`.
  On a real atlas pack (893 entities with their histories, 2,554 relations;
  5.2 MB, 570 kB after gzip) the outline with `regions: false` is 1,453 kB
  (207 kB after gzip, 127 kB after Brotli); without relations 903 kB (168, 101);
  without places as well 534 kB (135, 87); and without summaries 406 kB (79, 52).
  An outline still validates. `fillContentOutline` puts the full entities in
  place, places and all, and adds the relations of the chunks it is given after
  the outline's own items, in the order of the chunks; with every chunk the pack
  is whole again. Without relations an outline cannot say what an item is related
  to, and without places it cannot put an entity on a map: leave out what the
  first view does not show.
- **Whole years without a number formatter** (`/content`). `formatAgeValue`,
  `formatInCalendar` and what is built on them group the digits of a year
  ("12,000 BCE") as the `en-US` and `zh-CN` formatters do. For a whole number that
  is not negative the digits are now grouped directly; the formatter is made only
  for a year with a fraction. The text is the same (4.8 million values compared
  for both locales, under V8 and JavaScriptCore). A page that shows only whole
  years makes no `Intl.NumberFormat` any more: a site measured the first one at
  about 30 ms on a throttled phone. Formatting takes a quarter to an eighth of
  the time.
- **Scan search looks for a word once in all of the text** (`/content`).
  `createScanSearch` kept the folded values of every document apart and looked
  for each word in each value, which costs a call for every value whether it
  holds the word or not; three sites found it slower than the loops it replaced.
  The folded values now stand end to end in one string (two: values with
  characters beyond Latin-1 apart from the others, as an engine stores them in
  two bytes a character) and a word is looked for once, from one value that
  holds it to the next. Hits, scores, fields and order are the same: 308,686
  searches compared with the previous version on texts made to break it (line
  feeds in values and in folded words, weights of zero and below, eight folds),
  and the suite compares every hit with a search written value by value. On a
  catalogue of 1,800 entries (9,600 values, 242,000 characters), in microseconds
  a query under V8, before and now: a word nothing holds 192 and 46; a word 45
  documents hold 254 and 154; a CJK word 250 and 134; names as they are typed 376
  and 262; one letter that every document holds 551 and 475. Under
  JavaScriptCore: 162 and 28, 175 and 60, 227 and 81, 273 and 164, 525 and 485.
  With bodies (3.3 million characters) the gains are 1.2 to 1.9 times, since
  reading the text is what takes the time there. The first search, which folds
  everything, takes about half a millisecond more for 10,000 values (5.4 to
  6.0 ms on the catalogue above; `warm` does it ahead as before). A search holds
  443 kB where it held 1,291 for that catalogue.
- **A scan search for a phrase** (`/content`). `search(query, {phrase: true})`
  looks for the query as one text instead of for each of its words anywhere:
  "old town" then finds only a value that has the two words together, in that
  order. The query is trimmed and folded as a whole, white space inside it has to
  stand in the value as the fold leaves it, and the phrase is scored as one word.
  A site whose search had always matched the whole query kept that by moving
  white space out of the way of the splitting; it can pass the option instead.
- **Two notes on delivering encoded regions**, from sites that met them. A file
  written by `encodeRegionLayers` is binary: a static host compresses text types
  and sends `application/octet-stream` as stored (one site shipped 395 kB where
  110 kB would do). Compress the file when building and read it with
  `readMaybeGzip` (`/data/stream`), which decodes a gzip body and passes on one
  the host has already decoded. And the default form is version 2 whenever a
  record or a shape belongs to more than one region, which 0.14.0 cannot read:
  pass `{version: 1}` when the files must stay as they were or older readers are
  about.

Added in 0.14.1 (long lists and long builds without long tasks; delivery measured on
real packs; name records; region encoding for time slices; search inside words;
region paths prepared in slices; regions out of view not projected; see
`docs/shared-content-design.md` §11):

- **Time slices** (`/data/concurrency`). `timeSlicer({budgetMs, signal})` returns
  `pause`, to be called between units of work: it returns `undefined` while the slice
  (default 8 ms) has time left and otherwise a promise that resolves once the event
  loop has had a turn, so `const turn = pause(); if (turn) await turn` costs nothing
  inside a slice. `eachInSlices(items, visit, options)` is a loop written that way.
  `runInSlices(generator, options)` runs work written once as a generator that
  yields between units, and `runToEnd(generator)` runs the same work whole.
  Aborting `signal` rejects at the next pause and closes the generator.
  `yieldToEventLoop()` is the turn itself: a message on a channel in a browser,
  `setImmediate` in Node and Bun. Measured in Chromium over 1.2 s of work in 8 ms
  slices: the message channel kept 60 frames per second and timers running for 1%
  more time; `scheduler.yield()` runs its continuation ahead of frames and timers
  (9 frames per second, no timer served); a zero timer waits about 4 ms each time
  (57% more time, 232% with 2 ms slices). A unit longer than the budget still runs
  whole.
- **`buildSearchIndexAsync(documents, {weights, labelFields, budgetMs, signal})`**
  (`/content`) builds the index of `buildSearchIndex`, equal value for value, in
  slices. On a processor slowed four times, an index that takes 307–578 ms to build
  whole (one long task, no frame drawn) is built in about the same time with no long
  task, at 60 frames per second. Do not change `documents` before it settles.
- **Ship documents, not a prebuilt full-text index.** On three real packs the index
  as JSON is 150–291 KB after Brotli and its documents 93–193 KB; building takes
  50–80 ms on a desktop (2,231, 1,394 and 3,529 documents) and a parsed index saves
  only that. An index of names and aliases alone builds in 7–14 ms and is 43–71 KB,
  so a page can answer name searches at once and add the full text in slices.
- **Search without an index** (`/content`). `createScanSearch(documents, {weights,
  labelFields, fold})` returns `{search(query, {limit, kinds}), warm(slices)}` for a
  catalogue of up to a few thousand items: every word of the query must occur in a
  document as a substring, anywhere in a word ("rhoud" finds "Irhoud"), in any field
  and either script. Nothing is built or shipped. Text is folded once (NFKD,
  combining marks removed, lower case; `fold` replaces that), on the first search or
  ahead of it by `warm()` in time slices. A hit is a `SearchHit` with `index`, the
  position of its document. Score per query word: field weight × 4 when a value is
  the word, × 3 when a value starts with it, × 2 when a word of a value starts with
  it, × 1 inside a word; plus the label bonus of `searchContent` for the whole query.
  Ties keep document order. On four real packs (981–3,529 documents, 0.03–0.96 MB
  of text) and 1,700 queries cut from their names, the results were those of a
  plain substring test for every query; a query took 0.05–0.30 ms (median; worst
  1.4 ms) and the first one, which folds the text, 0.3–5.4 ms. This is the search
  five sites had each written by hand; use the index when the text is many
  megabytes.
- **Index search inside words.** `searchContent(index, query, {within: true})` lets
  every query word match anywhere inside a term, at half the score of a term that
  starts with it, for one pass over the term list per word (0.02–0.19 ms on the same
  packs against 0.001–0.005 ms without). Without it the index search found 37–54% of
  what the substring test finds on those queries, because it matches whole words and
  the beginning of the last one; with it, all of it.
- **`EventLedger` state kept by the host.** `sort`, `comparison` (`null` compares
  nothing) and `view`, when given, are what the ledger shows; `onStateChange(state)`
  is called with the whole `EventLedgerState` on every change, also for the parts the
  ledger keeps itself. Without these props nothing changes. `progressive={n}` renders
  the first `n` rows and `n` more per frame until all are there (`aria-busy`
  meanwhile); the row of `selected` is rendered from the start wherever it is.
- **`useProgressiveCount(total, {initial, step, include})`** (`/react/hooks`,
  `/react`) is the hook behind it, for any long list: it returns how many items to
  render now. Without `initial` it returns `total`. `content-visibility: auto` with
  `contain-intrinsic-size` on the rows saves layout and paint of rows off screen and
  needs no script; progressive rendering saves the first commit. They combine.
- **`TimeAxis`** leaves out tick labels that would run into a neighbour, judged by
  an estimate of the text width; the first and last labels are kept before the ones
  between, and every tick keeps its mark. Axes whose labels fit are unchanged.
- **Region painter.** With `labelMinSize`, a region whose box cannot hold a label
  of that size is passed over before its label point is computed, so the first draw
  of many small regions no longer pays about 0.1 ms for each of them. The labels
  drawn are the same.
- **`splitContentPack`**: `chunkOf` may return `null`, "no chunk of its own". Such
  an item travels with the items that reference it and reaches the default chunk only
  when nothing carries it; `undefined` still homes the item in the default chunk. On
  a real atlas pack, sources and claims homed in the default chunk made that chunk
  212 KB after Brotli; with `null` the largest of 33 chunks is 31 KB.
- **Name records** (`/content`). `ContentEntity.names` lists names by language and
  origin beside the display `name`: `{text, language, standing, edition?, note?,
  claims}`. `language` is a BCP 47 tag (`zh-Hans`, `zh-Hant`, `qya`); `standing` is
  `original` (the language the work was written in), `official` (the rights
  holder's own translation or localisation), `published` (another published
  translation), `customary` (in common use without one source) or `editorial`
  (coined by the site's editors, found in no published source). An `official` or
  `published` name needs a claim that attests it; an outline keeps the records
  without claims and notes and is excused. `namesIn(entity, 'zh')` gives the names
  of a language and its narrower forms, best attested first;
  `displayNameStanding(entity, 'zh')` tells how the displayed name is attested, so
  a page can mark a coined name without a list of its own; `editorialNames(entities,
  language)` lists the entities shown under a coined name. The audit lists every
  coined name (`editorial-name`, info) and every display name that none of the
  entity's records of that language spells (`name-unrecorded`), and reports
  `entities.names` and `entities.name.<language>.recorded` once a pack has records.
  Search finds an entity by any recorded name; chunks carry the claims of the
  records. `<NameList>` (`/react/content`) renders them, each name with its own
  `lang`.
- **Region encoding for time slices** (`/content`). `encodeRegionLayers` and
  `encodeRegionTopology` write `orbcraft.regions/v2` when a record or a shape
  belongs to more than one region: each distinct record (a region without its
  rings) and each distinct shape (its arc references and geometry type) is stored
  once, and every region of every layer is two numbers. Layers that repeat nothing
  are written as `orbcraft.regions/v1`, byte for byte as before; `{version: 1}` or
  `{version: 2}` asks for one form. `decodeRegionLayers` and `decodeRegionTopology`
  read both. From a version 2 file the regions written with one shape share one
  `geometry` object (one `arcs` array in a topology), and regions written with one
  record share its `name`, `properties` and `claims`: copy what you change.
  `topologyToLayers` gives one geometry to the regions that share an `arcs` array.
  On the 66 time slices of a real atlas (12,888 regions, of which 889 records and
  830 shapes are distinct; 951,729 ring vertices): 3,460 → 369 KB, 383 → 108 KB
  after gzip, `decodeRegionLayers` about 20 → 2 ms, and 830 geometry objects in
  memory instead of 12,888. After Brotli both forms take 97 KB: Brotli finds
  repeats that far apart, gzip does not, so the gain is decoding time, memory and
  gzip size. The site's own hand-written codec for these slices, whose file also
  holds their adjacency lists: 691 KB, 122 KB after gzip, 96.5 KB after Brotli,
  6.7 ms. 0.14.0 refuses a version 2 file (`unsupported region encoding version 2`).
- **Region paths prepared in slices** (`/overlays`). `warmRegionPaths(projection,
  layer, {depth, labels, budgetMs, signal})` builds, in time slices, the paths (and
  with `labels` the label points) that `drawRegions` keeps per layer and projection,
  so the draw that follows only fills, strokes and letters. It resolves `true` when
  they are all there and `false` when they were discarded meanwhile, by a draw of
  that layer under another projection or by a change of the projection in place;
  prepare again for the new view then. A draw of the layer under the same projection
  meanwhile shares the paths. Aborting `signal` rejects. Pass the layer object that
  will be drawn (paths are kept per layer object) and keep the earlier picture on
  screen until it resolves. The picture is that of `drawRegions` alone, pixel for
  pixel. On a layer of 576 regions with 76,524 ring vertices under a turned
  equal-earth projection, on a processor slowed four times: drawn at once, one task
  of 326–374 ms in which no frame is drawn; prepared first, the same work takes
  326–362 ms over 22–24 frames with no long task, and the draw then takes 57 ms.
  This is for the first frame of a view and the frame after a gesture on a turning
  projection, where every path is projected again; a plane frame drawn through
  `createRegionPainter` projects once and has no such frame.
- **Regions out of view are not projected** (`/overlays`). Under a projection of a
  sphere, `drawRegions`, `warmRegionPaths` and `createRegionPainter` no longer
  project a region that lies wholly outside what the projection shows: outside its
  clip circle (the far side of a globe), or outside its clip rectangle
  (`clipExtent`) when the whole rectangle lies on the map. Such a region comes out
  of d3's clipping as an empty path, so the picture is the same pixel for pixel:
  checked on 16,200 random views of nine d3 projections (1 to 60 times the whole
  globe, any rotation about three axes, with `angle`, `reflectX` and clip rectangles
  smaller than the canvas) over a partition with regions that try every rule
  (around a pole, across the antimeridian, holes inside and outside, figures of
  eight, points and lines), and for the painter's fills and borders on 900 views
  at five levels of detail. `drawRegions` returns such a region with an empty path;
  the painter leaves it out of `regions`, leaves out the borders that cannot be
  seen, and no longer places a label whose point is behind the globe (it used to
  draw it mirrored on the front). On a layer of 576 regions with 76,524 ring
  vertices, a frame under a new view takes 39 ms with all of it in view (as
  before) and 20, 3.9 and 1.2 ms at 4, 12 and 40 times that zoom, where it took 35,
  32 and 32 ms; the caps cost about 6 ms once per layer. A region is still handed
  to d3 whenever d3 would have to cut it (it crosses the clip circle, or the
  antimeridian of the turned sphere) or decides its inside from a point the region
  may hold, so that what d3 draws there, right or wrong, is drawn as before.
  Nothing is left out when the clip rectangle reaches off the map (a whole world
  map in a wider canvas), when there is neither `clipExtent` nor a clip circle, or
  when the projection clips in a way of its own (`preclip`, `postclip`). Set
  `clipExtent` to the canvas, as `createProjection` does. A site that culls before
  drawing can pass the whole layer instead and keep its paths cached per layer.
- **References defined elsewhere.** `auditContentPack(pack, {external})` takes a
  test for references that are defined in another pack or a catalogue on purpose:
  they are counted in `totals.externalRefs` and not listed as `dangling-ref`, so
  that packs which link to each other (an event pack to an entity pack) audit
  clean. Without it the audit is as before.
- **Draft rules for one relation.** `checkRelation(registry, relation, typeOf,
  {knownEnds, distinctEnds})` reports an end `typeOf` does not know and a relation
  from an entity to itself. Both are off by default and no part of pack validation:
  without them an end that is not at hand is not judged, so `checkRelation` alone
  does not tell whether the ends exist.
- `/content` no longer loads the verified-fetch, stream and concurrency chunks (it
  reached `sha256Hex` through `/data/verified`): 34 KB of script (11 KB gzip) fewer
  for a consumer that does not shake the tree.

Delivering a pack, as measured on four real packs (86–609 KB after Brotli whole):

1. First view: `outlineContentPack(pack, {regions: false})`, 35–124 KB after Brotli,
   with the region layers encoded beside it.
2. `contentPackManifest(chunks, {index: true})`, 6.5–13 KB after Brotli, tells which
   chunk holds a ref.
3. Chunks: entities and events hashed by ref into about 32 buckets, relations with
   their `from`, sources and claims `null`. Median chunk 6–22 KB, largest 23–31 KB.
   On the largest pack all chunks together are 1.17 times the whole, because a
   source cited in several chunks travels in each. Fetch the chunk of the entry
   being opened and `fillContentOutline`.
4. Search: `searchDocumentsOf` the outline for names at once, the full text built
   with `buildSearchIndexAsync` when the search box opens.

Added in 0.14.0 (region partitions end to end, pack tooling, delivery; see
`docs/shared-content-design.md` §10):

- **Same results, new kernel.** `refineRegionLayer`, `refineLine`, `refineSegment`,
  `checkRegionTopology`, `regionAdjacency` and `snapRegionLayer` run on numeric
  vertex and edge tables. A single layer refines to exactly the vertices of 0.13.0.
  The arithmetic uses only exactly rounded operations, so every JavaScript engine
  produces the same vertices. Measured against 0.13.0: refinement 2.9–5.6×, topology
  check 6–9× (451,000 ring vertices: 577 → 67 ms), adjacency 5.7×, snapping 37×; on
  the 206 layers of a real atlas snapping fell from 1,086 to 30 ms. One result
  differs on purpose: `checkRegionTopology` now treats vertices closer than its
  tolerance as one vertex everywhere, so neighbours whose shared vertices differ by
  less than the tolerance (default 1e-9) no longer report overlaps.
- **Layers refined together.** `refineRegionLayers(layers, options)` decides every
  edge once for all layers: an edge whose detail had to be softened or left
  straight for one layer is so in every layer, which changes results for inputs
  where 0.13.0 let slices disagree. Each result carries `recipe`
  (`orbcraft.refinement/v1`: the generator settings and the edges that deviate from
  them). `createEdgeRefiner(recipe)` replays it: `layer`, `geometry`, `ring`, `line`
  and `between` regenerate the same vertices, so a site may ship the unrefined
  layers and a recipe of a few kilobytes and refine where it draws.
- **Arc topology** (`/content`). `buildRegionTopology(layers)` stores every shared
  boundary once as an arc (`i` forward, `~i` reversed) for all regions, hierarchy
  levels and time slices; `topologyToLayers` gives the layers back, with rings that
  start where the source rings start unless `ringStarts: false`. `regionBorders`
  and `topologyBorders` list each border once (`depth`, and `filter(a, b)` with
  `b === null` on a coast), `stitchArcs` joins them into lines, `dissolveRegions`
  and `dissolveTopologyLayer` merge regions by group along the same arcs,
  `regionDepths` gives the depth of every region in the parent hierarchy, and
  `topologyStats` counts arcs and points.
- **Display simplification with levels of detail.** `rankRegionTopology(topology,
  tolerances)` ranks every point once (per-arc Douglas–Peucker; points are removed,
  never moved); `topologyAtLevel` builds a level and `detailLevelFor` picks the one
  for a tolerance. Every level is a valid partition with the neighbours of its
  source and no boundary farther than the tolerance from it; where thinning would
  make boundaries cross or pass a vertex on the wrong side, points are kept.
  `simplifyRegionLayer(s)` and `regionLayerLevels` are the one-call forms. Results
  are marked `simplification: {nature: 'display', method, tolerance, source}`; the
  source layer stays the record.
- **Compact encoding.** `encodeRegionLayers(layers, {digits})` /
  `decodeRegionLayers(bytes)` (`orbcraft.regions/v1`, magic `ORBT`; from 0.14.1
  `orbcraft.regions/v2` when layers repeat regions, see above) store the arcs
  once as variable-length integer steps, region properties as JSON and, through
  `encodeRegionTopology(topology, {detail})`, the detail ranks. Without `digits` the
  round trip is exact. `digits` rounds to that many decimal places of the frame
  unit: check the decoded layers with `checkRegionTopology`. On the 206 layers of a
  real atlas (63,397 ring vertices; JSON 2,146 KB, 223 KB as Brotli) the geometry
  takes 96 KB at four digits and the whole file 442 KB (88 KB as Brotli). The exact
  form of full-precision coordinates is smaller in memory (620 KB) but not on the
  wire (215 KB as Brotli); a partition of many straight-edged cells gains nothing
  over compressed JSON, so measure before adopting it.
- **Spatial queries.** `createRegionIndex(layer)` / `regionIndexOf(layer)` answer
  `at(point, {depth})`, `allAt`, `inBox` and `boundsOf` from a lazily built grid;
  `regionAt`, `regionBounds`, `regionLayerBounds`, `regionArea`,
  `regionSphericalArea(region, radiusM)`, `regionLabelPoint` (pole of
  inaccessibility) and `regionLayerStats`.
- **Region painter** (`/overlays`). `createRegionPainter(layerOrTopology, {detail,
  pixelTolerance, straightEdges})` keeps one path per region and level of detail in
  frame coordinates and draws them through the canvas transform: `draw(ctx,
  projection, style)` culls to the view, picks the level whose error stays below
  `pixelTolerance` device pixels, strokes every border once and places labels at
  label points, widest regions first; `outline(ctx, projection, ids, style)` draws a
  hover or selection alone; `pick(projection, pixel)` needs no canvas. In `style`,
  `fill` returning `undefined` means the default colour and `null` means unfilled.
  Spherical projections are projected by d3 once per view and cached. 1200 × 800
  software canvas, 900 cells with 198,624 ring vertices: a pan costs 21 ms with
  `drawRegions`, 9 ms with the painter and 0.8 ms zoomed in twelve times (was
  6.3 ms); on the layers of two real atlases a redraw is 2–7× faster. The first
  draw computes the label points (about 0.1 ms per region).
- **View raster.** `createViewRaster({margin, maxStretch}).draw(ctx, projection,
  paint, {moving, key})` keeps what `paint` drew as a bitmap with a margin, copies it
  when the view and `key` are unchanged and, while `moving`, moves and scales it
  until it no longer covers the canvas. It follows any d3 projection whose rotation
  and clipping stay the same. Draw what follows the pointer after it (the painter's
  `outline`); put everything else `paint` depends on into `key`; draw once more with
  `moving: false` when the gesture ends. Same canvas: a pan 1.8 ms, a hover redraw
  0.3 ms.
- **`drawRegions`** keeps its paths per layer object between calls (they are
  rebuilt when the projection settings or a region's `geometry` object change, so
  replace geometry instead of editing it in place) and, under spherical
  projections, winds rings the way d3 expects, so counter-clockwise (GeoJSON) rings
  are no longer filled as their complement.
- **Pack tooling** (`/content`). `auditContentPack(pack)` reports completeness
  (translation and text coverage, items without evidence, unused sources and
  claims, dangling refs, orphan entities, duplicate names, blank text);
  `buildSearchIndex(searchDocumentsOf(pack))` / `searchContent(index, query)` give a
  JSON-safe bilingual full-text index (accent and case folding, CJK characters and
  pairs, prefix on the last word); `createTimeIndex` and `eventTimeIndex`,
  `entityTimeIndex`, `relationTimeIndex`, `assignmentTimeIndex`, `layerTimeIndex`,
  `legTimeIndex`, `holdersAt` answer "what exists at this age" without a scan;
  `splitContentPack(pack, {chunkOf})` cuts a pack into chunks that each validate on
  their own, `comparePackContents` proves a merge gives the pack back, and
  `contentPackManifest(chunks, {index})` lists them with sizes, SHA-256 digests and
  a ref-to-chunk index for content-addressed delivery.
- **Outlines.** `outlineContentPack(pack, {summaries, regions})` is the pack as a
  first view needs it: every item without sources, claims, datings, measures,
  causes, entity `body` and relation `explanation`, marked `outline: {of}`. On four
  real packs it is 14–41% of the compressed pack (region layers left out, to travel
  encoded). `fillContentOutline(outline,
  chunks)` puts the full items of the chunks fetched so far in place and reports
  how many items are still in outline form. An outline shows that something
  exists, never how well it is supported: an empty `claims` list there means "not
  carried". `validateContentPack` waives only the rule that a leg needs claims for
  it; `auditContentPack` notes it once; `mergeContentPacks` keeps the mark.
- **Vocabulary.** `sibling-of` (symmetric, between persons); `located-in` now
  accepts persons, so validation no longer rejects a character located in a place;
  `spaceProfile` (bodies, spacecraft, missions, surface features, discoverers, their
  relations and exploration event kinds). `checkRelation(registry, relation,
  typeOf)` applies the relation rules of `validateContentPack` to one relation.
- `journeyFrames(dispersal, fraction)` replays one dispersal leg after leg in
  proportion to drawn length, for journeys told on their own clock. The even pace
  is a display convention.
- `lineageDescendants` lists each node once and ends on trees whose parents form a
  cycle. Date formatting, instant conversion, pack merging and serialization,
  dispersal frames and lineage checks are 1.2–43× faster with identical results;
  `EventLedger` and `TimeAxis` memoize rows and groups with identical markup.
- Entry points: `/overlays` now includes the region topology, simplification and
  spatial modules of `/content` (no new dependency). Small modules were split so
  that `/content`, `/react/content` and `/react/hooks` no longer load code they do
  not use.
- iTowns hosts pin `@itowns/geographic` 2.46.0 in `overrides`: iTowns 2.46.0
  accepts 2.47.0, which the compatibility patch does not cover.

Delivering a partition. Three ways, from least to most bytes on the wire:

1. Ship the unrefined layers and the `RefinementRecipe`; call
   `createEdgeRefiner(recipe).layer(layer)` in the browser (about 4 ms for 96,000
   vertices). The detail costs no bytes and is identical on every engine.
2. Ship `encodeRegionTopology(topology, {digits, detail})` of the refined layers
   with four to six digits and the detail ranks; decode once and hand the topology
   and `detail` to `createRegionPainter`.
3. Ship one file per level (`regionLayerLevels` or `topologyAtLevel`, each
   encoded) and fetch the level the zoom needs.

Added in 0.13.0:

- `refineRegionLayer(layer, {maxSegment, roughness, seed, maxDeviation, lock})`
  densifies every distinct boundary edge by seeded midpoint displacement. Edges are
  keyed independently of direction, so both sides of a shared boundary, parent and
  child regions and every time slice refined with the same seed get identical
  vertices and stay seamless. Displacement per step is capped by `maxDeviation`
  (default 6 × `maxSegment`), so long edges keep their course. Edges that would
  cross another edge or themselves are retried with less deviation and finally
  left straight; `lock` keeps traced edges untouched; `roughness` may depend on
  the edge (coasts versus internal borders). The result carries
  `refinement: {nature: 'illustrative', source, seed, maxSegment}`: added vertices
  are display detail, not evidence. `refineRegionLayers` refines several slices;
  `refineLine(line, {edges})` refines rivers, ridges and roads and reuses a refined
  layer's edges where a line runs along a boundary. Inputs are not modified.
  `checkRegionTopology` is much faster on large layers (bounding-box containment).
- `routeStatus: 'endpoints-only'`: departure and arrival are evidenced, the path
  is not; such legs are listed by `portalEndpoints` and never drawn as lines.
- Sphere frames may declare `radiusStatus: 'unknown'` (body-centred directions
  without a reliable radius); `frameRadiusM` and `frameDistanceM` refuse distances
  there. `shape: 'inertial'` frames (`center`, `axes` such as ICRF or ECLIPJ2000)
  hold trajectories, not places.
- `EphemerisRef` (pack `ephemerides`, leg `ephemeris`) records an SPK, Horizons or
  TLE reference with its target, centre, inertial frame and coverage window; the
  library validates the reference but does not read kernels.
- `convertInstant` converts ISO instants between UTC, TAI, TT and TDB
  (leap-second table `LEAP_SECONDS`, overridable; TDB by the standard periodic
  approximation); `julianDate` and `ephemerisCovers` help with coverage checks.

Added in 0.12.0 (worlds as instances; see `docs/shared-content-design.md` §8):

- `defineWorld({frames, time, profiles})` makes a world: frames (spheres with a
  radius, or planes with an extent, optionally nested), a time system and a
  vocabulary registry. `earthWorld()` is the Earth instance used by Homo and Evo;
  fictional settings use the same call. `worldPackFields(world)` makes packs
  self-describing; `validateContentPack(pack, {world})` checks against it.
- Time systems hold several calendars over one "larger is older" axis: scaled
  (Ga/Ma/ka) and year-count (CE/BCE without year 0, IC, TA...). `formatTime`
  honours `qualifier` (approximate, before, after, disputed, undated), open
  bounds and verbatim ISO dates (`fromDate`, day precision); `Datings` shows
  competing published datings and all calendars side by side.
- Registries compose profiles (`coreProfile`, `deepTimeProfile`,
  `humanHistoryProfile`, `settingProfile`, `releaseProfile`, or your own) into
  entity types with inheritance and attribute schemas, relation types with
  inverses, symmetric flags and allowed end types, event kinds, roles, metrics and
  extra validators. Closed registries report unknown vocabulary; `open: true`
  accepts it. `extendRegistry` adds a site profile.
- `ContentEntity` and `ContentRelation` are the open record model;
  `relationsOf` reads both directions with inverse labels and time filtering.
- Region partitions (`RegionLayer`): `regionAdjacency` from shared edges,
  `checkRegionTopology` (degenerate rings, self-intersections, crossings,
  same-side shared edges, containment, T-junctions, parents, declared adjacency),
  `snapRegionLayer` to repair near-misses without touching the input, and
  `RegionAssignment` holders over time. `/overlays` adds `drawRegions`,
  `pickRegion` and `planeFrameProjection`.
- Dispersal legs may sit in a world frame (`frame: {world}`), use `planarMetric`
  on plane frames, and cross frames (portals); cross-frame legs have no route and
  are listed by `portalEndpoints`.
- Event kinds and roles are open strings (war, battle, siege, treaty, attacker,
  defender, victor... are built in); events gain `datings`, `outcome` and
  participant `side`.

Added in 0.11.0 (design and rules: `docs/shared-content-design.md`):

- `/content` holds no data. Producers (Evo, Homo, setting atlases) own their
  records and exchange `orbcraft.content/v1` packs; consumers pin a pack's
  `contentPackDigest` the way they pin vendor tarballs.
- Ages are years before 1950 (`older >= younger`); `fromMa`, `fromKa`,
  `fromCalendar` (no year 0) and `formatAge` convert for display only. A
  fictional setting declares `timeAxis: {kind: 'fictional', ...}` and stores
  `epochOffset - year`, so every helper works and nothing maps it to Earth time.
- `validateContentPack` requires every measure, leg and tree node claim to exist,
  every claim to cite an existing source, every measure to state its scope (the
  population and dataset the number describes), and legs to claim no more than
  their status: `evidenced-waypoints` needs via places or a route; `inferred`
  needs claims.
- `buildLedger` ranks severity only among measures with the same metric, unit
  and scope; other events stay unranked. `EventLedger` shows this in cards or a
  table with cause evidence counts.
- `visibleChronoBands` reveals finer ranks as the window narrows; `TimeAxis`
  draws parallel scales, marker lanes and a cursor, zooms around the pointer and
  keeps its anchor fixed on linear and log axes.
- `dispersalFrames` gives the travelled part of each leg at an age along great
  circles; `/overlays` `drawDispersals` styles it by route status and corridor.
- `lineageGraphScene` turns a lineage tree with alternative topologies into a
  `/graph` scene.

Performance in 0.10.13 (same results, checked by the hashes in
`artifacts/perf/baseline.jsonl`, now 23 cases covering raster frames in every
projection, surface layers, display simplification, plate drift, scene encoding,
bitmasks, grids, caches and streams):

- `ByteCache` keeps recency in an intrusive list instead of deleting and
  re-inserting Map keys; a 5000-entry LRU under churn is about 10x faster and no
  longer slows down as the cache grows.
- `placeMapLabels` tests candidates without allocating (about 2x);
  `rotateGeometry` prepares one rotation per geometry (about 3x); the drift kernel
  computes row and column trigonometry once and samples each cell once.
- `mapDisplayDetail` remembers each source ring's spherical area, so another zoom
  level of the same data skips it (about 1.7x).
- `unpackBitmask` expands whole bytes (about 1.7x); `decodeInt16Grid` copies
  directly when the byte order matches the platform.

Use `fetchVerified` or `fetchVerifiedJson` from `/data/verified` for a published file
pinned by hashes. `sha256` covers the bytes as transmitted; for a gzip body
`sourceSha256` covers the decoded bytes. A plain body is checked against
`sourceSha256` when present, otherwise `sha256`. With `cacheStorage`, a Cache
Storage copy is tried first and a mismatching copy is evicted and refetched once
from the network. Every fetch takes a byte limit for both encodings.

Use `Admission` from `/data/concurrency` to cap concurrent downloads; its lease
fits the `acquire` option of `readStreamArtifact`. `maxWaiting` rejects at once
when the queue is full, and a waiter whose deadline passed is not granted a
slot even if its timer fired late. `queueFullError` and `timeoutError` keep an
application's own error messages. `mapBounded` keeps input order and aborts the
remaining tasks after the first failure; `abortOnFailure: false` lets them
finish, `waitForRunning` settles them before rejecting, and `between` runs
between tasks in a lane, for example to yield to input.

`hashShardPrefix` from `/data/shards` routes an id by the leading bytes of
SHA-256 of its UTF-8 form. `findRangeShard` rejects unsorted or overlapping
ranges and compares UTF-16 code units unless the host passes its index's own
comparator.

Use `createShardWindow` from `/data/stream` for bounded lookahead. Schedule
keys up to the window's capacity, take them in display order, then close
the window in a finally block. The host chooses shard priority and decides
which decoded rows to submit to the GPU.

Use `LatestFrameScheduler` from `/render/worker` for a serial worker. Return
the scheduler's dispatch ID on completion. The default presents the latest
result; `canPresent` can admit a compatible preview, and `same` drops a request
equal to the newest accepted one. With `preempt`, a newer request is sent while
older work runs; the host's `abort(id)` hook can stop that work, and its late
result is discarded. Call `fail(id)` when the worker reports an error so an
identical request can be retried; it returns whether the failure belongs to the
current request. `partial(id, response)` presents an intermediate reply, such as
a coarse grid before its detail patch, without completing the request. `fail(id, response)` presents an error reply
only when it is current. `report(id, value)` forwards progress of the running
request to `progress`, and `abortOnCancel` also calls `abort` from `cancel` and
`dispose`. For a worker with its own queue, where requests are sent at once and
finish out of order, `NewestResultGate` shows a result only when it is newer
than everything shown and was issued after the last `cancel`; `newest` is the
latest issued id and `canAccept(id)` tells, without accepting, whether progress
of `id` is still worth showing. Keep hit records with
the displayed frame. Optional diagnostics distinguish requests, replacements,
cancellations and presentation.

Share a `MapGeometryPathCache` from `/canvas` between vector paints. Keep
unchanged geometry objects across scenes. Reuse an immutable projection
snapshot while the camera and projection settings match, including clipping
and viewport. Replace the projection or clear the cache after a change.
The painter reports projected and reused path counts with its phase timings.

## Reusing work across frames and reads

Use `WorkerSceneEncoder` and `WorkerSceneDecoder` from `/render/worker` on opposite sides of a serial worker. Keep the pair alive across timeline changes so revisiting a retained scene can reference its geometry. Recreate the pair when replacing the worker. In Evo's 960 × 540 Equal Earth replay, 17 revisits reused all 2,558 geometry references. Worker round-trip P95 fell from 81.4 to 8.2 ms with identical pixels. Cold frames showed no consistent improvement.

Keep a `RasterProjectionCache` from `/terrain` with the raster painter when several terrain or palette frames share one camera. It retains at most one view and defaults to a 16 MiB table limit. Five fixed-camera 360 × 240 palette replays took 1.5–3.7 ms with the warmed cache, compared with 16.4–31.4 ms without it. These timings measure CPU raster work.

`floodFill` from `/terrain` fills four-connected open cells of a row-major grid
from valid seeds, joining the first and last column with `wrapX` on a global
longitude grid. `connectedOcean` is a flood fill below a water level.

Use `/data/geotiff` for dedicated DEM workers and `/data/stream` for bounded gzip reads. Hosts supply source revisions, cancellation and size limits appropriate to their data. In Solar's ephemeris replay, streaming removed 140,396 bytes of compressed input staged through `Blob`, with identical Earth and Mars vectors.

## Read-only HTTP endpoints

`/server` runs in Node and Bun only and holds no storage code. `readOnlyHandler`
answers methods other than GET and HEAD with 405, turns a thrown `HttpError` into
`{error: {message}}` and hides unexpected errors behind a generic 500. `methods`
and `errorBody` adapt the accepted methods and the error shape to an existing
protocol. `parseBbox` rejects blank parts, accepts boxes across the
antimeridian unless `antimeridian: false`, and takes `maximumEast: 360` for
0–360 longitudes; `maximumWest: 360` also accepts crossing boxes written with
a west longitude above 180. `errorCacheControl` keeps an application's own
cache header on errors. `parseOffsetPage` takes `cursorParam` and `limitParam`
for an existing protocol, and `nextOffset(rows, kept)` gives a numeric next offset, counting only the rows
kept when the host trims a page by size. `limitParam: null` fixes the page size,
and `invalidCursorMessage` keeps the application's message.
`sendCached` sends bytes with a strong ETag, answers a matching If-None-Match
with 304 and passes stored gzip or Brotli (`encoding: 'br'`) through to clients
that accept it, under the tag with `-gzip` or `-br` appended, decoding for the rest;
`acceptsEncoding(request, coding)` tells which a request takes.
The answer carries `Content-Length`; a caller that compresses it afterwards
must drop that header or pass a compressed body through `encoding`.
`parseOffsetPage` returns the probe size for a `limit + 1` query and the next
cursor. `IMMUTABLE_RELEASE` and `MUTABLE_CONTENT` are the two cache policies:
one for content pinned to a release, one for content a database write changes.

## Map annotation placement

Use CSS pixels in the map's local coordinate system for markers, hit tests and
overlay anchors. `projectMapPoints` clips geographic positions before grouping.
`clusterMapPoints` accepts a host aggregate function for centroid and density
styles. `groupMapPoints` uses a stable representative per cell and places the
selected record on top. Pass those same groups to `drawPointBubbles` and
`pickMapPoint` so pointer hits match the visible drawing order.

Use `placeMapLabels` for collision-aware labels in priority order; pass
`{keepOut}` rectangles to keep labels clear of the map's own controls.
`anchorMapElement` places an exact tick or scientific annotation.
`applyMapOverlay` measures a DOM element and fits its popup to the viewport;
React applications can pass their content as children of `MapPopup`. A fixed
popup accepts client coordinates and the browser viewport dimensions. The
default absolute popup accepts a local anchor and its containing map dimensions.

`mountMapView` groups continuous camera updates by animation frame. Hosts
can request data in `onCameraCommit` after a gesture, and call `setCamera`
to reflect external navigation. Dispose a view on unmount to release its
captures, event listeners, resize observer and animation frame.
