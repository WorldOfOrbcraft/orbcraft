# Hydro tiles

`src/data/hydroTiles.ts` (`@dajiaohuang/orbcraft/data/hydro-tiles`) reads a tiled
**hydro** asset folder: for every cell of a global, cell-centred grid it holds the
elevation and the *spill level*, the lowest uniform sea level at which the cell is under
water and joined to the open ocean. It assembles bounded windows of native cells for a
shader or a probe. The module is generic. The asset folder, its manifest and the
attribution come from the caller. It reuses `ByteCache`, `Admission`, `mapBounded` and
`retry` from `./cache` and `./concurrency`, the bounded readers of `./stream`,
`decodeStoredBytes` from `./bytes`, `wrapAngle` from `core/angles` and
`globalCellIndex` from `terrain/spill`. It has no optional peer.

```ts
import {createHydroTiles} from '@dajiaohuang/orbcraft/data/hydro-tiles'

const hydro = createHydroTiles({baseUrl: 'assets/hydro/', manifest: inlinedFields})   // manifest optional: manifest.json in baseUrl
const overview = await hydro.overview(signal)                       // the globe at the overview spacing
const window = await hydro.window([west, south, east, north], signal) // at most maxSpan degrees each way
hydro.request(lon, lat)                                             // or: await hydro.request(lon, lat, signal)
const cell = hydro.sample(lon, lat)                                 // synchronous, from what is cached
hydro.dispose()
```

## Format

`format: "orbcraft-hydro-spill"`, `formatVersion: 1`, read by `parseHydroManifest`:
a global grid (`width = 2 × height`, bounds `[-180, -90, 180, 90]`), rows north to south,
columns west to east, square tiles (`tileSize`, `columns × rows`) named by
`tileTemplate` (`{col}-{row}.bin.gz`), and an optional overview (`overview.path`,
`factor`). Each file is one gzip stream (a host that already decoded it is accepted)
holding two Int16 little-endian planes, heights then spill, each row-major.

| Spill plane | Stored | Recognised by |
| --- | --- | --- |
| `absolute` | `spillM`, the level itself | no `planes.spillExcessM`, `build.spillPlane: "absolute"`, payload text naming `spillM` |
| `excess` | `spillExcessM = spillM − heightM` (`≥ 0`), about 45 % smaller | `planes.spillExcessM`, `build.spillPlane: "excess"`, payload text naming `spillExcessM` |

Every statement the manifest makes is read and they must agree; a manifest that names
neither, or contradicts itself, throws `HydroManifestError`, because decoding the wrong
way gives plausible but wrong levels. A caller may pass only the fields it needs
(`planes` may be left out, `build` and `encoding` carry the claim), for example fields a
bundler inlined so that the first frame waits for no manifest request. The other
statement checked is the grid itself: tile and overview counts, payload sizes, and paths
(plain relative segments, no `..`, scheme or leading slash).

`decodeHydroPlanes` turns a payload into planes whose spill is metres. In an excess
plane `HYDRO_NODATA` (−32768) and `HYDRO_UNREACHED` (32767) stay as they are and every
other level is `heightM + excess`. A negative excess, a level above 32766, an excess on a
cell without a height, or (absolute) a level below its height throws `HydroDataError`:
bytes that contradict the manifest are refused, not decoded wrongly. This is not retried.
A manifest fingerprint (`HydroGrid.fingerprint`: representation, sizes, sentinels,
payload checksums) lets a page compare the description it was built with against the live
one.

## Windows

`window(bounds, signal)` returns a `HydroWindow`:
`{bounds, width, height, heights, spill}`, row 0 north, all cells at their native
centres, nothing resampled or smoothed.

- **Covers the input.** Edges are aligned outward to the source grid (a `1e-6` cell
  tolerance absorbs rounding of values such as `0.1 × 60`), then one more cell is added on
  every side for bilinear or slope sampling. An aligned 28° window is 1682 cells wide.
- **Poles.** Rows are cut at ±90°, with no padding beyond the pole; bounds past 90° are
  clipped. A window wholly beyond a pole is a `RangeError`.
- **Antimeridian.** Columns wrap. The returned west edge is in [−180, 180) and the east
  edge may exceed 180. Input longitudes may be written in any turn.
- **`bounds`** are the edges of the cells held, `[west, south, east, north]`.
- **`heights`/`spill`** are metres. `spill` is the restored level whichever way it is
  stored. They are the window's own copies; editing them never changes the cache.
- A span above `maxSpan` (default 28°, at most 180°) in either direction, a non-finite
  bound or `west ≥ east` is a `RangeError` before any request.

## Requests, memory and failure

| Bound | Option (default) |
| --- | --- |
| Downloads and inflations in flight, shared by windows and point requests | `concurrency` (4) |
| Windows assembled at once; the rest wait, and more than `maxWaitingWindows` are refused | `maxWindows` (2), `maxWaitingWindows` (8) |
| Decoded tiles kept | `cacheBytes` (96 MiB, LRU) |
| Encoded body of a file | `payload + payload/1024 + 1 KiB`; a larger `Content-Length` is refused before reading, a larger stream is cut off |
| Inflated size | exactly the manifest's payload bytes; more is a `ByteLimitError`, fewer a `HydroDataError` |
| Attempts and time | `attempts` (3), `retryDelayMs` (250, doubled), `attemptTimeoutMs` (30 s) |

- A window copies each tile into the output as it arrives and holds no list of tiles, so
  a window larger than the cache still assembles. The worst case at the defaults is the
  cache, the overview (about 9 MB), two windows (about 11 MB each) and four tiles in flight
  (about 3 MB each).
- Loads for one tile are shared and reference counted: a tile is aborted only when every
  caller has left. Aborting a window, or `dispose()`, aborts its downloads. After
  `dispose()` every call rejects with an `AbortError` and `sample` returns undefined.
- A transient failure (network error, 408, 425, 429, 5xx, a damaged or truncated body, a
  timeout) is retried. A 4xx, an oversized body, a wrong size or contradicting bytes is
  not. A failed window rejects as a whole. A partial window would claim data it lacks. No
  failure is remembered, so the call may simply be repeated. `clear()` empties the caches.
- Source files are checked for size and structure, not for a hash. Check
  `SHA256SUMS`, or the payload checksums in the manifest, at build or deploy time.

## Sampling

`sample(lon, lat)` is synchronous: the cell of a cached tile if the point's tile is
cached, otherwise the overview cell if the overview is loaded, otherwise `undefined`.
It returns `{height, spill, arcSeconds}`, with `arcSeconds` the spacing of the grid the
value comes from and `spill: Infinity` for a cell no ocean path reaches. A cell without
data gives `undefined`. `request(lon, lat)` loads the one tile that holds a point and
returns the same sample. Overview values are block medians, not measurements.

## Limits

- The grid must be global and square-celled (`width = 2 × height`). Regional packs need
  another reader.
- Heights and levels are metres on the manifest's vertical datum, a static model of a
  uniform level. Tides, surges, isostasy and ice-sheet change are not modelled. See the
  asset's own documentation for the data limits.
