# Orbcraft validation

Run `rtk proxy powershell -NoProfile -File scripts/verify.ps1` in the library checkout for type checking, unit tests, production library and demo builds, and Chromium interaction tests. Install the Playwright Chromium browser before the first browser run.

| Check | What it exercises |
| --- | --- |
| Interactive atlas | Drag before release, camera and projection changes, picking, pinch, quality settings and terrain refinement |
| Editor | Brush updates, undo/redo, project file round trips, coastlines, thematic views and world packs |
| Simulation | Euler rotation and gridded drift, gaps, feature ownership, cancellation, source restoration and conservative diffusion |
| GPU compositing | Terrain displacement, classification, temporal scalar palettes, transparency, georeferenced imagery and texture lifetime |
| Stellaris | 67 catalogue entries in the pinned 4.5.2 build, 31 editable terrain classes, one gas class, 21 non-spherical models, 14 stellar entries, and representative browser renders |
| Host adapters | Controlled camera commands in the engine demos, shared Three host, independently disposed modules and a local 3D Tiles/glTF asset |
| Package | Separately packed and installed consumer, strict NodeNext declarations, runtime imports, packaged simulation Worker and transferred data. See [package checks](reviews/coverage.md). |

## Performance

Run `npm run test:perf` to collect the CPU and browser benchmarks. Normal
verification runs the functional tests, including brush correctness and GPU
resource disposal. Benchmark timings and sizes are reported independently.

The 15-case camera benchmark combines three render paths, point counts from 100 to 10,000 and three quality presets. It measures update latency, CPU submission, settled resolution, verified Worker refinement and idle draws. An independent seven-adapter run measures startup and first observable draw commands. Brush regression tests check the actual bytes sent to the Worker, GPU upload rectangles and rendered pixel equality.

Run `rtk proxy powershell -NoProfile -File scripts/e2e.ps1 --config playwright.hardware.config.ts` on Windows with a hardware WebGL2 adapter, the full Playwright Chromium browser and GPU timer queries. This runs the interaction matrix on Direct3D and times the Three draw pass separately. Each hardware timer case discards four warm-up frames, collects 24 valid queries, rejects disjoint results and checks a rendered pixel. The GPU pass excludes React, input delivery and display presentation.

Reports are under [artifacts/perf](../artifacts/perf/). See the [performance notes](reviews/performance.md) for the brush workload and [research ledger](research.md) for source and feature coverage. Desktop Chromium also exercises mobile layouts and touch emulation. Physical mobile devices and other browser engines require separate measurements.
