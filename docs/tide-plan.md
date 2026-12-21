# Reusing equilibrium-tide geometry

`@dajiaohuang/orbcraft/physics/tide` exports two ways to sample degree-two equilibrium water height above the spherical mean. They take the same radius, gravity, outward normals and geocentric sources as `equilibriumTideM` in `@dajiaohuang/orbcraft/simulation`. Use metres, m/s² and m³/s², with outward normals and source positions in the same frame. Source positions can change arbitrarily between frames.

```ts
import {compileEquilibriumTideField, prepareEquilibriumTideFrame} from '@dajiaohuang/orbcraft/physics/tide'

// Compile each grid or tile once. Update its sources each frame.
const field = compileEquilibriumTideField(radiusM, gravityMps2, tileNormals)
const heightM = new Float64Array(field.siteCount)
field.evaluate(sourcesAtTime, heightM)

// Prepare each source frame once when the query locations are arbitrary.
const heightAt = prepareEquilibriumTideFrame(radiusM, gravityMps2, sourcesAtTime)
const probeHeightM = heightAt(probeNormal)
```

Each site plan snapshots its normals with 24 bytes of FP64 storage per site. Source preparation snapshots four FP64 values per source and retains source order. Recompile a grid when its normals change, or choose among prepared tiles as the sample region moves. Passing `heightM` reuses the caller's buffer. Omitting it gives a fresh `Float64Array`.

The plan keeps the scalar order of the dot product, degree-two term and summation. Both execution profiles use the same FP64 arithmetic. The rigid-body equilibrium water model is instantaneous and assumes a global ocean, with no coastline, bathymetry, lag or dissipation. Solid-body figures from `equilibriumTide` and tidal heating are separate calculations.

## Measurement

Run `rtk proxy bun tools/benchmark-tide-plan.ts`. It uses the existing realtime and offline climate grid sizes as sample workloads. It compares the same two moving source positions and normals against the scalar `equilibriumTideM`, checks the complete FP64 outputs with strict equality after each timed sample and reports seven alternating samples' medians. Each timed sample runs ten batches with preallocated output arrays. Grid and source input generation is outside both timers. Cold timing includes creating the site plan on a warm runtime. The repeated tile case rotates among four precompiled spatial grids. The fresh-site case changes the spatial grid every frame and prepares each frame's sources inside the timer.

Windows, Intel Core i9-14900KF, Bun 1.4.4. Times are per batch in milliseconds.

| Profile | Workload | Frames × sites | Scalar ms | Planned ms | Speedup |
| --- | --- | ---: | ---: | ---: | ---: |
| Realtime | Cold plan | 1 × 2,592 | 0.329 | 0.061 | 5.41× |
| Realtime | Changing time | 12 × 2,592 | 3.803 | 0.081 | 47.02× |
| Realtime | Changing time and prepared tiles | 12 × 2,592 | 3.865 | 0.082 | 47.28× |
| Realtime | Changing time and fresh sites | 12 × 2,592 | 3.879 | 0.554 | 7.00× |
| Offline | Cold plan | 1 × 10,368 | 1.203 | 0.192 | 6.27× |
| Offline | Changing time | 12 × 10,368 | 13.380 | 0.310 | 43.20× |
| Offline | Changing time and prepared tiles | 12 × 10,368 | 13.497 | 0.323 | 41.82× |
| Offline | Changing time and fresh sites | 12 × 10,368 | 12.413 | 2.165 | 5.73× |

Repeated workloads that could prepare their sites exceeded 10×. Fresh sites still require a new normalization for every query and stayed below 10×. These measurements cover the CPU field kernel on this machine.
