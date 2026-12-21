# Exact repeated SPH3 pair queries

## Self-gravity during a hydrodynamic step

`stepHydro(state, dt)` and `integrateHydro(state, end, dt, every)` retain direct FP64 gravity by default. The direct kernel packs coordinates, masses and accelerations in seven arrays using 56 bytes per particle. It evaluates the same softened pairs in the original summation order. `inspectHydro` always computes direct gravity and potential energy.

For an explicit approximation pass `{theta: 0.6, maxErrorMs2: budget}` as the third argument of `stepHydro` or the fifth argument of `integrateHydro`. Set the absolute acceleration budget in m/s² for the problem. Each initial and midpoint evaluation builds a fresh symmetric dual tree. If any particle exceeds the truncation bound budget the whole stage uses direct summation. A zero budget or zero opening angle selects direct summation immediately. The acceleration step limit includes the accepted bound. This local force bound does not bound accumulated trajectory or energy error. Accepted cell pairs conserve linear momentum up to roundoff.

Run `rtk proxy bun tools/benchmark-hydro-gravity.ts 16 --compare-old` with the baseline commit available. Windows/Bun, five-run median for a single 0.0001 s step of 4,096 equal masses on a lattice with opposing velocities, including both force evaluations and a final density check:

- Direct summation in `30d78bdd` took 1,095 ms. Packed direct took 91 ms with an identical full state.
- Explicit tree gravity took 37 ms. The RMS error of the velocity increment relative to the direct RMS increment was 0.638%. The largest velocity component difference was 0.0000542 m/s.

The benchmark selects a permissive budget of twice the initial maximum bound to exercise the approximation. It is not a recommended scientific tolerance. With argument `24` (13,824 particles), direct took 817 ms and the tree took 135 ms, with a relative RMS increment error of 0.673%. These measurements do not cover a full impact history.

`integrateHydro` now owns one search per fixed-h trajectory. It reuses the accepted density and EOS sample at the start of the next step and checks the candidate shell at each trial midpoint. Only the midpoint retains packed pressure-work coefficients. `stepHydro` still performs stateless neighbour searches.

Run `rtk proxy bun tools/benchmark-hydro-stream.ts` to compare the generator from commit `04404e0a` with the current implementation. It checks every particle in 12 published frames before timing five alternating runs. A 768-particle opposing-flow case without gravity measured 241 ms versus 174 ms on Windows/Bun while regression tests were running. The result includes initialization and frame copies. It does not characterize self-gravity, fragmentation or arbitrary impact speeds.

Use `createSphPairSearch3(h)` for a sequence of particle snapshots at a fixed smoothing length. Keep the returned query for that sequence and pass its packed pair array to the existing field operators. For a single snapshot, `sphPairsPacked3(positions, h)` has lower setup cost.

```ts
import {createSphPairSearch3, sphDensity3} from '@dajiaohuang/orbcraft/physics/impact-continuum'

const pairsAt = createSphPairSearch3(hM)
for (const {positions, masses} of snapshots) {
  const pairs = pairsAt(positions)
  const density = sphDensity3(positions, masses, hM, pairs)
  // Use the same pairs and density for this snapshot's other field operators.
}
```

The first query builds a halo of candidates out to `2.11h`. A later query reuses it while every valid particle moves at most `h/32` per axis from that snapshot. Two particles can then move by at most `2√3·h/32` relative to each other, which is less than `0.11h`. Pairs inside `1.89h` remain in support and pairs at or beyond the halo cannot enter support within that bound. The query reapplies the original binary64 squared-distance test to the intervening shell and merges insertions and removals into the original sorted pair array. An unchanged snapshot needs only a coordinate scan and an array copy.

Each result is an independent `Int32Array` in ascending `(i, j)` order with the strict `r² < (2h)²` cutoff. Reuse is checked against coordinate values, including when the caller moves particles in place. A larger move, particle count change or validity change rebuilds the search. Extreme smoothing lengths and positions near the grid eligibility boundary take the stateless path. The search retains two coordinate snapshots, the initial packed pairs, shell records and scratch indices. Memory grows with particle and pair counts. High drift or frequent particle churn can make the first-query cost recur. The stateless pair functions and hydrodynamic integrator retain their existing entry points.

## Benchmark

Run `rtk bun tools/benchmark-sph3-perf.ts 04404e0a` from the checkout. The tool loads the original source from Git and compares every packed pair and density against it for all 16 frames. Results are five alternating same-input samples per row after warmup, reported as medians. Snapshot construction and result comparison are outside timing. The warm row covers 10 consecutive frames after the initial query. The sequence includes search creation, the initial candidate build and one rebuild.

Windows x64, Bun 1.4.4, Intel Core i9-14900KF. Each cell gives original → reusable elapsed milliseconds, followed by the speedup.

| Workload | Moving lattice, 4,096 particles | Approaching spheres, 30,816 particles |
| --- | ---: | ---: |
| First pair query | 6.20 → 8.33 ms (0.74×) | 37.63 → 47.99 ms (0.78×) |
| 10 warmed pair queries | 54.61 → 5.42 ms (10.07×) | 538.24 → 58.85 ms (9.15×) |
| 16 pair queries including setup and rebuild | 92.73 → 26.65 ms (3.48×) | 799.08 → 157.21 ms (5.08×) |
| 16 pair queries and density calls | 111.05 → 51.47 ms (2.16×) | 860.32 → 359.91 ms (2.39×) |

The inputs are deterministic particle snapshots with jitter and small prescribed displacements. The timing covers pair search and, in the last row, density. Force evaluation, integration, gravity and other collision work are outside the timing. Tests also exercise both directions of support crossing and cancellation of the volume-weighted discrete Laplacian with unequal particle masses.
