# Periodic 3D Minkowski Levermore M1 on CUDA (FP64)

Reusable CUDA double-precision periodic 3D Minkowski transparent Levermore M1 finite-volume Rusanov solver (`m1_periodic.cu`, `M1PeriodicCuda`) and standalone CLI executable `native/radiation-cuda/m1-cuda.exe`.

## Contract

```text
native/radiation-cuda/m1-cuda.exe <input.bin> <output.bin> <nx> <ny> <nz> <dx> <dy> <dz> <dt> <steps>
```

- **Data layout**: raw little-endian IEEE-754 `f64` Structure-of-Arrays `[E block, Fx block, Fy block, Fz block]` of length `4 * nx * ny * nz` (`32 * nx * ny * nz` bytes), with `p = (i * ny + j) * nz + k`.
- **Update**: simultaneous uniform 3D Rusanov step (`c = 1`, periodic boundaries on all axes, `n_axis == 1` axes skipped without roundoff) using Levermore M1 `m1PressureTensor` (`src/physics/relativity/radM1Closure.ts`) computed via dimensionless normalization `F / E` so `1e-200 .. 1e+200` scales do not underflow or overflow.
- **No fast math**: kernels are compiled with `--std=c++17 --fmad=false` (verified zero `fma`, `approx`, or `ftz` instructions in PTX) and host code with MSVC `/fp:precise`.
- **Validation & errors**: rejects invalid CLI arguments, non-positive grid dimensions, non-positive `dx/dy/dz`, negative `dt`, CFL violations (`dt/dx + dt/dy + dt/dz > 1.0`), input file size mismatches, CUDA driver/device failures, and non-realizable radiation states (`NaN`/`Inf`, `E <= 0`, `|F|/E > 1 + tol`) at step 0 or any evolved step without writing `output.bin` and with zero CPU fallback.
- Set `ORBCRAFT_M1_CUDA_TIMING=1` to emit a single JSON timing line on `stdout`; otherwise `stdout` is empty on success.

## Reproducible Build

```powershell
rtk proxy bun native/radiation-cuda/build.ts
```

- `build.ts` compiles `kernels/m1_periodic.cu` via `nvcc` (if on `CUDA_PATH`/`PATH`) or NVRTC (`ORBCRAFT_NVRTC`, `CUDA_PATH`, or Python `torch/lib` / `nvidia/cuda_nvrtc`) into `ptx/m1_periodic.compute_{75,86,89,120}.ptx` (+ `ptx.sha256` and `build/m1_periodic.sm_120.cubin`), embeds them into `build/m1_embedded_kernels.h`, and compiles `src/m1_cuda.cpp` + `src/main.cpp` with MSVC `cl.exe` (discovered via `vswhere.exe` / standard Visual Studio paths) + Windows 10/11 SDK into `native/radiation-cuda/m1-cuda.exe` (gitignored).
- `bun native/radiation-cuda/build.ts check` verifies `ptx.sha256`.
- `m1-cuda.exe` requires only the NVIDIA display driver (`nvcuda.dll`) at runtime.

## Validation & RTX 5070 Ti Timings

Run:

```powershell
rtk proxy bun native/radiation-cuda/validate.ts
```

Validated on **NVIDIA GeForce RTX 5070 Ti** (`sm_120`, CUDA driver 13.3 / 13030, NVRTC 12.8, MSVC 14.50.35717, Windows 10 WDDM):

- **Parity vs TS `m1PressureTensor` (`levermore`)**: max relative error `1.2e-16 .. 5.0e-16` across 3D, prime-dimension 3D, 1D (`x/y/z`), 2D (`xz`), `1x1x1`, `0`-step, and `0`-`dt` runs.
- **Exact streaming limit**: bit-exact (`0` ULP error) over 32-cell periodic wraps with `1e20` contrast pulse along `+x`, `-y`, `+z`; `< 1e-13` relative error for 60-step diagonal `|F|/E = 1` streaming.
- **Extreme scales & symmetries**: `< 1e-13` relative error at `1e-200` and `1e+200`, mirror parity `< 1e-13`, and conservation `< 1e-13` over 1000 GPU-resident steps on `64x64x64`.
- **Error rejections**: 13/13 CLI, CFL, file-size, and realizability failure cases exited non-zero with diagnostic `stderr` and no output file written.
- **Benchmarks (`sm_120` CUBIN, GPU-resident multi-step)**:
  - `32x32x32` × 200 steps: `5.98 ms` kernel (`0.0299 ms/step`, `1,096 Mcell-steps/s`, `129.5×` vs TS CPU `3.87 ms/step`); `148 ms` warm subprocess wall (`~106 ms` WDDM CUDA context setup).
  - `64x64x64` × 100 steps: `18.37 ms` kernel (`0.1837 ms/step`, `1,427 Mcell-steps/s`, `161.2×` vs TS CPU `29.62 ms/step`); `188 ms` warm subprocess wall.
  - `128x128x128` × 50 steps: `67.77 ms` kernel (`1.3555 ms/step`, `1,547 Mcell-steps/s`); `337 ms` warm subprocess wall.
  - `256x256x256` × 20 steps (`16.78M` cells): `213.42 ms` kernel (`10.67 ms/step`, `1,572 Mcell-steps/s`); `1,113 ms` warm subprocess wall.

## Limits

- Periodic 3D Minkowski transparent Levermore M1 only (no metric, opacity/source terms, or non-periodic boundaries).
- Realizability tolerance is `8 * DBL_EPSILON` (`~1.78e-15`) at step 0 and `64 * DBL_EPSILON` (`~1.42e-14`) for `step > 0` to accommodate binary64 rounding on diagonal `|F|/E = 1` streaming without mutating `U`.
- GPU memory requirement is `14 * 8 = 112 bytes/cell` (`Ua + Ub + P`) plus host file buffer (`32 bytes/cell`).
- Only RTX 5070 Ti (`sm_120`, Windows WDDM) was measured; `compute_{75,86,89,120}` PTX targets are embedded for older devices but not tested on hardware.
