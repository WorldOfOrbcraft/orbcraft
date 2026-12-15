# 0.25.0 lib-nobudget: no size or time budgets

The user (2026-12-15): budgets do not matter; remove the budget limits everywhere. This line removes every byte and
millisecond ceiling from the library's tests and tools, and turns the site kit's budgets into reports. Measurements
stay: the numbers are still measured and printed (or written to JSON); only the failing goes.

What stays is what checks the code rather than its size or speed:

- **Structure**: "an import that does not use X carries none of X" (marks, module lists, imports), "the first screen
  is the same before and after a plugin", which chunk holds which code.
- **Numerical tolerances**: `expect(err).toBeLessThan(1e-9)` and every other correctness bound, untouched.
- **Complexity and counts**: points given to d3, regions looked at, calls, frames, timers, renders, requests.
- **Functional time limits**: a timeout that is the behaviour under test (a crashed page fails fast, a browser that
  never closes is killed within its limit, a time slice ends within its period).
- **Format properties**: an encoding that is to be smaller than JSON (records, regions, topology, packs) is a property
  of that format, not a budget of the library's code.

## Rule used

| Kind | Example | Done |
| --- | --- | --- |
| A size against a fixed number, or a baseline plus slack | `expect(sizes.placing).toBeLessThan(6450)`, `8080 + 1183`, `gzip(code) <= data + 350` | deleted; the sizes are printed where the test measured them |
| A size used to stand for a structural fact | `both.length - alone.length < 500`, an entry `< reach / 8`, six names `<= data` | rewritten as marks or statements (below), else as a comparison of the two builds without a number |
| A wall-clock time against a number or another time | `< 200` ms, `grid * 3 < list`, `culledMs < allMs * 0.4`, `now < exact` | deleted; the times are printed (most tests already logged them) |
| A time limit that is the behaviour | a crashed page fails fast (`< 5000` with a 60 s timeout), `closeBrowser` within its limit, a slice period `< 50` ms | kept |
| A lower bound that shows the fixture is meaningful | `whole.ms > 100`, `longest >= ms * 0.9`, `table - bare > 1200` | kept (they are not ceilings) |
| Counts, tolerances, format ratios | `given < total / 60`, `1e-9`, `bytes < json / 3` | kept |
| Chunk classification by size | `gzip(chunk.code) < 300` to tell the small split parts (names-chunks) | kept: it defines "small part", it bounds nothing |

## Candidates and what was done

### Deleted (size ceilings)

- `tests/unit/shaking-0152.spec.ts`: the gzip ceiling of each probe (300–1070 B) and of the two Vite probes; the
  projection-code mark stays.
- `shaking-0155-edit-labels`, `shaking-0156-labels`, `shaking-0158-view-labels`: the "no larger than in 0.15.x" tables
  (`1102 + 45`, `8080 + 1183`, `5070 + 429`, `38918 + 64`, …), minified and gzip; the marks stay.
- `shaking-0159-records`: `decoder.length < 3000`.
- `shaking-0160-data`: the gzip ceilings with and without the binaries (`28500`, `15900`, `12000`, …); the binary
  checks stay (each of the two entries embeds its own binary, no other carries WebAssembly); sizes printed.
- `shaking-0160-render` (`idle < 1500`, `page < 4500`), `shaking-0160-worlds` (`seeds < 9400`, `days`, `frames`),
  `shaking-0160-worlds2` (`antimeridian`, `nearest`, `transform`): printed.
- `shaking-0170-geometry` (`area < 300`, `surface < 1800`, `loader < 700`), `shaking-0170-interact`
  (`controller < 5000`, `lines < 1500`), `shaking-0170-labels` (five), `shaking-0170-model` (four): printed.
- `shaking-0180-edit` (`gesture < 2000`), `shaking-0180-ui` (six components, `facetFilter < 400`, facets `< 1600`;
  the filter now checks the facets' mark instead), `shaking-0190-interact` (`lines < 1500`, `dom < 800`),
  `shaking-0190-labels` (three), `shaking-0190-model` (eight), `shaking-0200-model` (eight), `shaking-0240-physics`
  (`light < 6000`), `shaking-0240-site` (`zoom < 8000`): printed where measured.
- `frame-shaking-0155`: what the conic and transverse frames add (`< 1300`, `< 500`): printed.
- `bundler-copy-guard-0156`: `firstScreenGuard` alone `< 800` B gzip (its marks stay).
- `data-points-write-0155`: point writers `400 B` under the full writers (the five marks of lines and polygons stay).
- `proj-0156`: `matchZoom` `< 800`; the table "sizes against 0.15.5" (ten ceilings) is now one test that prints
  them beside 0.15.5's numbers.
- `proj-0159`: a Label alone `<= 85` B; now: it holds its own name and no other label.
- `projection-apis`: `projectionNames` `<= data + 350` (Bun) and `+ 120` (Vite), printed; `added.byId <= 200`, now
  `added.byId < added.catalogue`; `copied - none < 150`, now `copied < editor` (the copy takes d3 out again).
- `register-paths-0157`: what the first chunk pays `< 90` B (`> 0` and the per-map saving stay).
- `zoom-names-0155`: the `register()` table (`800`, `750`, `1800`, `400`, `970`), `register - definition < 300`,
  `name <= 149`, `sixNames <= 386`; `label <= name - 50` and `sixLabels <= sixNames - 80` are now plain `<`.
- `site-0190`: the route preload script `< 900` characters: printed.
- `bundler-split`: the merged small parts `<= 300` B of d3 (now: less than what the build without the plugin leaves,
  and printed); Vite `/projections` `<= 470` B (now: `split < whole`, printed).

### Rewritten (structure that was measured in bytes)

- `shaking-0159-points`: `pointInView` adds `< 500` B to `viewGeometry` → it is there with the import (the mark).
- `package-layout`: the `./content` entry `< reach / 8` → every line of it is an `import` or `export`.
- `names-chunks`: six names by id `<= data` → the first screen holds the English names of the six and of no other
  extended projection, the table page holds all of them; the cost is printed.

### Deleted (time ceilings)

- `content-spatial` (`regionLabelPoint` `< 3000` ms), `data-contours-0160` (MOLA bands `< 10000` ms, printed),
  `labels-0170` (huge keep-out `< 200` ms; a walk over the rectangle would still hit the test timeout),
  `proj-0156` (`measureUnitBounds` of Bonne `< 500` ms; it now checks the bounds are finite).
- `labels-perf-0170` (`grid * 3 < list`, `grid < old * 4 + 5`), `labels-perf-0190` (`incremental < full`,
  `sticky * 1.3 < full`, graticule `now < old * 3 + 1`), `view-0200` (`now < exact`): the medians are printed; the
  share of labels placed (`> 0.93`) stays.
- Browser: `regions.spec.ts` (pan timings, raster `/ 2`, `again < first`, `prepared.ms < whole.ms * 3`,
  `draw.ms < whole.ms / 2`, `again.ms < prepared.ms / 4`, every `culledMs < allMs * k`), `view.spec.ts` (four
  `givenMs < wholeMs / k`), `slices.spec.ts` (`run.ms < whole.ms * 3`). The counts beside them (`given`, `seen`,
  frames, timers) stay.

### Kept, and why (the uncertain ones are marked)

- `view-idle.spec.ts:197`: a slice period ends `< 50` ms after its 2 ms budget: the slicing behaviour itself, and one
  of the specs `tools/weakenings.ts` runs. **Uncertain**: kept.
- `regions.spec.ts` `prepared.longest < whole.longest / 2`, `prepared.blocking <= whole.blocking * 0.25` and
  `slices.spec.ts` `run.longest < whole.longest / 2`, blocking `<= whole.blocking * 0.1`: they show that the work is cut
  into slices (no long task), not how fast it is. **Uncertain**: kept.
- `site-0190.spec.ts:189,206`: a crashed page fails fast and the command goes on (functional timeouts).
- `render-perf-close-0160.spec.ts:53`: `closeBrowser` ends a hung browser within its limit.
- `render-afterpaint-0160.spec.ts:77`, `slices.spec.ts:57-58`: the wait happens (lower bounds and ordering).
- `bundler-copy-guard-0156.spec.ts:190` (Vite: the first screen after `copySharedChunks` `<=` before) and
  `bundler-copy-0158.spec.ts:107` (fewer chunks): comparisons of the same app with and without the plugin, no number.
- `names-chunks.spec.ts:139,141` (`gzip(chunk.code) < 300` picks the small parts), `register-paths-0157` per-map saving
  `> 45` and `frame-split` `> 500`, `proj-0159` `> 150` and `+ 200`, `projection-apis` `> 500`: lower bounds.
- Format sizes: `content-0140` (`< json / 3`), `record-encoding-0159`, `region-encoding`, `topology-0200`,
  `content-tooling` (slim pack `* 0.8`), `site-0170` (Brotli `< bytes / 10`), `site-0240` (sent `<` raw),
  `bundler-precompress-0157`, `runtime-0230`.
- Geometry and counts: `view-geometry`, `sphere-caps`, `paint-view`, `frame-*`, `perf-0113`, `perf-0142`,
  `content-model-0200` (`fetched <= 2 + chunks`), `bundler-0159` (`<= 8` requests), `camera-view` (renders per
  frame), `viewport` (frames), `regions`/`view` counts.
- Memory: `ByteBudget` (`cache-0108`) and `PersistentByteStore` eviction (`persistent.spec.ts`) are features with a
  byte limit the caller sets, not budgets of the library; `budgetMs` of the time slicers is a parameter. Untouched.
- `src/bundler/copy.ts` `maxBytes` (`DEFAULT_COPY_MAX_BYTES`): which chunks are small enough to copy, a choice of the
  plugin, not a limit that fails anything. `firstScreenGuard`: structure. Untouched.

### Tools

- `tools/perf/library.ts --baseline` (`bun run perf:check`, in `.github/workflows/check.yml`): a median slower than
  `ORBCRAFT_PERF_TOLERANCE` × the baseline is printed as a warning and no longer fails; a result that differs from
  the baseline (its hash, on the same platform) still fails.
- The other `tools/perf/*` scripts measure and print; none exits non-zero on a number (checked: `entry-sizes`,
  `site`, `sitekit-0190`, the `*-0190`…`*-0240` benches). `runtime/scripts/phone-perf.mts` exits 1 only when a sample
  failed (a crash, a timeout), not on a number.
- `bun run check`, `build:lib` and `test:unit` hold no budget step; nothing to remove from `package.json`.

## Behaviour changes (./site, `orbcraft-site`)

- `measureFirstScreen` (`orbcraft-site size`, the `first-screen` checker): a size over `budget` (total, per kind,
  per file, `data`) is now a **warning**: it is reported, `ok` stays true, the command and the checker succeed.
  `orbcraft-site size` still prints `— over budget` on the summary line.
  - Old behaviour: `overBudget: 'error'` (in `FirstScreenOptions`, so `firstScreen: {budget, overBudget: 'error'}`
    in site.config).
  - The default `budget` is now none (before: `FIRST_SCREEN_BUDGET`, 160 KiB, which failed a site that set
    `firstScreen: {}` and grew past it). The old default: `budget: FIRST_SCREEN_BUDGET`.
- `checkPerfBudgets` and `measureSite` (`orbcraft-site perf`): a median over `budgets` (fcp, lcp, mark, tbt, kb,
  scriptKb, requests, interaction, frameGap) is a **warning**. Failed runs and a missing mark stay errors.
  - Old behaviour: `overBudget: 'error'` (`checkPerfBudgets(rows, budgets, {overBudget: 'error'})`,
    `measureSite({..., overBudget: 'error'})`, `perf: {budgets, overBudget: 'error'}` in site.config).
- Unchanged: structural first-screen errors (unreadable manifest, missing page, unmatched `include` or `data`
  pattern, no first-screen files found) still fail.

Sites can drop `firstScreen.budget`, `budget.data` and `perf.budgets` whenever they like, or keep them as reports.

## Verification

`bun run check`, `bun run build:lib` and `bun run test:unit` exit 0; browser: `package.spec.ts`, `regions.spec.ts`,
`view.spec.ts`, `slices.spec.ts` (see the report of the line).
