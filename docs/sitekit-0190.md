# 发布前的站点检查

[当前指南 · 构建、站点与测量](guides/tools.md) · [手册](README.md)

核对托管规则、缓存头、压缩副本与实际上传清单。

**验收方法**　在相同目录执行冒烟与体积检查，确认报告对应即将交付的产物。

## 相关入口

[`./site`](guides/tools.md#site) · [`./bundler`](guides/tools.md#bundler)

<details>
<summary>历史资料 · The site kit, completed (0.19.0, lib-sitekit-0190)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

What the sites reported about `./site`, `orbcraft-site`, `orbcraft-phone-perf` and `./bundler` after adopting 0.17.0
(lib-backlog #120, #121, #124, #128, #132, #134, #138, #143, #146, #147), made general: one option or one check each,
with an extension point, rather than a fix for the site that asked. Branch `lib-sitekit-0190` from `next` at 72473b7.

Checked against `next` first: 0.18.0 (lib-ui-0180) added `orbcraft-site size` (first-screen budget, `measureFirstScreen`)
and `orbcraft-site perf` (`measureSite`, serving by vercel.json) — the first-screen budget and "phone measurement
through the deployed rules" asked by dune, teyvat, serina, nirn and hyborian are covered there and not redone here;
`routeVercel` models `cleanUrls`/`trailingSlash` since 0.18.0. None of the ten items below was covered.

## Smoke

- **#120 the canvas check waits for the first frame.** `canvas` polls the canvas (every 100 ms, up to the page's time
  limit) until it shows `minColours` colours, instead of reading it once after load; and it first waits for the page's
  first-frame mark — `canvas.mark`, else the route's `mark` (already waited for by the mark check), else the smoke
  test's new `mark` option (`smoke: {mark: 'map-drawn'}`, what `afterFirstPaint({mark})` waits for). A route that draws
  after its data loads no longer needs `mark` beside `canvas: true`. Cost: a blank canvas now fails after the time
  limit instead of at once.
- **#146 when the screenshot is taken.** `SmokeRoute.screenshot` / `SmokeOptions.screenshotAt`: `ready` (after the
  checks that wait or read, before anything that interacts and before `act`: the route's fixed view), `end` (the
  default, as before), `both` (`<viewport>-<name>.png` and `-end.png`), `false`. A `SmokeCheck` that changes the page
  says `interacts: true` and runs after the `ready` shot. `SmokePageResult.screenshots` lists every file.
- **#128 `mapInteraction(options)`**, a `SmokeCheck` (`interacts: true`): taps at fractions of the map, each compared
  with what the browser hits (`hit: 'svg-title'`, the default for SVG maps: the `<title>` of the shape under the point;
  or a function; a canvas map, which the browser cannot hit-test, only has to select something); a drag and a wheel
  turn that must change the map and keep the selection; each value of a projection `<select>` must redraw. A change is
  seen by a fingerprint: sampled pixels of the canvas (through a 2D copy, so WebGL too) or the SVG's markup. Extension
  points: `hit`, `steps` (the site's own steps, given `fingerprint()`, `selected()`, `settle()` and the box). It
  replaces the 30–50-line interaction checks of serina, nirn, teyvat and dune's configs.

## Check

- **#124 the build's own inputs.** `checkVercelIgnore` follows the build: `buildCommand` (default the package's
  `vercel-build` or `build` script), `installCommand`, and the package scripts they run (`bun run x`, `npm run x`,
  `pnpm x`; at most 8 deep). Each argument that is a file of the site (`bun scripts/build-content.ts`) is needed, and so
  is the site configuration when a command runs `orbcraft-site` (the build's `orbcraft-site precompress` reads it).
  `buildInputs(root, commands)` is exported; `buildCommand: false` turns it off. The `vercelignore` checker passes the
  configuration's `buildCommand`, `installCommand` and its file (`configFile`, set by `orbcraft-site`).
- **#143 a build not yet precompressed.** `lintVercelConfig` finds the precompressed folders (option `precompressed`,
  default those whose `-br` copies a rewrite serves: `brotliFolders(config)`) and their state
  (`precompressState(files, folders)`: `precompressed`, `plain`, `partial`, `absent`). A `plain` folder is one
  warning — "run orbcraft-site precompress" — and its files are linted for everything but their encoding (cache headers
  still); `check` passes after a plain `build`. A `partial` folder (files both moved and not) is an error. Before, the
  same build was an error per folder ("N files: sent with Content-Encoding: br but not compressed").
- **#138 names-only over the build**, a built-in checker: `namesOnly: true` (or options) in site.config. It reads the
  built output — every JSON file; `-identity` copies stand for their folder, `-br` copies are skipped — and applies
  ./content/model's `textPolicyProblems` to each content pack (the pack's own `textPolicy`, else names-only) and
  forbidden fields (`summary`, `body`) to any other JSON (search indexes, chunk tables). `scripts: true` also reads the
  built scripts for those fields written with text (content bundled into a chunk; off by default, since `body:` has
  other uses). Extension points: `audit` (per file), `fields`, `isPack`, `dirs`, `skip`. `namesOnlyAudit` and
  `checkNamesOnly` are exported; `forbiddenFields` moved to this module (still exported by `./site`). The checker loads
  the module with `import()` only when configured.
- **#147 sites never deployed.** `deploy: false` in site.config: the hosting rules stay in the configuration;
  `orbcraft-site vercel` writes nothing (`--write` writes anyway); the `vercel-json` checker lints the configuration's
  rules against the build and requires no file (one left beside it is a warning when it differs); `.vercelignore` is
  checked only when `vercelignore` is configured; `serve`, `smoke` and `perf` use `siteServeConfig(config)` — the
  configuration when not deployed or without vercel.json, else the committed vercel.json as deployed.

## ./perf

- **#121 a crashed page.** Each visit races the page's `crash` and the browser's `disconnected` events: a crashed page
  fails at once instead of waiting out every time limit (dune: about 400 s). `measurePages` records a failed run as a
  sample `{error}`, calls `onFailure`, starts the browser again when it launched it and the browser went away (a browser
  passed in is not replaced), and goes on with the other runs and pages. Rows carry `failed`; medians are of the runs
  that finished. `orbcraft-phone-perf` prints each failure and exits 1 when any sample failed; `checkPerfBudgets`
  (`orbcraft-site perf`) reports some failed runs as a warning, all as an error, and asks the mark of the runs that
  finished only.
- **#134 page paths under Git Bash.** `pagePaths(value)`: pages may be written without their slash (`--pages
  map,about`; an empty item is `/`) or as `--pages=/map`; a path MSYS rewrote (`/map` → `C:/Program Files/Git/map`,
  `/,/map` → `C:/Program Files/Git/,/map`) is turned back, the MSYS root taken from `EXEPATH` or found as a `Git`,
  `msys64`, `msys32` or `cygwin64` folder; another drive path is an error that says to drop the slash or set
  `MSYS_NO_PATHCONV=1`. `orbcraft-site perf --pages` uses it too.
- **Several sites measured at once.** Every server listens on a free port (port 0) and every launch is a new browser
  profile, so concurrent runs do not share either. `browserPid(browser)` gives the id of a browser `launchBrowser`
  started: a script that must end it calls `killProcessTree(browserPid(browser))` — never a kill by command line
  (`chrome`, `bun`, `serve.ts`), which would end other sites' runs:

  ```js
  import {launchBrowser, browserPid, closeBrowser, measurePages} from '@dajiaohuang/orbcraft/perf'
  import {serveVercel} from '@dajiaohuang/orbcraft/site'
  const served = await serveVercel({dir: 'dist', config})        // a free port of its own
  const browser = await launchBrowser()                            // a profile of its own
  console.log('browser', browserPid(browser))                      // the one process this run may end
  try { console.log(await measurePages({origin: served.origin, pages: ['/'], browser})) }
  finally { await closeBrowser(browser); await served.close() }    // ends its own tree if Chrome hangs
  ```

## ./bundler: route preloads (#132)

`routePreload({routes})`, a Vite plugin (build only): an inline script prepended to index.html's head that, for the
first route whose path matches `location.pathname`, adds `modulepreload` links for the route's chunks and what they
import (not the entry and its static imports, which load anyway), `preload as=style` for their stylesheets and
`preload as=fetch` (`crossOrigin`, default `anonymous` as fetch() uses) for its data. A route names chunks by chunk
name (`MapPage`), by a pattern of the module id, or by a function; data by URL or by a pattern of emitted assets
(`/\.bin$/`). A path matches itself and the paths below it (`/names` → `/names/x`, not `/namesake`), `exact` only
itself, or a RegExp. The table is also written to `.vite/route-preload.json`, which `measureFirstScreen({route: '/'})`
(`firstScreen.route` in site.config) reads, so the first-screen budget counts what the route starts. Extension points:
`transform(rows)`, `routePreloadTable(bundle, options)` and `routePreloadScript(rows)` for other bundlers. It replaces
teyvat's `routePreload()` in vite.config.ts (about 40 lines) and the table parsing of its first-screen-size.ts.

```ts
plugins: [routePreload({routes: [
  {path: '/', chunks: ['MapPage'], data: [/\.bin$/, '/content/outline.json']},
  {path: '/realms', chunks: ['RealmsPage']}, {path: '/names', chunks: ['NamesPage']}, {path: '/about', chunks: ['AboutPage']},
]})]
```

## Measured on three sites (read only)

`bun tools/perf/sitekit-0190.mjs D:/repo/dune-atlas D:/repo/nirn-atlas D:/repo/teyvat-atlas` (2026-12-11, their builds
of that evening, each site's own site.config.mjs; nothing written into the sites). "Before" is the site's installed
0.17.0 `orbcraft-site` as a process (so its time includes starting Node, ~50–70 ms); "after" is this checkout's
./site in one process. Check times are medians of 3; perf is two alternating rounds of 3 runs (`mobile`, home page,
served by vercel.json); other agents were running on the machine, so perf is read as "same", not to the millisecond.

| | dune | nirn | teyvat |
|---|---|---|---|
| check, 0.17.0 CLI | 77 ms, ok, 0 issues | 76 ms, ok, 0 issues | 55 ms, ok, 0 issues |
| check, 0.19.0 in process | 2 ms, ok, 0 issues | 5 ms, ok, 0 issues | 1 ms, ok, 0 issues |
| check with `deploy: false, namesOnly: true` | 2 ms, ok (vercel-json from the configuration, no .vercelignore) | 5 ms, ok | 3 ms, ok |
| names-only over the build | 2 JSON files, 0 findings, 2 ms | 17 files (outline and chunks), 0 findings, 5 ms | 2 files, 0 findings, 2 ms |
| smoke, 0.17.0 CLI | 16 loads, 0 problems, 21.9 s | 14 loads, 0 problems, 19.3 s | 18 loads, 0 problems, 21.1 s |
| smoke, 0.19.0 | 16 loads, 0 problems, 22.0 s, browser closed by itself | 14, 0, 18.6 s, closed | 18, 0, 20.7 s, closed |
| ./perf `next` (FCP / map-drawn / TBT, ms) | 492 / 1931 / 432; 488 / 1908 / 395 | 440 / 1758 / 743; 448 / 1780 / 740 | 496 / 1620 / 835; 484 / 1618 / 875 |
| ./perf 0.19.0 | 496 / 1938 / 421; 488 / 1918 / 415 | 444 / 1766 / 738; 440 / 1755 / 734 | 480 / 1604 / 869; 496 / 1623 / 854 |
| ./perf failed samples | 0 | 0 | 0 |

The sites pass as before (the existing configurations need no change: the new behaviour is opt-in or only adds
waiting); smoke time is unchanged within noise (the canvas checks there already had a mark, so they waited as
before); ./perf measures the same with the crash handling in place (the crash path is shown by the tests: with a stand-in
browser, six visits, two of them crashing and four failing on a closed browser, take under 5 s in all, instead of the visit's limit of 2 × timeout + settle, 121.5 s by default, per run).
dune and nirn already guard their source packs with a `names-only` contentGuard (a site checker of that name replaces the
built-in one, so the `namesOnly: true` row ran theirs for those two); the built-in one, run directly over the build
(the names-only row), finds nothing either.

## Sizes and modularity

`tools/perf/entry-sizes.mjs` against 72473b7: 254 of the 266 earlier rows unchanged to the byte, every browser entry among them.
Changed (gzip, Node entries):

| Row | Before | After | Why |
|---|---:|---:|---|
| `./bundler` (all) | 12,352 | 13,270 | `routePreload` (+918) |
| `./site` (all) | 13,763 | 18,357 | the new modules: names (with ./content/model's text policy), interact, build inputs, precompress state |
| `/site routeVercel, lintVercelConfig` | 2,818 | 3,239 | `precompressState` in the lint (#143) |
| `/site runSmoke` | 4,359 | 4,647 | waiting canvas check, screenshot phases |
| `/site runSiteChecks` | 7,979 | 11,124 | `buildInputs` (#124), the lint's state, and the names-only checker: loaded with `import()` when configured, but a bundler without code splitting (this probe's Bun.build) inlines it |
| `/site measureFirstScreen` | 1,946 | 2,109 | `route` |
| `/site measureSite` | 3,240 | 3,322 | failed runs |
| `/site routeVercel` | 1,539 | 1,537 | minifier noise; the other ±1 B rows likewise |

New probes: `/site mapInteraction` 1,532 B, `/site checkNamesOnly` 2,094 B, `/site precompressState` 270 B, `/bundler routePreload` 1,215 B
(`tests/unit/shaking-0190-site.spec.mjs`): runSmoke, routeVercel and measureFirstScreen take neither the interaction
check nor the names-only rule; the other ./bundler plugins take nothing of routePreload. The inline script is 344
bytes plus the table. ./site stays Node only; no new dependency.

## Tests

`tests/unit/site-0190.spec.mjs` (16 tests): precompress states and the lint of a plain and a partial build; build
inputs and a `*`-then-allow .vercelignore missing site.config.mjs; `deploy: false` (checks, a stale vercel.json,
serving rules, `orbcraft-site vercel` writing nothing); names-only over a build (pack policy, other JSON, `-identity`
and `-br`, scripts, no build); `pagePaths`; crashed and disconnected visits with a stand-in browser (failed samples, no
wait, the rest measured) and a real renderer crash (`chrome://crash`) in Chromium; the route preload table, the
script run in a VM, and a real Vite build (inline script, table file, the first-screen budget of a route); in headless
Chromium a canvas drawn 1.2 s late without a mark, a marked canvas, `ready`/`both` screenshots around an interacting
check, `mapInteraction` on a working and a broken SVG map, a wrong pick and a projection that does not redraw, and a
blank canvas failing after its limit. `tests/unit/site-0170.spec.mjs`: the unprecompressed-build test now expects the
one warning.

## Not done

- Relaunching a browser that `measurePages` started after it went away is not covered by a test (a stand-in browser is
  passed in, which is never replaced); the path is four lines.
- `mapInteraction` on touch (taps and pinch through `page.touchscreen`): it drives the mouse, which phone viewports
  with `hasTouch` also accept as pointer events.
- `routePreload` writes its script through Vite's `transformIndexHtml`; Rollup or Rolldown without Vite get the table
  file only (or call `routePreloadScript` themselves).
- `orbcraft-phone-perf --dist` still serves `.br` beside files, not the `-br` folders; `orbcraft-site perf` (0.18.0)
  serves by vercel.json and is the way for precompressed builds.

## What sites can delete

| Site | Can delete / change |
|---|---|
| dune | `mark: 'map-drawn'` beside `canvas: true` only to make the canvas wait (keep it if the mark itself is tested); the names-only `contentGuard` → `namesOnly: true`; vercel.json → `deploy: false`; `scripts/perf/measure.ts` → `orbcraft-phone-perf` / `orbcraft-site perf` (crashes recorded) |
| nirn | the interaction route's 20-line `act` → `mapInteraction`; the duplicate interaction route → `screenshot: 'ready'`; the names-only `contentGuard` → `namesOnly`; vercel.json → `deploy: false` |
| teyvat | `routePreload()` in vite.config.ts → `routePreload` of ./bundler; scripts/first-screen-size.ts → `orbcraft-site size` with `firstScreen: {route: '/'}`; vercel.json → `deploy: false`; `MSYS_NO_PATHCONV=1` in perf scripts |
| serina | the 45-line `interaction` check → `mapInteraction({map: '.map-host', selection: '.info h2', …})`; site.config.mjs in .vercelignore is now checked |
| rune-world, snaiad | the names-only `contentGuard` → `namesOnly: true` (snaiad: `namesOnly: {dirs: ['/data']}`) |
| snaiad and every site that runs `check` after a plain build | nothing to delete: `check` passes with a warning until `precompress` |
| other never-deployed map-only sites (lands-between, paradox, glorantha, westeros, sagan4, orions-arm …) | vercel.json → `deploy: false` |

</details>
