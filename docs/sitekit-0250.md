# Site tools and measurement (0.25.0, lib-sitekit-0250)

The site-tool needs left after the 0.24 site round: screenshot baselines, stages of a site's own in the phone
measurement, on-the-fly compression in `orbcraft-phone-perf`, and precompression without a site configuration. Each
item says which site asked, what the library now offers and what the site can delete. Usages that 0.24's line
document left unclear are written out at the end, so that sites can close those needs.

## New

### Screenshot baselines in the smoke test (open-worlds #6, homo)

`runSmoke({baseline: {dir, threshold?, maxRatio?, update?, diffs?, mask?, ignoreAlpha?}})` compares each route's
fixed view with `<dir>/<viewport>-<name>.png`:

- The view is taken at the ready point: after the checks that wait or read (`mark`, `selector`, `text`, `canvas`),
  before the checks that interact and before `act`, with animations stopped and the caret hidden; `mask` selectors
  are painted over (a clock, a random tip). With `screenshotAt: 'ready' | 'both'` and `screenshots`, the route's
  ready screenshot is that same shot.
- A pixel differs when one of its channels moved by more than `threshold` (0–255, default 24); the view fails when
  more than `maxRatio` of its pixels differ (default 0.002). A view of another size fails.
- `update`: `'missing'` (the default) stores a view that has no baseline yet and reports it as `created`; `true`
  replaces every baseline (after a change that is meant: `updated`); `false` makes a missing baseline a problem.
- A view that differs writes a picture of the difference (the baseline in grey, the pixels that differ in red) to
  `diffs` (default `<dir>/diff`; `false` for none) and the problem names it.
- Per route: `baseline: false` leaves it out, `baseline: {threshold, maxRatio, mask, ignoreAlpha}` overrides.
- The report gains `pages[i].baseline` (`{status, path, diff?, diffPath?}`) and `baselines` (views by status:
  `match`, `differs`, `size`, `created`, `updated`).
- CLI: `orbcraft-site smoke --baseline [dir]` (default `smoke.baseline.dir` of site.config, else `.local/baseline`,
  relative to the configuration), `--update-baseline`. Each page line says how it compared; a summary line follows.

The comparison is available apart for scripts of a site's own (`./site`): `decodePng(bytes)` (8- and 16-bit grey,
RGB, palette with `tRNS`, grey-alpha and RGBA, not interlaced: what browsers write), `compareImages(actual, expected,
options)`, `diffImage(expected, diff)`, `encodePng(image)` (`./production`'s PNG writer, the one encoder),
`compareWithBaseline(png, path, options)` and `baselineProblem(result)`.

```js
// open-worlds site.config.mjs: the eight fixed views of its upgrade check, one command
smoke: {routes: [...], viewports: {desktop: {width: 1280, height: 860}}, context: {locale: 'zh-CN'},
  baseline: {dir: '.local/baseline', threshold: 24, maxRatio: 0.002}}
// orbcraft-site smoke --baseline              (first run stores, later runs compare)
// orbcraft-site smoke --baseline --update-baseline   (after a change that is meant)
```

A site with its own server (homo's fixture server) passes `serve: dir => startFixtureServer(dir)` (0.24.0) with the
same `baseline`.

### Stages of the site's own (azeroth)

`./perf/steps` gains stages: a moment of the page timed on the page's clock.

- `StageUntil`: a `performance.mark` (a string is one, or `{mark}`), `{selector}` (an element that is visible) or
  `{resource}` (a response whose URL contains the text; its `responseEnd`, which Chromium records once the page has
  read the body). A list ends at the first that happens. Marks and responses count from the stage's start on.
- `PerfStage {name, until, from?, timeoutMs?}`: from the navigation (default) or a `from` mark to `until`.
  `measureStages(page, stages)` → `StageTiming[]` (`ms` or null, `by`, `error`). `waitForStage(page, until, {since,
  timeoutMs})` is the wait under it; `stageUntilName(until)` names a condition.
- Any interaction step may carry `until` (and `untilTimeoutMs`, default 20000): the step's timing then runs on until
  that stage, and `InteractionTiming.untilMs` is the time from the end of the step's input to it (`untilBy` says which
  condition). The frames and long tasks of the wait count in the step's frame gaps and blocking time: azeroth's
  "stop to close-up drawn". A stage that does not come is the step's `error`.
- `measurePages({stages})` (and `orbcraft-phone-perf --stages <json | file>`) times the stages on each visit after
  the first-frame mark; rows gain `stages: {name: {ms, reached}}` (the median over the runs that reached it) and
  samples `stages: {name: ms | null}`; `interactionMedians` gives `untilMs`. `stageMedians(samples, stages)` and
  `stagesArg(value)` are exported.
- `./site` `measureSite({stages})` and `perf.stages` in site.config (`orbcraft-site perf --stages`): printed per
  page; a stage reached in some runs is a warning, one never reached an error. No limit is set on a stage's time
  (budgets are not blocking this round; no new millisecond limit is added).

```ts
// azeroth scripts/perf/browser.ts's close-up phase, as data (the zoom button's selector stands for the site's own):
perf: {pages: ['/map?place=elwynn-forest&phase=latest&level=areas&frame=surface'], interactions: {map: '.map-input', steps: [
  ...Array.from({length: 5}, () => ({kind: 'click', selector: 'button[aria-label="Zoom in"]'})),
  {kind: 'click', selector: 'button[aria-label="Zoom in"]', name: 'zoom to close-up',
    until: [{selector: '.map-stage[data-detail="close"]'}, {resource: '/content/detail/'}]},
  {kind: 'drag', by: {dx: 160, dy: 90}, name: 'detail drag'}]},
  stages: [{name: 'interactive', until: {selector: '.zone-hit'}}]}
```

### `orbcraft-phone-perf --compress [quality]` (0.24 "not done")

`--compress` (3 without a value, what Vercel's CDN sends; 0–11) compresses on the fly what the build does not store
compressed, with every way of serving (`--dist`, `--site`, `--vercel`, `--serve`); a precompressed copy is still sent
as stored. `serveBuild({compress})` and `serveStatic(dir, {compress})` take it (a quality, or ./site's
`{br, gzip, types}`); `compressArg(value)` parses the flag.

### Precompression without a configuration (solar)

`orbcraft-site precompress --dir <folder> [--extensions js,css] [--others keep|error] [--gzip-fallback bin]
[--quality 11]` is `precompressAssets` on one folder, for a site that writes its own vercel.json: the folder moves to
`<folder>-br` (Brotli 11, checked to decode to the built bytes) and `<folder>-identity` (as built), the layout solar's
script writes. `--others error` fails before writing when the folder holds a file it would not compress (solar's
"assets holds only scripts and stylesheets").

```json
// solar vercel.json: "buildCommand": "node scripts/build-hosted-app.mjs && orbcraft-site precompress --dir dist/assets --extensions js,css --others error"
```

The cache without `immutable` is the existing `cacheControl` (0.24.0), in whichever form solar adopts:
`vercelBrotliRoutes({path: '/assets', extensions: ['js', 'css'], cacheControl: 'public, max-age=0, must-revalidate'})`
for a hand-written vercel.json, or `vercel: {precompressed: [{path: '/assets', cacheControl: 'public, max-age=0,
must-revalidate'}], extensions: ['js', 'css'], others: 'error'}` in a site.config (`hashed: false` gives `no-cache`).
The library's rules rewrite only the listed extensions (`/assets/:file(.+\.(?:js|css))`); with `others: 'error'`
nothing else is in the folder, so they serve what solar's `/assets/:file*` serves.

## Usages the 0.24 document left unclear

- **Interaction steps are data, not Playwright scripts** (warhammer, stellaris, arda, toril): the steps of
  `./perf/steps` (`tap`, `drag`, `wheel`, `select`, `press`, `click`, `wait`, the touch steps, `{run(page, context)}`)
  drive both `mapInteraction` in the smoke test (which asks that each step changes the map) and the phone measurement
  (`perf.interactions`, `orbcraft-phone-perf --interact steps.json`). A site's own kind is
  `registerInteractionStep(kind, runner)`; 0.25 adds `until` for a step that ends in a stage of the site's own.
- **`orbcraft-phone-perf --site`** (toril #8, megacity): reads site.config and serves its build as deployed; with
  `perf.interactions` in the configuration, `orbcraft-site perf` times the steps on each page. Both are opt-in
  replacements of `orbcraft-phone-perf --dist` / `--url`; nothing has to change for a site that measures that way.
- **`--pages` under Git Bash** (teyvat #6): `/,/names` arrives as `C:/Program Files/Git/,/names` and is turned back
  into `/` and `/names` (`pagePaths`, since 0.19/0.20; pinned by this line's test); `--pages ,names` avoids the
  rewrite altogether.
- **A smoke run of a build that is not precompressed** (arda): `orbcraft-site smoke --static` (or `runSmoke({serve:
  'static'})`) serves the build as it is, with the single-page fallback; with the vercel.json rules the honest encoding
  (0.24.0) sends no `Content-Encoding` a file does not have. No `vite preview` is needed.
- **Fixed views with a site's own server** (homo): `runSmoke({serve: dir => server(dir), baseline})`.
- **First-screen budget and route preloads** (traveller-atlas-private, any site still on its own script): `firstScreen`
  in site.config and `orbcraft-site size` read the same chunks and precompressed copies as the sites' scripts did;
  `routePreload` of `./bundler` replaces the sites' preload plugins. Run both side by side once and compare the file
  lists before deleting the script.

## Behaviour changes

- **`runSmoke` with `baseline`**: the route's ready screenshot (with `screenshotAt: 'ready' | 'both'`) is taken with
  animations stopped and the caret hidden, as the baseline shot. Without `baseline` nothing changes.
- **`SmokePage.screenshot`** may be called without `path` and with `animations`, `caret`, `mask` (Playwright's page
  has them); a page of a site's own used with `baseline` must resolve to the PNG bytes.
- **Interaction steps with `until`**: the step's timing runs until the stage, so its frame gap and blocking time
  include the wait. Steps without `until` time as before.
- **`orbcraft-phone-perf`'s `precompressedCopy`** (deprecated in 0.23.0, announced for removal in 0.25.0) is gone:
  use `findPrecompressed(path, brotli, exists)` of `./bundler` (URL paths). No site imported it.
- **`orbcraft-site precompress --dir`** runs without a site.config; without `--dir` it reads the configuration as
  before.

## Sizes and performance

Bundles of named imports of `./perf/steps` (Bun, minified, browser target), 0.24.0 → this branch, bytes raw / gzip:

| Probe | 0.24.0 | 0.25.0 |
| --- | --- | --- |
| `median` | 2,670 / 1,146 | 2,670 / 1,146 |
| `requireMedian` | 2,781 / 1,181 | 2,781 / 1,181 |
| `DEFAULT_INTERACTIONS`, `runInteractionStep` | 2,746 / 1,184 | 2,746 / 1,184 |
| `measureInteractions` | 6,093 / 2,506 | 7,757 / 3,154 (+1,664: a step's `until` waits for a stage) |
| `timeInteraction` | 5,654 / 2,318 | 7,318 / 2,967 |
| `measureStages` | — | 4,346 / 1,824 |

`tests/unit/shaking-0250-sitekit.spec.ts` proves that the stage code comes only with `measureStages`,
`waitForStage` and the step timing, not with the medians or the step runners. `./site` and `./bundler` are Node-only
build-time entries (the PNG reader and the comparison are there). No hot path changed: the stage wait checks once
per frame and on each new mark or resource entry; a baseline compares one screenshot per route and viewport
(a 1366 × 820 view is 1.1 M pixels, one pass).

## Not done

- **Arda's, stellaris' and warhammer's interaction scripts**: the steps they drive (the time slider, the journey
  replay, the chunk request order, per-route Playwright checks) are the sites' own; the library offers the step
  vocabulary, `{run}` steps, `registerInteractionStep` and now `until`. Moving them is site work.
- **Azeroth's long task per phase** (`longestSince`): each timed step reports its blocking time (what long tasks ran
  beyond 50 ms); the longest single task per step is not reported.
- **Per-entry growth in release notes** (homo): release notes are written at release time, outside this line.

## What sites can delete

- solar: `scripts/precompress-assets.mjs` (`orbcraft-site precompress --dir dist/assets --extensions js,css --others error`
  in vercel.json's `buildCommand`); its own vercel.json may stay, with the must-revalidate rule as it is.
- open-worlds: the fixed-view script kept outside the repository (`smoke.baseline` and `orbcraft-site smoke --baseline`).
- warhammer: `scripts/shots.ts`'s 32 fixed views can become smoke routes with `baseline` (its viewports and masks).
- homo: the fixed-view part of `scripts/perf/check.mjs` (`runSmoke({serve, baseline})`).
- azeroth: the frame and close-up timing of `scripts/perf/browser.ts`'s map phase (`perf.interactions` with `until`,
  `perf.stages`); `scripts/perf/serve.ts` already went in 0.24.
- toril, megacity: nothing to delete; `orbcraft-phone-perf --site` and `perf.interactions` are there when wanted.
- teyvat: need 6 can be closed (`pagePaths`).
- Any script that measured with `orbcraft-phone-perf` behind a compressing proxy: `--compress 3`.
