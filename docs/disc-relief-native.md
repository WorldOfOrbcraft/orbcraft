# Disc relief on Rust/WASM

`createDiscRelief` (src/gpu/discs/relief.ts) turns a whole-globe cell DEM into two signed slope bytes per cell
(east, north; 128 flat, 254 steps per unit rise over run). Its hot loop now runs in
`native/compute/disc_relief.rs` (src/native/discRelief.ts loads it, a chunk imported on demand since 0.44) and produces **the same bytes** as the
TypeScript path through `visitGridSlopes`, which stays as the fallback. The input and output types are unchanged.

## Contract

- Same arithmetic, operation for operation: central differences in metres, one-sided beside a missing value, the
  seam wrapped (cell registration over 360°), pole rows one-sided, the water plane testing the original neighbour for
  missing data before clipping it, `exaggeration` applied after the quotient.
- No transcendental functions in Rust. JavaScript computes the per-row east-west spacing `dx` and the north-south
  spacing `dy` with the expression `visitGridSlopes` uses (`Math.cos`), so V8/JSC against libm `cos` cannot differ.
  Rust divides by `2·dx` (an exact doubling), as TypeScript does.
- `pack` reproduces `128 + min(127, max(-127, Math.round(254 * s)))` with JavaScript's half-toward-+∞ rounding, and
  128 for a non-finite slope (overflow to ±∞, ∞ × 0). It is branch-free: on real relief the rounding direction is
  noise, and the branch cost 40 % of the time on the Moon (707 → 436 ms at 8192 × 4096 before the other changes).
- Missing: not finite, or equal to `noData` (default −32768 for `Int16Array`). For a plain array anything that is not
  a number becomes NaN, which is how `Number.isFinite` already treats it in TypeScript.

## Memory

The grid streams through WebAssembly in bands of rows of about 256 KiB of input, each with one halo row above and
below, in the source sample type (Int16 and Float32 bands are copied as they are; other typed arrays and plain arrays
as f64). Nothing holds a full copy of the input; the output is the one `Uint8Array` of 2 × width × height bytes that
the TypeScript path allocates as well. The instance's memory stays at 1.4–1.7 MiB for an 8192 × 4096 grid (WASM
memory never shrinks, so the band bound is also the lifetime bound).

Peak RSS growth over the loaded input, one call in a fresh Bun process, 8192 × 4096 (64 MiB of output either way):

| case | TypeScript | Rust/WASM | WASM memory |
| --- | --- | --- | --- |
| Moon, LOLA Int16 | 65.5 MiB | 66.8 MiB | 1.63 MiB |
| Earth, ETOPO Float32 (NaN holes) | 65.3 MiB | 68.4 MiB | 1.50 MiB |
| synthetic Float64 with holes | 65.7 MiB | 68.7 MiB | 1.38 MiB |

## Choosing the path

`useDiscReliefNative(cells)` picks the kernel when WebAssembly exists and either the module is already compiled in this
realm or the grid has at least 512 × 256 cells (`DISC_RELIEF_NATIVE_COLD_CELLS`). Compiling costs about 4 ms once per
realm. Cold, single call, fresh process:

| grid | Bun TS | Bun WASM | Node TS | Node WASM |
| --- | --- | --- | --- | --- |
| 256 × 128 | 2.7 ms | 4.8 ms | 4.3 ms | 3.5 ms |
| 512 × 256 | 5.7 ms | 6.4 ms | 9.7 ms | 5.7 ms |
| 1024 × 512 | 16 ms | 12 ms | 24 ms | 11 ms |

Once compiled the kernel was faster at every size measured, 16 × 8 upward, so small grids use it then. Without
WebAssembly, or if the module fails to compile, the TypeScript path runs. The module compiles from its base64 in any
realm, workers included (checked with a Bun worker: same bytes, 1.6 MiB instance in the worker).

## Loading (0.44, 0.45)

Since 0.44 the kernel is not in the first load of `./gpu/planet-discs`. src/native/discRelief.ts and its base64
(about 17 kB of gzip) are a chunk of their own, imported on demand:

- `createDiscRelief` with `backend` 'auto' or 'wasm' on a grid of at least `DISC_RELIEF_NATIVE_COLD_CELLS` starts the
  import and returns at once from the TypeScript path, which gives the same bytes. Calls after the chunk has loaded
  use the kernel, compiled synchronously on the first of them.
- `loadDiscReliefKernel()` imports the chunk and resolves to true, or to false where the realm has no WebAssembly. It
  rejects if the chunk cannot be fetched; a later call tries again. `discReliefKernelLoaded()` says whether it has
  loaded. A page that wants the kernel for its first large relief awaits this once before the call.
- 0.45: `loadDiscReliefKernel({compile: true})` also compiles and instantiates the WebAssembly asynchronously
  (`WebAssembly.compile`), so the first call no longer compiles on the calling thread. It resolves to whether an
  instance exists. A failed compile leaves the synchronous path in charge, as before.
- 0.45: `preloadKernels([loadDiscReliefKernel, …])` (`./view` or `./raster`) runs these loaders with
  `{compile: true}` after the first paint, in idle time. When to use it: docs/guides/gpu.md#preload-kernels.

Measured on the machine below, Bun 1.4.4 from source, 2048 × 1024 synthetic cells, three fresh processes each: the
first call after `loadDiscReliefKernel()` took 28.7–29.3 ms and after `loadDiscReliefKernel({compile: true})`
26.1–26.8 ms (the second call 23.0–23.3 ms in both). `{compile: true}` itself took about 3 ms, off the calling path. In
a browser it also takes the chunk's fetch off the first call; that was not measured here.

## Measurements

Windows 10, Intel i9-14900KF, Bun 1.4.4 and Node 24.14.1. Other agents were building on the same machine, so absolute
times vary by about ±10 %; each row compares both paths in alternation on the same input. The real inputs:

- Moon: `moon.i16`, LOLA LDEM 64 ppd area-averaged to 8192 × 4096 (Solar source pack), no water;
- Earth: ETOPO 2022 60″ surface relief at 12288 × 6144 Int16 (worldoforbcraft elevation tiles), area-averaged ×⅔ to
  8192 × 4096, water plane 0 m; also as Float32 with NaN holes and no water ("dry");
- Venus: Magellan GTDR topography, 8192 × 4096 with its own −32768 gaps (2.78 M missing cells, real missing data);
- synthetic: Mars-radius relief with negative basins, a seam cliff, polar spikes and 3 % missing cells in 4 × 4
  clusters (Float32 NaN with water −1000 m and ×2; Float64 with `noData` 0).

4096 and 1024 levels are box averages of the 8192 grids that ignore missing cells. `.local/disc-relief-native/prepare.ts`
builds them (they are not committed).

Every case: 0 different bytes against the TypeScript path, and the input unchanged. Medians of warm runs, one process
for all cases (`rtk proxy bun tools/perf/disc-relief-native.ts 5`):

| case | Bun TS ms | Bun WASM ms | × | Node TS ms | Node WASM ms | × |
| --- | --- | --- | --- | --- | --- | --- |
| Earth 1024 Int16 + water | 8.6 | 3.0 | 2.9 | 6.7 | 2.4 | 2.8 |
| Moon 1024 Int16 | 36.6 | 5.8 | 6.3 | 19.5 | 4.7 | 4.2 |
| Venus 1024 Int16 (gaps) | 17.4 | 5.4 | 3.2 | 18.5 | 4.5 | 4.1 |
| synthetic 1024 f32 holes | 11.4 | 3.0 | 3.7 | 16.3 | 2.6 | 6.2 |
| Earth 4096 Int16 + water | 113 | 45 | 2.5 | 111 | 36 | 3.1 |
| Earth 4096 f32 dry | 350 | 101 | 3.5 | 294 | 109 | 2.7 |
| Moon 4096 Int16 | 259 | 92 | 2.8 | 357 | 109 | 3.3 |
| Venus 4096 Int16 (gaps) | 257 | 93 | 2.8 | 237 | 68 | 3.5 |
| synthetic 4096 f64 holes | 315 | 101 | 3.1 | 222 | 83 | 2.7 |
| Earth 8192 Int16 + water | 446 | 176 | 2.5 | 423 | 136 | 3.1 |
| Earth 8192 f32 dry | 1323 | 387 | 3.4 | 1192 | 471 | 2.5 |
| Moon 8192 Int16 | 1058 | 372 | 2.8 | 1112 | 303 | 3.7 |
| Moon 8192 Int16 ×4 | 1052 | 401 | 2.6 | 1151 | 342 | 3.4 |
| Venus 8192 Int16 (gaps) | 874 | 323 | 2.7 | 969 | 285 | 3.4 |
| synthetic 8192 f32 holes | 604 | 195 | 3.1 | 412 | 161 | 2.6 |
| synthetic 8192 f64 holes | 1047 | 386 | 2.7 | 979 | 375 | 2.6 |

In that table the TypeScript visitor has seen every sample type and is polymorphic, as in an application that shades
several datasets. A single cold call in a fresh process (monomorphic TypeScript, WASM compile included) at 8192 × 4096
in Bun: Moon 746 → 350 ms, Earth Int16 334 → 183 ms, Earth Float32 683 → 438 ms, Venus 669 → 326 ms, synthetic
Float32 with water 205 → 185 ms.

Tried and measured, not kept:

- `f64x2` SIMD for the two quotients and the packing: 510 ms against 320 ms scalar on the Moon 8192 (lane building
  and extraction cost more than the paired division saved).
- A separate Int16 path that skips `is_finite`: no measurable change.
- Band sizes from 64 KiB to 16 MiB: within noise (320–345 ms on the Moon 8192); 256 KiB keeps the instance smallest.

## Reproduce

```sh
rtk proxy bun .local/disc-relief-native/prepare.ts          # real levels (needs the Solar and Earth sources)
rtk proxy bun test tests/unit/disc-relief-native.spec.ts tests/unit/disc-relief.spec.ts
rtk proxy bun tools/perf/disc-relief-native.ts 5
rtk proxy bun tools/perf/disc-relief-native.ts --memory="moon-8192 i16" --path=native   # or --path=ts
rtk proxy bun native/build.ts build disc_relief             # after editing the crate
```
