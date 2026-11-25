# Orbcraft performance checks

Run `rtk proxy powershell -NoProfile -File docs/reviews/performance.ps1` from the Orbcraft checkout. Playwright starts a local Vite server on port 5187 and runs the default Chromium benchmarks serially. Results go to `artifacts/perf/latest.json` and `artifacts/perf/engines.json`.

- Three samples CPU draw work during bursts of changing camera frames. A pause resets the sample window and restores the configured device-capped pixel ratio. If the final frame used reduced resolution, settling schedules a full-resolution draw.
- Canvas checks the final camera overlay, then waits for a newer terrain worker frame at the configured refinement dimensions. The idle window checks both overlay draws and terrain publications.
- Full-resolution Canvas terrain and surface layers are composited in the worker. Camera updates reuse the loaded layer snapshots. Changing the layers invalidates any pending frame, and the main thread renders the reduced-size preview for immediate feedback.
- The WebGL resource check tracks actual buffer creation and deletion while toggling a point layer and rebuilding its selection. Hiding the layer returns to the sphere baseline, and disposing the planet releases the remaining buffers.

Update latency includes browser and React scheduling. CPU draw timing includes command submission. The separate [hardware configuration](../../playwright.hardware.config.ts) records D3D11 interaction results and GPU timer queries in `hardware-interaction.json` and `hardware.json`. Presentation FPS and total GPU memory consumption are unmeasured.

## Canvas surface composition

Run `node scripts/benchmark-compositor.mjs` after building the library. The
benchmark composites elevation, scalar shading and imagery around the date
line and checks every output byte against the previous two-pass pipeline. It
times both pipelines in alternating order for seven warmed pairs per case.
At 900 × 600 the median across repetitions for each projection was 172–259 ms
in the combined pipeline and 259–420 ms with two passes. The 120 × 80 preview
and full-resolution timings for all five projections are recorded in
[compositor.json](../../artifacts/perf/compositor.json). These CPU timings
exclude Worker scheduling, texture upload and display presentation.

## Terrain brush

The 4097 × 2049 CPU benchmark uses a 200 km brush centered at 179°E and checks the resulting grid against the previous latitude-limited scan. On the Windows development machine, the median of seven timed edits fell from 75.99 ms to 6.46 ms. The edited snapshot still copies the elevation buffer once so undo and prior snapshots remain intact.

A Chromium WebGL2 check applies two 500 km stamps across the seam of a 1025 × 513 grid. The worker receives 2,136 and 2,156 bytes of elevation samples for those stamps, compared with 2,103,300 bytes per full grid. The GPU uploads both stamps in six RG32F subimages covering 1,584 texels total, compared with 525,825 texels for a full texture. The patched render matches a full upload pixel for pixel. Unrelated replacements and undo use full snapshots when the patch has no matching base.

Run the focused measurements with `rtk proxy node node_modules/vitest/vitest.mjs run tests/unit/brush.test.ts --disableConsoleIntercept` and `rtk proxy powershell -NoProfile -File scripts/e2e.ps1 tests/e2e/brush.spec.ts --reporter=json`. The browser report attaches the measured worker payload sizes and WebGL upload counts.
