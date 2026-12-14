# lib-runtime 0.23.0: runtime infrastructure, one implementation each

Audit of 2026-12-14 (`.local/briefs/2026-12-14/dedup-findings.md`), groups 13 (src and tools side), 14, 15, 16, 17
and 18, plus the `ringArea` of `./data/mvt`. Every concept below now has one module; the others import it or are thin
aliases, listed with their removal date.

| Concept | The one module | Before |
| --- | --- | --- |
| Seeded random (mulberry32, LCG) | `src/core/random.ts` | 3 copies in src, 6 in tools/perf |
| Gzip test and inflation | `src/data/gzip.ts` | 6 magic tests (2-, 3- and 18-byte rules), 3 inflaters |
| Bounded gzip decoding | `decodeGzipBytes` in `src/data/stream.ts` (on `inflateStream`) | own stream set-up |
| Compressed size, checked compression | `src/bundler/size.ts` | 5 measurements (Brotli at quality 11 or at zlib's default), 3 round-trip checks |
| Precompressed layout (`-br`, `-identity`, `.br`/`.gz`) | `src/bundler/layout.ts` | 5 places |
| Local static server and content types | `src/site/serve.ts` (`serveSite` + routers) | 2 servers, 2 content-type tables |
| Median, quantile, blocking time | `src/perf/stats.ts` | 13 medians in tools/perf, 1 in phone-perf, 3 blocking-time sums |
| Worker protocol | `src/render/workerRpc.ts` (`WorkerRpc`, `serveWorkerRpc`, new `WorkerPool`) | 3 hand-written protocols; `WorkerRpc` had no user |

## Per group

**13, seeded random.** `core/random` exports `mulberry32`, `lcg`, and `mulberry32Next`/`mulberry32Value` for loops
that step the state inline (`content/kernel` midpoint split). `content/kernel` `mulberry32` is a re-export;
`geodesy/locate`, `three/stellarisGeometry`, `tools/perf/{library,content-fixtures,geometry-0190,labels-0190,render-0180}`
import it. Same sequences bit for bit (test over 6 seeds × 1000 draws). The tests and fixtures copies are the
interaction/test-doubles line's (group 19); `native/compute/raster.rs` keeps its LCG (the native line).
Removed: 44 lines, added 26 at the call sites (+37 for the module).

**14, gzip.** `data/gzip` holds `isGzip` (whole member: at least 18 bytes, `1f 8b 08`), `startsAsGzip` (a file head
of two or three bytes), `inflateStream` and `inflateBytes`. `./data/bytes` re-exports them as before and keeps the
stored-decoder registry (`registerStoredDecoder`) on top; `./data/verified` `isGzip` is now the same function;
`./data/stream` `decodeGzipBytes` and `readMaybeGzip`, `./data/mvt` `readMvt`/`decodeMvt`, `./site` lint and
`./bundler` `storeCompressed` use it. The inflater no longer copies the bytes into a Blob. `runtime/public/packs/solar/*`
static pages do not bundle the library and keep their own two lines (unchanged).

**15, sizes and layout.** `bundler/size`: `compressedSize`, `compressedSizes`, `compressSync`, `compressChecked(Sync)`,
`brotliOptions` — Brotli 11 with the size hint, gzip 9. `precompressAssets`, `storeCompressed`, `measureFirstScreen`
and tools/perf (`entry-sizes`, `chunk-modules`, `lazy-projections`, `tooling-0200`, `ui-0180`) use it.
`bundler/layout`: `precompressedPaths`, `precompressedPathOf`, `findPrecompressed`, `findSibling`, `acceptsEncoding`,
`BROTLI_SUFFIX`, `IDENTITY_SUFFIX`; used by `precompressAssets`, `vercelBrotliRoutes`, `vercelSiteConfig`,
`precompressState`, `brotliFolders`, `lintVercelConfig`, `measureFirstScreen`, `staticRouter` and orbcraft-phone-perf.
Both are exported from `./bundler`.

**16, static server.** `site/serve` is now one server, `serveSite({dir, route})`, and two routers: `vercelRouter(config)`
(what `serveVercel` was) and `staticRouter()` (orbcraft-phone-perf's former `serveStatic`: page fallback for paths
without an extension, `.br`/`.gz` beside a file, the precompressed layout, `no-store`, 403 for a path that climbs out).
`serveStatic(dir)` is exported from `./site`; orbcraft-phone-perf's `serveStatic` loads it from the built package.
One content-type table (`CONTENT_TYPES`, plus `contentTypeOf`).
The vite dev-server helper for `tests/browser/*.spec.ts` is the test-doubles line's (group 19).

**17, measurement.** `perf/stats`: `median`, `quantile`, `spread`, `blockingTime`; `./perf/steps` re-exports them and
uses them, orbcraft-phone-perf's `median` and TBT call them (loaded from `dist/perf-steps.js`), and the 13 tools/perf
medians import them. orbcraft-phone-perf's `visit` now also records CLS (largest session window, as `tools/perf/site.ts`
measured it); `tools/perf/site.ts` takes its throttling from phone-perf's `PRESETS` (`mobile` = `mobile-devtools`,
`desktop` = `desktop`) and its TBT from `blockingTime`. It keeps its own quiet-page wait and per-kind byte counts,
which `visit` does not have.

**18, Worker protocol.** `WorkerRpc` gains `listen: 'listener'` (leave the port's own handlers alone), `terminate: false`
(a port the caller owns), `notify()` (state without a reply) and per-call `terminateOnAbort`; `serveWorkerRpc` gains
`listen`, `serial` (one request at a time, in order), `notify`, `encodeReply` and `transfer(result, request)`.
New `WorkerPool` (exported from `./render/worker`): up to `size` reused workers (default hardwareConcurrency − 1,
1–4), queueing, idle release after 30 s, an aborted call ends only its own worker.
- `./raster` page and Worker sides run on `WorkerRpc`/`serveWorkerRpc` with the 0.16.0 wire format kept
  (`{t, id, ...}` both ways), so a page and a Worker built from different versions still agree.
- `TerrainEngine` sends grid, patch and layers as notifications and frames as calls; the worker serves them in order.
- `runSimulation` runs on a `WorkerPool` instead of a new Worker per job; `releaseSimulationWorkers()` ends them.

**mvt `ringArea`.** Left local with a TODO naming the planar module of the planar line (importing `content/kernel`
would pull the region kernel into `./data/mvt`). The local longitude wrap of `tilesInBounds` now calls
`core/angles` `wrapLongitude` (same formula).

**Regression guard.** `tools/check-duplicates.ts`, run by `bun run check`, fails when a rule's pattern (mulberry32 and
LCG constants, gzip magic, `new DecompressionStream`, `gzipSync`/`brotliCompressSync`, `+ '-br'`, sort-based medians,
a content-type table) appears outside its module. Extension point: add a rule to `RULES` (wrapLongitude, RAD, ...).

## Behaviour changes

| Change | Before | Now | Old behaviour / migration |
| --- | --- | --- | --- |
| `isGzip` of `./data/verified` | any body starting `1f 8b` | at least 18 bytes starting `1f 8b 08` (as `./data/bytes`) | a body that starts `1f 8b` but cannot be a gzip member is read as plain bytes; for the old test: `b[0] === 0x1f && b[1] === 0x8b` |
| `readMaybeGzip`, `readMvt`, `decodeMvt` | 2-byte test | strict test | same as above; such bytes failed to inflate before, now they are passed on (MVT then reports its own format error) |
| orbcraft-phone-perf `serveStatic` content types | `.js` `text/javascript`, no charset on CSS/JSON | the `./site` table: `application/javascript; charset=utf-8`, `text/css; charset=utf-8`, ... | browsers accept both; none |
| orbcraft-phone-perf `serveStatic` and `Accept-Encoding` | `/\bbr\b/` | `acceptsEncoding`: `br;q=0` refuses Brotli | none |
| orbcraft-phone-perf `median`, `serveStatic`, `precompressedCopy` | self-contained | need the built package beside the script (`dist/`), as `--site` already did | always present in the published package |
| `Visit.cls`, `PageMeasure.cls` | absent | CLS added | additive |
| tools/perf medians | upper middle (`n >> 1`) in most tools | lower middle (nearest rank), as phone-perf | numbers of even-sized samples may differ slightly from older reports |
| tools/perf Brotli sizes | some at zlib's default quality | Brotli 11 everywhere | `lazy-projections` Brotli columns are smaller than older reports |
| `runSimulation` | a Worker per job, terminated after | pooled Workers, kept 30 s idle | `releaseSimulationWorkers()` to end them at once |
| Terrain worker | messages handled as they arrived | in order: state sent before a frame is the state it draws | none |
| `./raster` `createMapRaster` | ignored Worker `error` events | a crash rejects the pending calls | none |
| `serveVercel` | — | answers unchanged (a climbing path still goes to the rules, as on Vercel) | — |

Aliases kept: `content/kernel` `mulberry32` (internal; remove when `content` stops re-exporting kernel internals),
orbcraft-phone-perf `precompressedCopy` (deprecated, remove in 0.25.0), `./data/bytes` and `./data/verified` `isGzip`
(public, permanent re-exports of one function), `tools/perf/content-fixtures` `random` (fixture name).

## Benchmarks

Windows 10, Bun 1.4.4, Playwright Chromium; other agents were running on the machine, so every comparison alternates
`next` (883bdac, built in a separate worktree) and this branch, and reports the median.

| What | Size | `next` | now | |
| --- | --- | --- | --- | --- |
| `runSimulation`, 20 sequential diffusion jobs (Chromium) | 64 × 32 | 213 ms | 35 ms | 6.1× |
| same | 512 × 256 | 448 ms | 208 ms | 2.2× |
| `decodeStoredBytes(…, {maximumBytes})` (Bun) | 8 MiB | 5.2–5.5 ms | 3.1–3.3 ms | 1.6× (gzip ISIZE sizes the output once) |
| same | 256 KiB | 0.16–0.18 ms | 0.12–0.13 ms | 1.3× |
| `inflateBytes` (Bun, no Blob copy) | 8 MiB | 3.1–4.1 ms | 2.8–3.4 ms | 1.1× |
| same | 4 KiB | 0.009 ms | 0.008 ms | noise |

Simulation: 5 rounds, each round a fresh page per side. Decoding: 7 rounds per run, three runs; the ranges are the
medians of the runs. Scripts: `.local/bench/bench-sim-browser.ts`, `.local/bench/bench-gzip.ts` (not committed).

## Entry sizes (`tools/perf/entry-sizes.ts`, minified / gzip bytes)

| Entry or probe | `next` | now | Why |
| --- | --- | --- | --- |
| `./simulation/worker` | 493 / 316 | 3976 / 1610 | `WorkerPool` + `WorkerRpc`: the price of warm workers (table above) |
| `./raster`, probe `createMapRaster` | 2004 / 1029 | 4104 / 1831 | `WorkerRpc` (crash handling, one protocol); the shaking test's limit is now 4500 |
| `./raster/worker` | 5927 / 2742 | 7544 / 3384 | `serveWorkerRpc` |
| `./render/worker` | 7797 / 2644 | 9856 / 3348 | `WorkerPool` and the new options |
| `./react` | 111527 / 48135 | 114139 / 49066 | `TerrainEngine` on `WorkerRpc` |
| `./simulation` | 298941 / 128666 | 302438 / 130129 | `runSimulation` pool |
| `./data/mvt` | 7044 / 2960 | 7359 / 3042 | `data/gzip` and `core/angles` |
| `./data/bytes` | 2816 / 1318 | 3177 / 1424 | re-exports of `startsAsGzip`, `inflateStream`; probe `fetchBytes` +46 B gzip |
| `./data/stream`, `./data/verified` | 6661 / 2554, 11027 / 4022 | 7037 / 2683, 11352 / 4138 | `data/gzip`, ISIZE hint |
| `./perf/steps` | 4413 / 1919 | 4792 / 2072 | `median`, `blockingTime` |
| `./bundler`, `./site` (Node) | 38407 / 13933, 52976 / 20080 | 40480 / 14618, 55666 / 20939 | `layout`, `size`, `serveSite`, `staticRouter` |

Every other entry is unchanged (343 rows compared); `.` (the main entry) did not change.
`WorkerRpc` was shrunk while unifying (one event dispatcher, `terminateOnAbort` inside `call` rather than a pool-side
timer): `createMapRaster` went from 4596 to 4238 B in the iteration before the final build.

## Not done, and why

- **Archiving the versioned tools/perf scripts** (`*-0180`, `*-0190`, `*-0200`): `docs/*.md` link to them by path and
  are outside this line; their shared parts (median, generators, sizes) are now imports. Move them at release.
- **tests and fixtures copies** of mulberry32/LCG/median/blocking time and `tests/browser/server.ts`: the
  test-doubles line (groups 13 tests side, 19); `check-duplicates` rules already cover src, tools and runtime/scripts
  and can extend to tests then.
- **mvt `ringArea` on the planar module**: waits for the planar line; TODO in place.
- **`raster.rs` LCG**: native line.
- **A WASM or multi-threaded path** for these modules: none of them is compute-bound in a way WASM helps (gzip is the
  platform's native `DecompressionStream`; the worker channels move data). The Worker pool is the parallel path, with
  a single-worker fallback (`size: 1`) and none needed without Workers (`create` returns null).
- **Upstream**: no dependency bug or bottleneck found on these paths.

## Sites

Code a site can delete once on 0.23.0: its own gzip magic tests and `DecompressionStream` loaders (`fetchBytes`,
`decodeStoredBytes`, `inflateBytes` of `./data/bytes`); its own static servers for measurement (`serveStatic` or
`serveVercel` of `./site`, or a custom router with `serveSite`); its own median helpers (`median` of `./perf/steps`);
its own Worker request/response plumbing (`WorkerRpc`, `serveWorkerRpc`, `WorkerPool` of `./render/worker`).
