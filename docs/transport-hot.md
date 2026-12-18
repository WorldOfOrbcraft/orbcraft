# Surface transport hot path

How `createSurfaceTransport` (`src/simulation/surfaceTransport.ts`, contract in [surface-transport.md](surface-transport.md)) spends its time, what was changed to make it faster and smaller, and what was measured and not kept. Public API, return values, the `revision` and `active` rules, `checkpoint`, seam and pole handling and the idle path did not change.

## Layout

`surfaceTransport.ts` keeps the public types and functions and composes the passes in `src/simulation/transport/`:

| File | Holds |
| --- | --- |
| `grid.ts` | Cell-centre sine and cosine, strain stencil widths and chords. Immutable, shared by every engine of one grid size (a `WeakRef` cache). |
| `state.ts` | One engine's planes and per-row spans (`wLo/wHi` wind, `dLo/dHi` displaced, `pLo/pHi` published, `kLo/kHi` this frame's work), the wind scan, and `RowRing`. |
| `advect.ts` | The semi-Lagrangian sweep: midpoint back-trajectory, bilinear wind at the midpoint, Catmull-Rom offsets at the foot. |
| `mix.ts` | Shear-enhanced mixing, background relaxation, snap and limit, encoding and publication. |
| `series.ts` | Small-angle sine, cosine, arctangent and arcsine, and an integer floor. |
| `tuning.ts` | Tuning validation and the substep count. |

A frame is `scanWind` → `markWindRows` → `advectSweep` × substeps → `smoothStrain` → `relaxAndEncode` → `publish` (only when something moved by at least `settleRad`, or once when everything settled). Each pass visits only its rows' spans, so a storm costs what it covers.

## What made it faster

The sweep was three quarters of a frame. One cell is a single chain of dependent operations several hundred cycles long (square roots, divisions, two sine and cosine pairs, the foot's coordinates, 48 multiply-adds), so a loop that finishes a whole cell per iteration runs at the latency of that chain. Changing the compiler did not help: the same loop built from Rust to WASM ran as fast as the JIT's (see below).

1. **Three passes per row.** `midpoints`, `feet` and `interpolate` each run over the row's wind span and hand over through row buffers (11 × width numbers, shared by all engines). Their iterations are short and independent, so the processor overlaps neighbouring cells.
2. **Series instead of library calls.** The angles in the loop are a few cells. Sine and cosine use Horner form with multiplications only (the old nested form chained ten divisions). The foot's grid coordinates are taken relative to its cell, `atan` of the east-west ratio and `asin` of the latitude difference, by series when the ratio is below 0.1 and the difference below 0.05 rad; farther feet, near the poles or under extreme winds, use `Math.atan2` and `Math.asin` on the absolute position as before. The displacement angle in `relaxAndEncode` uses the arctangent series when it is below about 0.1 rad.
3. **Integer floor** for grid coordinates, kept in a register by the JIT.

Each series is exact to a few units in the last place over its range (`tests/unit/transport-hot.spec.ts` checks below 5e-16).

## What made it smaller

The old engine kept second planes (`qx, qy, qz`, 24 bytes a cell) for the advection and the mixing results and a `mixW` plane (4 bytes a cell). Both passes read only rows near the row they write:

- a foot's 4 × 4 stencil lies at most `ceil(√2 · fastest wind · substep / radius / row height) + 2` rows from its cell (the bilinear wind at the midpoint is at most √2 times the fastest cell wind);
- the mixing stencil reads rows `y - 1` to `y + 1`.

`RowRing` holds a pass's new rows and copies a row over the offsets only when a later row takes its slot, which no row that still reads it can do. The advection ring has `reach + 1` rows (`reach` is that bound plus one row of margin, 6 rows on 512 × 256 under normal winds; up to the whole grid when the substep cap lets arcs grow), the mixing ring two rows, and the mixing weights one Float32 row. Both rings are shared by every engine and shrink back after an extreme frame. The results are bit for bit those of full second planes (tested for the advection with the reach the engine computes and for the mixing against the two-plane pass, at poles and across the seam).

| Per engine | before | now |
| --- | --- | --- |
| idle (no wind yet) | 8 bytes a cell + spans | same |
| after the first wind | 68 bytes a cell (8.5 MiB at 512 × 256) | 40 bytes a cell (5.0 MiB at 512 × 256) |
| shared by all engines | none | row rings and buffers, about 0.15 MiB at 512 wide |

## Measurements

i9-14900KF, Bun 1.4.4, single thread, JIT warm (first 60 frames left out), 60 fps frames, machine shared with other work. Frame time of `engine.advance` alone, median of the steady frames.

| Grid | Scene | before (ms) | now (ms) | now p95 | first frame now |
| --- | --- | --- | --- | --- | --- |
| 256 × 128 | global jets (wind in every cell) | 6.08 | 3.45 | 4.31 | 3.68 |
| 256 × 128 | three storms | 0.99 | 0.61 | 0.75 | 0.85 |
| 256 × 128 | polar storm and seam impact, then calm | 1.96 | 1.26 | 2.52 | 1.48 |
| 512 × 256 | global jets | 24.07 | 14.17 | 15.67 | 15.24 |
| 512 × 256 | three storms | 4.16 | 2.47 | 2.63 | 2.93 |
| 512 × 256 | polar storm and seam impact, then calm | 7.97 | 5.62 | 10.93 | 4.49 |
| 512 × 256 | idle | 0.11 | 0.10 | | |

"Before" is the single-file engine as it stood on 2026-12-18 (a copy is in `.local/transport-hot/baseline/`), run in the same process on the same wind sequences. On 512 × 256 global jets the passes take: scan 0.17 ms, advection 9.2, mixing 0.8, relax and encode 4.0.

**Accuracy against the old engine.** Over every frame of every scene above, the largest difference in a published `east` or `north` value is 3.0e-8 rad on 512 × 256 and 1.5e-8 rad on 256 × 128: one unit in the last place of the Float32 output at those magnitudes, from the series' last-bit differences. The `revision` sequence and `active` are identical. The analytic tests of `tests/unit/surface-transport.spec.ts` (uniform drift, solid-body rotation about four axes, polar vortex, convergence, mixing law, seam and pole continuity) pass unchanged.

**Cold start.** No kernel, no module beyond the TypeScript files; the first windy frame allocates the engine's planes and, once per realm, the shared rings and row buffers (under 0.2 MiB).

## Rust/WASM: measured, not kept

The three-pass sweep was also written in Rust (`rustc --target wasm32-unknown-unknown -C opt-level=3`, built with `native/build.ts`), with the loader copying the wind, spans, dirty rows and the offsets of dirty rows in and the wind-span rows out per call. Same scenes and wind sequences, copies included:

| Grid | Scene | TS (ms) | WASM (ms) | ratio |
| --- | --- | --- | --- | --- |
| 256 × 128 | global jets | 3.56 | 3.82 | 0.93 |
| 256 × 128 | three storms | 0.64 | 0.72 | 0.88 |
| 512 × 256 | global jets | 14.17 | 15.51 | 0.91 |
| 512 × 256 | three storms | 2.53 | 2.95 | 0.86 |
| 512 × 256 | polar and seam | 6.91 | 7.13 | 0.97 |

Before the three-pass restructuring, the one-pass loop measured 23.7 ms in TypeScript and 23.3 ms in WASM on 512 × 256 global jets. The loop is bound by its dependency chain, which both compilers produce alike; WASM adds the copies, 3 to 8 MiB of instance memory and a 36 KB module, and its library `atan2`/`asin` differ from the JavaScript ones in the last bits. No kernel is in the tree. The source, loader and results are kept in `.local/transport-hot/wasm/` for a later look (SIMD, or moving relax and encode into the same call to save a copy).

## Remaining costs

- `relaxAndEncode` is 4 ms of a 512 × 256 global frame: one `Math.atan2` per displaced cell where the displacement is large (jets saturate near the 1.4 rad limit), plus the blend's square root and division. It is also most of the decay after the wind stops.
- The idle frame still scans the wind (0.1 ms at 512 × 256); it publishes and allocates nothing.
- A row's wind span runs from its first to its last windy cell, so two storms on one row also visit the calm cells between them; those cost a comparison each.
- Everything is single-threaded on the calling thread. A worker split by row bands would need the rings per worker and halo rows of `reach`.

## Reproduce

```sh
rtk proxy bun test tests/unit/surface-transport.spec.ts tests/unit/force-preview.spec.ts tests/unit/transport-hot.spec.ts
rtk proxy bun tools/perf/transport-hot.ts --json .local/transport-hot/perf.json   # engine and per-pass times, memory, idle
rtk proxy bun .local/transport-hot/compare.ts                                    # against the pre-split engine (local only)
```
