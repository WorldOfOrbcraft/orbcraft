# PlanetCanvas vector view in Chromium

Run `rtk bun tools/perf/planet-vector-028.ts` from the checkout. The default is five pairs of fresh pages. `--runs 1` runs a single pair and `--chrome` uses installed Chrome. The script bundles the actual source component and fixture in memory and serves them through Playwright routes. It uses no `dist` build, user-site data, browser screenshots directory, or shared Vite cache.

The fixture uses `PlanetCanvas` at 900 × 600, device pixel ratio 1, with 250,000 synthetic line vertices, one filled polygon, and one point. Each pair differs only in whether the component receives `vectorView={viewGeometry}`. The sequence draws the first vector frame at Mercator zoom 7, repaints nine times with the same source and camera, rolls the mouse wheel to approximately 7.44, and drags in eight increments with the mouse held down.

## Main-thread drawing time

Five pairs on Windows, Bun 1.4.4 and headless Chromium 159.0.8154.6. Times are milliseconds from `PlanetCanvas`'s `data-cpu-ms`, which includes issuing the canvas commands and building its hit paths. GPU compositing, browser input queuing, and work done between draws by the idle scheduler are outside that timing.

| Phase | Without view, p50 / p95 | With view, p50 / p95 |
| --- | ---: | ---: |
| First vector frame | 60.1 / 101.2 | 20.5 / 26.3 |
| Repeated settled draw | 55.9 / 74.5 | 0.7 / 1.2 |
| First wheel preview at the new detail level | 63.6 / 71.8 | 58.1 / 82.2 |
| Settled draw after the wheel | 54.8 / 71.6 | 0.6 / 0.7 |
| Drag previews after the wheel | 4.8 / 7.9 | 0.4 / 0.6 |
| Settled draw after release | 55.5 / 68.2 | 0.4 / 0.6 |

An earlier five-pair run put the first wheel preview at 50.8 ms without the view and 57.5 ms with it. The first wheel render includes preview-detail generation for the new zoom band. Its results varied across runs and leave a cold-frame cost even when settled draws become much faster. The culling path skipped stretches in the measured sequence. Results characterize this synthetic viewport and geometry distribution.

## Visual and picking parity

- Both modes produced identical canvas PNG bytes on the warmed camera, after the wheel settled, at the end of the held drag, and after release. The first and warmed draws also matched within each mode.
- For each settled camera, trusted browser clicks on the stroke, polygon interior, point, and open canvas returned the same feature IDs, layer IDs, and selected coordinates in both modes. Open canvas returned `null`.
- Timing from capture-phase `pointerup` to `onSelect` had p50 at or below 0.1 ms for all four cases in both modes. At this timer resolution and with 52 source features, the sample supports behavioural parity and gives limited evidence about picking speed.
