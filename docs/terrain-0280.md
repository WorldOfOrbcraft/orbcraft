# CPU terrain shading measurements

Run `rtk bun tools/perf/terrain-0280.ts` from the repository root. The script uses a synthetic 720 × 360 global grid with periodic missing nodes. It warms each path, then reports the median of 17 runs and a checksum of every RGBA byte in the output.

| Workload | Before | After, three process medians | RGBA checksum |
| --- | ---: | ---: | ---: |
| Equal Earth, cached projection, separate aligned shade grid | 5.71 ms | 4.75–4.98 ms | 432637511 |
| TypeScript terrain point shading with hillshade | 17.46 ms | 16.21–16.54 ms | 1634849063 |

These Windows/Bun 1.4.4 results use a single baseline process and three consecutive processes after the change. They measure CPU raster colouring on the warmed projection and the explicit TypeScript fallback. Cold projection, browser paint, WASM and GPU throughput are outside the benchmark.

RGB channels share one palette interval search and one interpolation weight. The TypeScript terrain shader prepares grid spacing once per render and writes colours straight into its RGBA buffer. Existing entry points, scalar channel interpolation, and rounding for both byte buffer types are covered by tests. The sliced palette raster shares the same colour writer, with globe clipping, missing samples and cancellation covered by the focused regression test.
