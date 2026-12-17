# Multiple scattering on the CPU

`multipleScattering(profile, sunAltitudeDeg, viewAltitudeDeg, relativeAzimuthDeg, orders, samples)` returns linear RGB radiance, view transmittance, and each scattering order from the `@dajiaohuang/orbcraft/simulation` entry point. The defaults are four orders and 24 quadrature samples. The first order uses the directional spherical calculation. Higher orders use an eight-stream angular mean with isotropic redistribution in a stratified column.

For each layer and colour channel, the solver computes four half-layer transmission factors. Each factor serves a pair of opposite directions and every higher order. The solver retains the original direction traversal and per-order arithmetic. At the maximum 256 samples the transmission table uses 24 KiB per call and replaces a 6 KiB optical-depth array.

Run `rtk bun tools/perf/simulation-0280.ts` to evaluate 96 synthetic sky directions. The script reports the median of 15 runs after warm-up, with a checksum of radiance, transmittance and each order's Float64 bytes. Three Windows/Bun 1.4.4 processes per revision produced these ranges.

| Orders and samples | Before | After | Checksum |
| --- | ---: | ---: | ---: |
| 4 orders, 24 samples | 9.30–9.57 ms | 8.07–8.24 ms | 426821633 |
| 12 orders, 48 samples | 46.52–52.45 ms | 35.91–36.09 ms | 731793932 |

The timings characterize this synthetic CPU workload. The regression tests compare a one-layer zenith column with its analytic eight-stream recurrence and verify that extending a twilight solve preserves the earlier orders.
