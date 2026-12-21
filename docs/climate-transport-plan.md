# Climate transport plan

Import `prepareClimateTransport` from `@dajiaohuang/orbcraft/simulation/planet-climate`.
The eight arrays returned by `createOutput()` must remain disjoint. Overlapping
views are rejected before any output is cleared.

`prepareClimateTransport(world)` prepares the equal-area grid, periodic longitude faces,
closed poles, ocean connectivity and volatile-compatible faces. It snapshots the world
parameters used by transport, including elevation, rotation and mixing coefficients.
Temperature, vapor, ice, driver streams, surface capacities and air capacity are read
on every call. Prepare a new plan after editing the snapshotted world inputs.

```ts
import {prepareClimateTransport} from '../src/simulation/climateTransportPlan'

const plan = prepareClimateTransport(world)
const output = plan.createOutput()
for (const frame of frames) {
  plan.run(frame.state, frame.drivers, frame.caps, frame.airCap, output)
  consume(output)
}
```

Passing the output overwrites all eight arrays and the adaptive time-step limit.
Call `run` without an output when retaining a frame. A plan keeps its own scratch
arrays for synchronous, sequential calls. The existing `climateTransport` entry point,
used by `stepClimate`, checks cached world inputs for edits and returns fresh outputs
on each call.

The plan retains FP64 arithmetic and the original accumulation order for paired
face transfers. Tests cover conservation of sensible heat, vapor and ice, longitude
wrap, closed polar faces, ocean and volatile boundaries, and changing capacities
and driver streams. The same transport kernel applies to offline and realtime calls.

## Benchmark

Run `rtk bun tools/benchmark-climate-transport.ts`. The tool compares all output arrays
and the time-step limit against the scalar implementation at `04404e0a` using 16 evolving
Earth states per case. It reports the median of nine rounds of 96 calls and alternates
implementation order. Timing covers transport only. Climate stepping for the input
sequence and parity checks run outside the timed loop.

Windows x64, Intel Core i9-14900KF, Bun 1.4.4. Times are milliseconds per 96 calls.

| Grid | Stream forcing | Scalar | Prepared, reused output | Existing entry point | Reuse speedup |
| --- | --- | ---: | ---: | ---: | ---: |
| 72 × 36 | Temperature-driven | 46.44 | 21.94 | 35.53 | 2.12× |
| 72 × 36 | Prescribed | 42.00 | 19.85 | 34.05 | 2.12× |
| 144 × 72 | Temperature-driven | 161.47 | 74.46 | 110.76 | 2.17× |
| 144 × 72 | Prescribed | 176.59 | 62.33 | 116.62 | 2.83× |

Preparation took 0.57–3.26 ms per plan. The existing entry point sped up 1.23–1.51×.
The measured transport-only speedup fell short of the 10× target.
