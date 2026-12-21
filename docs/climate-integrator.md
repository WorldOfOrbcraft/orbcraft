# Adaptive climate integration

`advanceClimate` prepares layer capacities, heat and conductance, static timestep
limits, and sunlight and transport geometry once per driver-free call. It reuses
transport, flux and power buffers across substeps and alternates between two
private state buffers. The input remains available to the caller and each call
returns independent storage.

The prepared loop uses the same explicit equations, face order, dynamic
timestep limits, and accumulation order as `stepClimate`. The two loops share
the transport implementation and phase projection. The trajectory tests
compare both loops, and the benchmark compares the complete result against
commit `30d78bdd`, including accepted steps, final state, budget, forcing, and
residuals. Updating the step equations requires updating both loops.

Calls with a driver use `stepClimate` for each substep. The driver receives
fresh state columns and can edit the world during the callback. The explicit
path preserves the timing of material validation, those edits, and the
subsequent flux calculations. Calls requiring step diagnostics can continue to
use `stepClimate`.

## Reproduce the measurements

```sh
rtk proxy bun tools/benchmark-climate-integrator.ts
rtk proxy bun test tests/unit/climate-integrator-perf.test.ts tests/unit/planet-climate.test.ts tests/unit/climate-transport-plan.test.ts
```

The benchmark extracts the pinned source into a temporary directory. Both
implementations receive freshly generated copies of the same 72 × 36
seed-1 scenarios. Earth uses daily mean sunlight and Titan uses instantaneous
sunlight. The driver cases add shading and surface heat and update the world's
haze in place. Each interval spans 127.5 initial accepted timesteps and allows
the solver to adapt thereafter.

The benchmark checks five duration prefixes and every timed result for exact
equality, including signed zeros. It warms both implementations and alternates
their order across seven timed samples. Timings include integration, preparation
and budgets. Scenario construction and source loading occur outside the timed
interval.

## Measured results

Median end-to-end time on Windows x64, Bun 1.4.4, Intel Core i9-14900KF.

| Scenario | Driver | Accepted steps | Baseline | Current | Speedup |
| --- | --- | ---: | ---: | ---: | ---: |
| Earth | Absent | 113 | 269.94 ms | 62.26 ms | 4.34× |
| Titan | Absent | 128 | 373.90 ms | 59.94 ms | 6.24× |
| Earth | Editing haze | 113 | 336.06 ms | 282.43 ms | 1.19× |
| Titan | Editing haze | 128 | 360.15 ms | 269.21 ms | 1.34× |

All measured FP64 results matched the pinned baseline. With the driver absent,
the absolute energy residual was 0.01987 J/m² for Earth and 0.00003431 J/m² for
Titan. The absolute volatile residual was 1.35 × 10⁻⁹ kg/m² for Earth and
5.91 × 10⁻¹² kg/m² for Titan.

The driver-free path fell short of 10× on both scenarios. It still evaluates
transport, radiation and volatile exchange on every accepted substep. The
driver path validates live material properties each step and gains from
removing temporary validation arrays. These timings cover CPU integrations
over the stated intervals. A short call can spend a larger share of its time
preparing the grid.
