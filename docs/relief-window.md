# Relief windows

`src/data/reliefWindow.ts` composes a small elevation window from tiled,
range-addressable GeoTIFF/COG layers. It is generic: the caller supplies
layers, URLs, attributions and datums. The built-in COG reader handles
uncompressed, Deflate, LZW and PackBits images. Unsupported encodings or
missing georeferencing can invoke the optional `geotiff` peer. Both paths
share the same `HttpRangeReader` and `ByteCache` from `./cache`.

```ts
import {createReliefWindow, gridTiles, revealRangeHeaders} from '@dajiaohuang/orbcraft/data/relief-window'

const window = createReliefWindow({layers: [seaFloor, land]})   // base first, top last
const {values, sourceIndex, sources, layers, arcSeconds, datum, missing, failures} =
  await window.load([west, south, east, north], width, height, signal)
```

## Output contract

- `values` is a north-up, row-major grid of `width × height` cells. Each
  value is sampled at its cell centre,
  `lon = west + (x + 0.5)(east − west)/width` and
  `lat = north − (y + 0.5)(north − south)/height`, in metres. NaN marks a
  missing value.
- Each cell takes the source sample that contains its centre. The window does
  no interpolation. When cells are finer than the source spacing, adjacent cells
  repeat one sample, and the source has `repeated: true`.
- By default a layer reads the coarsest overview whose spacing still resolves the
  cells. Overview samples are aggregates rather than measurements, so their source
  has `overview: true`, and `arcSeconds` reports the spacing of the level that was
  read. To read only full-resolution samples, set `overviews: false` on the layer.
- `sourceIndex` gives the index in `sources` for each cell, or `RELIEF_MISSING`
  (255) where the cell is missing. `layers` lists the per-source datum, the
  `[lon, lat]` arc-seconds, the flags and the cell count. `arcSeconds` is the
  coarsest latitude spacing among the sources used. `datum` lists the distinct
  datums, joined with `; `.
- Bounds must satisfy `west < east`, `south < north` and lie within ±90°.
  `east` may exceed 180, and any whole turn of longitude is accepted. By default,
  a window spans at most 3° on each axis and has at most 1024 cells on each side.
  Set `maxSpan` and `maxSize` to change these limits.
- Input rasters are never modified. The window copies source samples without
  changing their precision.

## Layers and degradation

`ReliefLayer.tiles(bounds)` maps a canonical box within [−180, 180] to tiles.
`gridTiles(size, url)` covers regular grids. Each tile owns the half-open area
`[west, east) × [south, north)`, and the raster's own georeference places its
samples. The window handles both PixelIsArea and PixelIsPoint rasters.

- A 404 or 410 response means the tile is absent. The window remembers this
  until `clear()` and does not report it as a failure.
- Any other error, or a read slower than `tileTimeoutMs`, appears in
  `failures`.
- In both cases, `fallback` is read for that tile's area. If no fallback
  provides a value, the cell is NaN. An offline load returns an empty window
  and lists the failures, and does not throw. Aborting through the signal
  throws.
- Layers are composited from base to top. A top-layer sample replaces the value
  below unless `accept(value, below)` returns false.

`revealRangeHeaders(fetch)` handles servers that grant
`Access-Control-Allow-Origin` for ranges but do not expose `Content-Range`.
The wrapper makes one HEAD request per URL. Content-Length is a CORS-safelisted
header, so it can read the total size. It then rebuilds `Content-Range` for
206 replies. Because such servers also hide `ETag`, give these layers a fixed
`range.version`.

## Cancellation and shared reads

Several loads may need the same tile at once, for example when a view zooms
twice and the controller cancels the stale levels. Each tile keeps one open
raster handle. Its bytes come from the window's range cache rather than from
geotiff's `BlockedSource`.

- Reads shorter than `blockSize` (default 64 KiB), such as headers and offset
  tables, share aligned chunks. Longer reads, such as tiles and strips, fetch
  their exact range. Each transfer is a reference-counted `ByteCache` load, so
  aborting one load cancels a transfer only when no other load still waits for
  it. The loads that remain receive the same bytes and report no failure.
- Every rejection reaches a caller. geotiff's `BlockedSource` binds a shared
  block to the first reader's signal and treats only its own `AbortError` class
  as an abort. When a load was cancelled, it left that load's blocks queued for
  the next reader's request, and nobody awaited those blocks. If the next load
  was cancelled as well, each such block surfaced as an unhandled
  `AbortError: signal is aborted without reason`. The Earth site saw this when
  two zoom levels were skipped with a warm cache.
- `revealRangeHeaders` sends one HEAD per URL that no single reader's signal
  cancels. A reader that aborts stops waiting at once.
- `cacheBytes` bounds all fetched bytes, and `blockCacheSize` is ignored. A
  layer without `range.version` keeps its bytes per open handle, as geotiff's
  block cache did. Give a fixed `range.version` to share them across handles.
- Cost: adjacent tiles are no longer merged into one HTTP request. In the live
  Chromium run, phases issued a few more range requests (for example 33 → 40
  while zooming twice). Stale transfers are now actually cancelled. Before, they
  usually ran to completion.

Regression: `tests/unit/relief-window.spec.ts` (warm handle, one cancelled
load sharing rows with a kept one, a second cancelled load, chunk and exact
read paths, shared HEAD). The real-browser comparison lives in
`.local/relief-abort/`, which is not committed.
