# Grey M1 radiation stage performance

Run from the repository root with Bun and Git.

```powershell
rtk proxy bun tools/benchmark-radiation-stage.ts
```

The benchmark loads the stage source from commit `74a7154f` using `git show`. Both implementations use the same checkout dependencies and receive the same inputs. The workload is a periodic 32 × 24 × 16 grid with Levermore closure, nonzero shift, off-diagonal spatial metric, and nonzero spatial and temporal derivatives. Two deterministic fixtures vary both the metric and the radiation state. The benchmark checks recovered moments, all four RHS components at every cell, the Courant rate, and integrated metric work for exact equality on both fixtures before timing.

Each measurement builds a fresh stage, samples the grid, applies periodic fluxes, and reads the diagnostics. The second measurement also creates the metric samples and initializes the conserved radiation inputs inside the timer. Both measurements alternate fixture and implementation order and report the median of 24 samples per implementation after eight warm-up pairs.

| Timed scope | `74a7154f` | Optimized | Speedup |
| --- | ---: | ---: | ---: |
| Stage including construction | 20.383 ms | 2.450 ms | 8.32× |
| Input setup and stage | 30.062 ms | 13.186 ms | 2.28× |

Measured on Windows x64 with Bun 1.4.4 and an Intel Core i9-14900KF. The stage came below the 10× target. The timing covers the radiation stage and its fixture setup. It excludes BSSN evolution, GRMHD evolution, and implicit matter exchange.

The stage uses one metric validation, one spatial Cholesky factorization, and one local M1 pressure tensor per cell. It stores the densitized fluxes and speeds in three packed Float64 arrays at 120 bytes per cell, plus the public RHS objects. The flux sweep reuses each cell's densitized fluxes across adjacent faces. The operation order in the realizability check, streaming closure, source contractions, and periodic RHS updates preserves the reference results.

The regression suite compares all three closures with the pointwise evaluator. It covers exact and near streaming, a metric object overwritten between samples, changed radiation and geometry, noncubic periodic wrapping, weighted stage updates, and error handling before the stage records work.
