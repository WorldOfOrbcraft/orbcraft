# 资源处理与交互测量

[当前指南 · 构建、站点与测量](guides/tools.md) · [手册](README.md)

先固定资源版本，再分别测量首屏和一次完整拖动。记录节流、缓存与视口。

**验收方法**　比较处理前后的传输量和解码成本，单独标出失败或缺失的运行。

## 相关入口

[`./site`](guides/tools.md#site) · [`./perf`](guides/tools.md#perf) · [`./perf/steps`](guides/tools.md#perf-steps)

<details>
<summary>历史资料 · Measuring and the asset pipeline (0.20.0, lib-tooling-0200)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

What the sites reported about `orbcraft-phone-perf`, `./perf` and their binary assets after adopting 0.17.0 (lib-backlog
#157, #163, #169, #176, #177), made general: one way to serve a build for every command, one description of interaction
steps for the smoke test and the phone measurement, one `--help` convention, and one pipeline for binary assets from
build to load. Branch `lib-tooling-0200` from `next` at e1c9717.

Checked against `next` first: `orbcraft-site perf` (0.18.0) already served a build by vercel.json, but
`orbcraft-phone-perf --dist` did not (sitekit-0190 "Not done"); `measurePages` had no interaction timing; no command
but `orbcraft-site` printed usage on request; `precompressAssets` always kept an uncompressed fallback copy and reported
no upload size; nothing in the library inflated stored-compressed assets (the gzip code in ./data/mvt is internal to
tiles). None of the five items was covered.

## #157 one way to serve a build

`serveBuild({dist, site, vercel, serve})` in ./perf, used by `orbcraft-phone-perf`:

- `--site [config]` loads site.config.mjs and serves its build as deployed (`siteServeConfig`: the committed vercel.json,
  or the configuration's rules for `deploy: false`), the way `orbcraft-site serve|smoke|perf` do;
- `--vercel file` applies that vercel.json to `--dist`;
- `--dist` alone looks beside the folder for a `site.config.*` whose output it is, then a `vercel.json` whose
  `outputDirectory` it is, and serves by it; otherwise it serves the folder itself, and the static server now knows the
  layout of `precompressAssets` (`/assets/x.js` → `assets-br/x.js` with `Content-Encoding: br` for a browser that accepts
  Brotli, else `assets-identity/x.js`; `precompressedCopy()` is exported);
- `--serve static|vercel|site` chooses instead of looking. The choice is printed to stderr.

The configuration is found and loaded by `loadSiteConfig`, `findSiteConfig`, `siteConfigFiles` and `siteOutputDir`, new
in ./site (`src/site/config.ts`); `orbcraft-site` uses the same functions, so the two commands cannot read a
configuration differently.

Evidence (`node tools/perf/tooling-0200.mjs --before <next> serve …`, the scripts and stylesheets index.html asks for):

| site build (read only) | 0.19 `--dist` | 0.20 `--dist` |
|---|---|---|
| lovecraft-atlas | 2 × 404 | 2 × 200 (by site.config.mjs) |
| scp-atlas | 2 × 404 | 2 × 200 (by site.config.mjs) |
| toril-atlas | 2 × 404 | 2 × 200 (by site.config.mjs) |
| lands-between-atlas | 2 × 404 | 2 × 200 (by site.config.mjs) |

## #163 interaction timings, with the smoke test's steps

New entry `./perf/steps` (`src/perf/steps.ts`): interaction steps as data — `tap {at}`, `drag {from, by, moves}`,
`wheel {at, deltaY, ticks}`, `select {select, value}`, `press {key}`, `click {selector}`, `wait {ms}` — or a function
`{run(page, context)}`; points are fractions of the map's box. `runInteractionStep`, `interactionStepName`,
`DEFAULT_INTERACTIONS` (a tap in the middle, a drag of 120,40 and a wheel turn of −400, mapInteraction's defaults).

- **./perf**: `measurePages({interactions})` (`true`, the steps, or `{map, steps, settleMs}`) times each step on each
  page after the mark and the settling, under the preset's throttling. In the page, a capture listener notes each input's
  `timeStamp` (pointer, mouse, wheel, key, input, change, touch) and a `requestAnimationFrame` followed by a message
  marks the end of the painted frame after it: the latency is input → end of next frame, the measure the sites wrote by
  hand. A frame loop gives the gaps between frames (dropped frames during a drag), a long-task observer the blocking
  time. A visit's `interactions` holds each step's spread (p50, p95, max); the row's holds the medians over runs
  (`latencyP95`, `latencyMax`, `frameGapP95`, `blockingMs`, `failed`). CLI: `--interact default|steps.json|<json>`,
  `--map selector`.
- **./site**: `mapInteraction({steps})` takes the same descriptions besides functions (each must change the map and keep
  the selection); its built-in drag, wheel and projection switch run through `runInteractionStep`. `perf.interactions`
  in site.config and `orbcraft-site perf --interact`; budgets `interaction` (latency p95) and `frameGap` (frame gap p95)
  per step, checked by `checkPerfBudgets`.
- Extension points: a step `{run}` of the site's own; `registerInteractionStep(kind, runner)` for a new kind any
  configuration may name (a pinch through `page.touchscreen`, say); `timeInteraction`, `startInteractionTiming` and
  `stopInteractionTiming` to time anything else.

Limits, said plainly: an input whose redraw a map defers to a `requestAnimationFrame` registered inside another one
(two frames later) is counted to the first frame; headless Chromium paints at its own pace after an idle spell (tens of
milliseconds for a wheel turn with nothing to draw), so compare numbers of one machine and preset, not against 16 ms.

Phone measurements (`mobile`, 3 runs, served by each site's site.config, home page, default steps on `canvas`):
see the table at the end.

## #176 `--help` on every command

`orbcraft-phone-perf`, `orbcraft-site`, `orbcraft-assets` and `orbcraft-compat`: `--help` or `-h` prints `Usage: <command>
…` to stdout and exits 0; an unknown flag prints the error and the usage to stderr and exits 2. `orbcraft-site <command>
--help` prints that command's line and the common flags. `orbcraft-phone-perf` rejects unknown flags (before, any
`--x y` was accepted silently) and exports `USAGE` and `parseArgs`. (`scripts/assets.mjs` and
`scripts/itowns-compat.mjs` were touched for this item only: four lines each.)

## #169 #177 binary assets from build to load

Two ways, one loader, and the choice written down:

1. **Transport compression** (a host with rewrites, Vercel): `precompressAssets` with `bin` among the extensions sends
   Brotli 11 with `Content-Encoding: br`, which the browser decodes. New: `gzipFallback: ['bin']` stores the
   `-identity` fallback gzip-compressed (level 9, checked to decode) instead of as built, and
   `vercelBrotliRoutes({gzipFallback})` / `vercelSiteConfig({gzipFallback})` send it with `Content-Encoding: gzip` (a
   header rule before the Brotli one; the later rule wins for Brotli clients, as routeVercel models Vercel). So the
   upload holds no uncompressed copy of those files (#177). `precompressSite` passes the configuration's
   `vercel.gzipFallback`. `lintVercelConfig({head})` (the `vercel-json` checker passes the files' first bytes) reports a
   gzip-stored fallback sent without the header and a header over a plain file. Every result now carries `upload`
   (bytes these files add to the upload) and each file `fallback`/`fallbackEncoding`; `uploadSize(dir)` (./site) totals
   a build by top folder; `orbcraft-site precompress` prints both and `orbcraft-site upload [--json]` prints the latter.
2. **Stored compression** (a host that sends `.bin` as it is): `storeCompressed()` in ./bundler, a Vite/Rollup/Rolldown
   plugin (build only) that stores matching emitted assets gzip-9 (`include`, default `/\.bin$/`; a file that does not
   save `minSaving`, default 2 %, or already starts as gzip is left alone; `files` lists what it did), and
   `compressStored(bytes)` for other pipelines. It replaces lands-between's `gzipBinaryAssets` (byte-identical output).
3. **The loader**, new entry `./data/bytes`: `fetchBytes(url, {encoding, fetch, init})` and `decodeStoredBytes(bytes)`
   return the bytes as built — inflated when stored (gzip recognised by `1f 8b 08`), passed through when plain (the dev
   server's files, or a transport-compressed file the browser already decoded). So the page's code is the same in dev,
   with stored compression and with transport compression. `encoding: 'gzip'` insists, `'none'` passes.
   `registerStoredDecoder({name, test, decode})` adds a format (zstd through WebAssembly, say) by its first bytes.

Recommendation: on Vercel prefer 1 (Brotli 11 is 10–18 % smaller than stored gzip-9 on the sites' `.bin`, below, and
needs no inflating on the page); use 2 on static hosts without rewrites. Do not combine them for the same file (Brotli
over gzip gains nothing).

Evidence:

| | before | after |
|---|---|---|
| scp-atlas upload (dist), its build rebuilt from the `-identity` copies in a scratch folder and precompressed as its site.config says | 3,037,746 B (`.bin` kept plain beside its Brotli copy) | 2,847,514 B with `gzipFallback: ['bin']` (−190,232 B, −6.3 %); precompression 1,336 → 1,385 ms |
| lands-between `.bin` (4 files) stored by its own plugin vs `storeCompressed()` | 2,279 / 5,865 / 12,469 / 7,342 B | identical bytes |
| lands-between decode, its `bytes()` vs `decodeStoredBytes` (Bun, median of 3 alternating rounds of 25) | 0.247 / 0.308 / 0.359 / 0.283 ms | 0.241 / 0.271 / 0.344 / 0.292 ms (same mechanism; noise) |
| lovecraft `.bin` (5 files) decode, its loader vs `decodeStoredBytes` | 1.488 / 0.282 / 0.216 / 4.395 / 1.723 ms | 1.553 / 0.303 / 0.219 / 4.253 / 1.763 ms |
| lovecraft `.bin` sizes: its stored gzip vs Brotli 11 transport | 475,079 B in all | 419,566 B (−11.7 %) |

(lands-between's `.bin` are not among its precompressed extensions, so `gzipFallback` changes nothing there: 573,271 B
both ways.)

## Sizes

`bun tools/perf/entry-sizes.mjs` on this branch and on `next` (built from `git archive next` in a scratch folder):
306 of 329 rows identical; the rows of other entries that differ do so by 1–3 bytes, from module paths of the scratch
build (`./src/…`), not code (`/bundler splitModules`, `/site routeVercel` identical in bytes). Changed and new:

| | before (B, gzip) | after (B, gzip) | why |
|---|---|---|---|
| `./site` (whole) | 48,005 / 18,357 | 52,513 / 19,903 | config loader, upload size, step runner, gzip-fallback lint, interaction budgets |
| `/site mapInteraction` | 3,297 / 1,532 | 4,717 / 2,064 | the step runner (descriptions, registry) |
| `/site routeVercel, lintVercelConfig` | 7,616 / 3,239 | 8,038 / 3,382 | the gzip-fallback check |
| `/site measureSite` | 7,647 / 3,322 | 8,167 / 3,476 | interaction budgets |
| `/site runSiteChecks` | 28,591 / 11,124 | 29,458 / 11,402 | the lint above, first-bytes reader |
| `/site routeVercel`, `runSmoke`, `checkNamesOnly` | | unchanged (±1 B) | |
| `./bundler` (whole) | 36,558 / 13,270 | 38,407 / 13,933 | storeCompressed, gzipFallback |
| `/bundler precompressAssets` | 2,288 / 1,180 | 2,818 / 1,389 | gzipFallback, upload |
| `/bundler vercelBrotliRoutes` | 876 / 518 | 1,043 / 556 | gzipFallback rule |
| `/bundler splitModules`, `firstScreenGuard`, `copySharedChunks` | | unchanged | |
| `./perf/steps` (new) | — | 4,348 / 1,894 | |
| `/perf/steps runInteractionStep` | — | 1,042 / 516 | without the in-page timing |
| `./data/bytes` (new), `/data/bytes fetchBytes` | — | 1,184 / 611, 941 / 501 | |
| `/bundler storeCompressed`, `/site uploadSize`, `/site loadSiteConfig` | — | 1,123 / 635, 612 / 395, 672 / 416 | |

./site and ./bundler run in Node (build and test time); no browser bundle grows. `tests/unit/shaking-0200-tooling.spec.mjs`
checks that the step runner is not in `runSmoke` or the budgets, the in-page timing only in `measureInteractions`, the
stored plugin not in the other plugins, the configuration loader and upload size not in the rules.

## Tests

`tests/unit/tooling-0200.spec.mjs` (12 tests): the precompressed layout served by `--dist` alone; site.config,
vercel.json and `--serve` chosen; `loadSiteConfig`; `--help`/`-h` and unknown flags of the four commands; `parseArgs`;
each step kind on a stand-in page; names, function steps, a registered kind, an unknown kind; medians over runs and
budgets; a real Chromium page whose drag handler takes 80 ms (latency p95 ≥ 80 ms, the wheel less), a missing map, and
mapInteraction with step descriptions; gzip fallback (files, upload, routes, lint both ways, served by serveVercel);
storeCompressed and fetchBytes (stored, plain, already gzip, incompressible, 404, a registered decoder).

## Not done

- A touch/pinch step (`page.touchscreen`); `registerInteractionStep` is where a site adds it.
- `gzipFallback` for the `'sibling'` layout (nginx/Caddy serve `.gz` beside files themselves; it throws there).
- A whole-build upload budget in `orbcraft-site check` (only reported: `upload`, `precompress`).
- #179 (wheel step per notch in the view) is a view feature, not tooling; the `wheel` step's `ticks` already sends one
  event per notch.

## What sites can delete

| Site | Can delete / change |
|---|---|
| lovecraft | the local script that serves both builds with serveVercel for `--url` → `orbcraft-phone-perf --dist dist` (or `--site`); its gzip `.bin` plugin and inflating loader → `storeCompressed()` + `fetchBytes`, or better `bin` in `extensions` (Brotli, −11.7 %) |
| toril | the page-specific interaction script → `perf: {interactions: true}` / `--interact default` with budgets; `--site` instead of serveVercel in a script |
| scp | `gzipFallback: ['bin']` in `vercel` of site.config (−190 KB upload); `orbcraft-site upload` for the size |
| lands-between | `gzipBinaryAssets` in vite.config.ts → `storeCompressed()` (same bytes); `bytes()` in src/map/atlas.ts → `fetchBytes` from `./data/bytes` |
| serina, nirn, teyvat, dune | interaction steps of mapInteraction may be written as descriptions and reused for `perf.interactions` |

## Phone measurements with interactions (#157, #163)

`RUNS=3 node tools/perf/tooling-0200.mjs perf D:/repo/lovecraft-atlas D:/repo/scp-atlas D:/repo/toril-atlas`
(2026-12-11, each site's build of that day served by `--dist` → its site.config.mjs, `mobile`, home page, default steps
on `canvas`; medians of 3; other agents were running on the machine, so read the numbers as orders of magnitude).
Before this branch none of the three could be measured with `--dist` (their scripts were 404).

| site | FCP / LCP / map-drawn ms | TBT ms | tap: latency p95 | drag 120,40: latency p95, frame gap p95, blocking | wheel −400: latency p95 |
|---|---|---|---|---|---|
| lovecraft | 1360 / 1360 / — (0 of 3: no `map-drawn` mark) | 3471 | 962 ms | 886 ms, 850 ms, 6784 ms | 1577 ms |
| scp | 1028 / 1028 / 3194 | 417 | 141 ms | 274 ms, 217 ms, 1368 ms | 419 ms |
| toril | 480 / 1520 / 1808 | 683 | 205 ms | 310 ms, 217 ms, 1503 ms | 465 ms |

lovecraft's page sets no `map-drawn` mark, so its steps ran 1.5 s after load while the map was still being built (its
TBT); pass its own mark with `--mark`, or add the mark, before comparing its interaction numbers.

</details>
