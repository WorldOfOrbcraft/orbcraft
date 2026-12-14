# lib-interact-0230: one gesture implementation, one localized reader, shared test doubles

0.23.0 line E of the duplicate audit (`.local/briefs/2026-12-14/dedup-findings.md`, groups 19, 22, 24 and the test
side of 13), with the follow-up "maximize" pass on this line's hot paths. Branch `lib-interact-0230` from `next` @ 883bdac.

## What was unified

| Group | Before | After | Lines |
| --- | --- | --- | --- |
| 22 gestures | 3: `react/canvasInteraction.ts` (own pointer, wheel and key code), `view/index.ts` `mountMapView` (own copy, configurable), `view/gestures.ts` registry | 1: the registry of `view/gestures.ts`. `mountMapView` is a thin wrapper of `mountCameraView` over `stateCameras` and `dragPan`, `pinchZoom`, `wheelZoom`, `keyboardNav`, `tapPick`; `PlanetCanvas` binds a `CameraController` with the same gestures | `view/index.ts` −133/+80, `canvasInteraction.ts` −79/+80 (no gesture code of its own left) |
| 24 localized text | 4 readers: `content/evidence` `localized`, `react/model/shared` `say`, `content/model` `say`, `content/calendar` `text` | 1: `localizedOptional` in `content/evidence.ts` (`localized` = it with `''` for none). The other names are aliases | −14/+10 |
| 24 standing labels | 2 identical tables: `react/content/Names.tsx` `nameStandingLabels`, `react/model/NameCard.tsx` `nameCardLabels.standing` | 1: `NAME_STANDING_LABELS` in `content/names.ts` (exported from `./content`); both names are that object | −13/+15 |
| 19 + 13 random | 44 copies in tests (mulberry32 three spellings, LCG two spellings) | `tests/fixtures/random.ts`: `mulberry32` (re-export of the library's, `content/kernel`) and `lcg` | 47 files, about −150 |
| 19 canvas | `Points` ×4, `Recorded` ×6 (two flavours), `OffscreenCanvas` stand-in ×3, recording contexts ×6 | `tests/fixtures/canvas.ts`: `RecordedPath`, `installPath2D`, `recordingContext`, `RecordingOffscreenCanvas`, `installOffscreenCanvas`, `testContext` | ≈ −200 in specs |
| 19 ports | `tests/unit/raster-ports.ts` | moved to `tests/fixtures/ports.ts` | 0 |
| 19 servers | 26 hand-written Vite starts in 17 browser specs | `tests/browser/server.ts`: `openFixture`, `devServer`, `demoServer`, `previewServer`, `collectErrors`, dependency lists | −169/+20 in specs |

Not duplicates, kept on purpose: `content/audit.ts` `text` reads one language exactly (no fallback), because the audit
counts what each language has. `tests/browser/package.spec.ts` previews a packed site with its own config.

### Aliases and when they go

| Alias | Of | Remove |
| --- | --- | --- |
| `say` (internal, `react/model/shared.ts`) | `localizedOptional` | internal; may be renamed at any time |
| `const say` (`content/model.ts`), `const text` (`content/calendar.ts`) | `localizedOptional`, `localized` | internal |
| `nameStandingLabels` (`./react/content`), `nameCardLabels.standing` (`./react/model`) | `NAME_STANDING_LABELS` | public; keep through 0.x, deprecate in 1.0 |
| `tests/unit/canvas-fixture.ts` `testContext` | `tests/fixtures/canvas.ts` | when the specs importing it are next touched |
| `tests/fixtures/random.ts` `mulberry32` | `content/kernel` (→ `core/random` of the runtime line) | point it at `core/random` when that merges |

The test-side `lcg` lives in `tests/fixtures/random.ts` until the runtime line's `src/core/random.ts` merges; then it
becomes a re-export (the sequence is the same: `tests/unit/dedup-interact-0230.spec.ts` checks it).

### Regression checks

`tests/unit/dedup-interact-0230.spec.ts` (runs in `test:unit`, kept out of `package.json` `check` to avoid conflicts
between lines): no seeded generator in tests outside `fixtures/random.ts`; no Path2D/OffscreenCanvas double outside
`fixtures/canvas.ts`; no Vite server start in browser specs outside `server.ts` (but `package.spec.ts`); no
pointer/wheel/key listener in `view/index.ts`, `view/interact.ts`, `react/canvasInteraction.ts`, `react/PlanetCanvas.tsx`;
no hand-written `LocalizedText` read in `src` outside `content/evidence.ts` (allow-listed: `content/placing.ts` and
`content/registry.ts`, owned by other lines this release); one standing-label table.

## Behaviour changes

`mountMapView` was pinned first: `tests/browser/map-view.spec.ts` was written and passed against the old
implementation (dist of 883bdac), then passed unchanged against the wrapper. It covers drag and pinch (camera equal to
`panCamera` / `zoomCamera` steps), click, hover, leave, wheel (sensitivity, 200 px clamp, ctrl pinch sensitivity, line
mode), keys, Home, `keyboardRefineDelayMs: 0`, `setCamera` reporting nothing, the state read at every event (limits,
projection), `gestures: false`, dispose, touch drag, tap and pinch. Defaults kept: wheel 1/450 per pixel, 200 px
clamp, keys 40 px and 0.3 levels, settle 120 ms, travel limit 5 px, no inertia.

| Change | Who sees it | Old behaviour / migration |
| --- | --- | --- |
| `keyboardNav`: with an instant transition (the default), `+`, `−` and Home are held like the arrows (`settleMs`) and settle once after a burst; before they settled at once and never set `active`. `settleMs: 0` now settles synchronously (no timer) | `mountCameraView`, `CameraView`, `attachGestures` users | pass `transition: {durationMs: 1}` for a near-instant animated move that settles on arrival |
| `mountMapView`: the first camera is normalized when mounted (it was normalized lazily at the first move) | pages passing an out-of-range camera | none needed |
| `mountMapView`: a wheel in line or page mode (`deltaMode` 2) scales by the input element's height (was the host's) | pages with `input` ≠ host | none |
| `mountMapView` returns `controller` too (new) | — | — |
| `mountCameraView` option `onInputTime(time)` (new) | — | — |
| `PlanetCanvas`: `interacting` becomes true at the first camera move of a gesture, not at pointer down, so a tap (select) draws no cheaper frame and requests no terrain twice; surface editing still sets it at pointer down | pages reading `data-*` render counts | none |
| `PlanetCanvas`: arrow keys now hold `interacting` for the settle delay (as the wheel did), so held keys draw cheap frames and refine once | — | — |
| `PlanetCanvas`: pans use the size its ResizeObserver measured (the size it draws with) instead of `clientWidth` | fractional-pixel hosts | none |
| `PlanetCanvas`: only primary pointers or touches start a gesture (as every other mount); new props `gestures` and `inertia` (default off, as before) | pen secondary buttons | none |
| `localized` / `say`: one rule for both — the language, else English, else the first non-empty text. `localized` used to stop at English, and read other languages than `zh` as English | data lacking `en` at run time | none |
| `attachGestures` reads the host box once per gesture (re-read on scroll and resize) | hosts that move under a held pointer without scrolling | rare; call `detach` and attach again |

## Breadth

- `./perf/steps`: `touch-tap`, `touch-drag`, `touch-pinch` (scale, start distance, turn in degrees, moves) — real
  touch input through the page's own `touch` driver (`InteractionTouch`) or Chromium's DevTools
  `Input.dispatchTouchEvent`; elsewhere they throw instead of pretending. `tests/browser/map-view.spec.ts` drives
  `mountMapView` with them; `tests/unit/interact-0230.spec.ts` checks the finger paths.
- `PlanetCanvas` takes any gesture of the registry (`rotateGesture`, `doubleTapZoom`, one's own) through `gestures`,
  and inertia through `inertia`; `mountMapView` gets every future gesture fix with the registry.

## Extension points

- Gestures: any `Gesture` object in `PlanetCanvas.gestures`, `mountCameraView({gestures})`, `attachGestures(…, gestures)`.
- Camera models: `stateCameras(getState)` turns a page's mutable state into a `CameraModel` (projection, limits or
  `cameras` read per call); any `CameraModel` works with the controller.
- Interaction steps: `registerInteractionStep(kind, runner)`; touch input through `InteractionPage.touch`.
- Test doubles: `recordingContext(canvas, overrides)` takes methods to add or replace; `openFixture` takes the page body,
  style, search and dependency list.

## Profiling and measurements

Hardware: the development Windows 10 machine (x64), Chromium of Playwright 1.x headless, Bun 1.4.4. Other agents ran
browsers on the machine; every number is the median of alternating rounds (count given). Scripts lived in
`.local/bench` (not committed): `drag.mjs`, `profile.mjs`, `map-bench.mjs`, `map-prof.mjs`, `click.mjs`, `latency.mjs`.

### Hot paths of this line (profile of a PlanetCanvas drag, 120 moves, demo with terrain)

| Path | Share of main thread during a drag | Owner | Target |
| --- | --- | --- | --- |
| Terrain preview `renderTerrain` → `visitProjectedPixels` → `invertPoint` (d3 `invert`, synchronous in PlanetCanvas' effect, every frame) | ≈ 60 % (≈ 10 ms a frame) | terrain / core (lines C and A) | ≤ 4 ms a frame: incremental shift for cylindrical pans, or a cheaper inverse; this line cannot change it within its files |
| Vector drawing (`drawVectors`, d3 resampling) | ≈ 15 % | render | — |
| React work (`PlanetCanvas` render, one per frame, already minimal) | ≈ 10 % in production builds | this line | 1 render per camera frame (met) |
| Gesture dispatch (`attachGestures` → controller → model) | < 1 % (≈ 32 µs a move) | this line | ≤ old `mountMapView` (met) |

### Results

| Item | Data | Before | After | Change |
| --- | --- | --- | --- | --- |
| `mountMapView` handlers per pointer move (synthetic moves, 4 per frame, 1200 moves, 3 alternating rounds) | equirectangular, 800 × 600 | 34.3 µs (old own code) | 32.2 µs (wrapper) | −7 % |
| `mountMapView` script time per move, CDP metric incl. input dispatch (9 alternating rounds, twice) | same | 158 / 173 µs | 167 / 188 µs | +5…9 %, within the spread of the two runs |
| PlanetCanvas tap (select): main-thread time (9 rounds) | demo page, terrain on | 17.1 ms, 2 vector renders | 6.65 ms, 1 vector render | −61 % |
| PlanetCanvas drag: main thread per move (7 rounds) | demo, 60 moves | 12.8 ms | 13.3 ms | unchanged (dominated by the terrain preview) |
| `NestingDiagram` probe | gzip | 2592 B | 2596 B | +4 B (`localizedOptional`) |

Tried and not kept (gain below 5 % or a risk):

- Drawing PlanetCanvas in `useLayoutEffect` instead of `useEffect`: drag latency p50 12.7 → 12.3 ms (7 rounds), < 5 %,
  and the terrain engine is not created yet at mount, so the first terrain request would be lost. Reverted.
- Caching the host box during a gesture: kept because it removes a forced layout per move on pages that change the DOM
  between moves, but the demo shows no measurable change (its per-frame layout comes from the frame's own style
  update). Counted as no gain.
- Merging the two `getState()` reads of `stateCameras`: kept (no cost), not measurable.

### Entry sizes (`tools/perf/entry-sizes.ts`, minified, d3 external)

| Entry or probe | Before (gzip) | After (gzip) | Why |
| --- | --- | --- | --- |
| `/view mountMapView` | 3563 B | 7252 B | carries the controller and the gesture registry: the price of one implementation |
| `./react` | 48135 B | 51795 B | `PlanetCanvas` on the controller and gestures |
| `./view/interact` `mountCameraView` | 4384 B | 4570 B | box cache, keys held, `onInputTime` |
| `attachGestures, dragPan, pinchZoom, wheelZoom` | 1650 B | 1841 B | box cache, scroll/resize re-read |
| `./perf/steps` `runInteractionStep` | 534 B | 1105 B | touch steps (Node-side tooling) |
| `/site mapInteraction` | 2079 B | 2686 B | same steps (Node) |
| `./content` | 88730 B | 88901 B | `localizedOptional`, `NAME_STANDING_LABELS` |
| `./react/model` probes | — | ±10 B | alias of `localizedOptional` |

`./view` without `mountMapView` (`prepareMapCanvas`, `mapPath`, `fitCamera`, `planeCameras`, `afterFirstPaint`) carries
neither controller nor gestures (`tests/unit/shaking-0170-interact.spec.ts`, updated: `mountMapView` now carries them).

## Upstream

None filed: the dominant cost (d3 `invert` per pixel in the terrain preview) is how the library calls d3, not a d3 bug.

## Not done

- Group 20 (graticule labels) belongs to the sphere line.
- `content/placing.ts:335` and `content/registry.ts:261` read `LocalizedText` by hand; owned by lines A and none this
  round. Allow-listed in the regression check; switch them to `localized` when touched.
- `three/ThreeCanvas.tsx` has its own orbit input (a 3D camera, not a map camera); outside this line's files.
- Inline recording contexts with case-specific logs (`paint-view`, `plane-regions`, `interact-0170`, `cull-exact`,
  `worlds2-antimeridian`, `frame-corpus`) keep their own context (their logs differ per case) but use `RecordedPath`.
- `tests/browser/package.spec.ts` fails on `next` already (its entry table lacks `production`, `production/gpu`,
  `production/node` from 883bdac); left to the merge, as the entry tables are.
- The terrain preview hot path (above): needs terrain/core changes.

## What sites can delete

- Any site-side copy of map gestures around `mountMapView` or `PlanetCanvas` (wheel clamps, key maps, pinch code): pass
  `gestures` to `PlanetCanvas` or use the registry.
- Site-side standing-label tables and `LocalizedText` readers: use `NAME_STANDING_LABELS` and `localized` /
  `localizedOptional` from `./content`.
- Site test helpers for Vite servers, seeded generators and canvas doubles can follow the same shapes (`tests/fixtures`,
  `tests/browser/server.ts`) if they copy this repository's tests.
