# Observables from finite-radius Psi4

Import the functions below from `src/physics/relativity/waveObservables.ts`. Supply snapshots from `extractVacuumPsi4Sphere` and the simulation time for each snapshot.

1. `collectFinitePsi4` transposes four or more chronological snapshots of a fixed sphere into complex mode histories. It verifies the center, coordinate radius and mode inventory and copies the samples.
2. `retimePsi4` forms radius-weighted curvature `r Ψ₄` and retarded time `u = t − r*`. The default uses `r* = r` and the extraction coordinate radius. Supply an areal radius and a mass `M > 0` to use `r* = r + 2M log(r/(2M) − 1)` outside `2M`.
3. `extrapolatePsi4` linearly interpolates each sphere onto a caller-supplied retarded grid within their common coverage. It fits each complex mode component to `a + b/r` with equal sphere weights and returns `a` as an estimate at infinity.
4. `synthesizeWave` sums spin-weight −2 harmonics at the supplied colatitude and azimuth in radians. It returns the two components of the selected curvature, news or strain field at the recorded times.
5. `psi4ToNews` applies one fixed-frequency integration to retarded, radius-weighted or extrapolated curvature. It returns `r ∂h/∂u` in the chosen geometric units.
6. `psi4ToStrain` applies two fixed-frequency integrations to the same curvature. It returns `r h` in the chosen geometric units.
7. `waveEnergyFlux` returns outward `dE/du = Σ |Nₗₘ|²/(16π)` at the news samples.
8. `waveAngularMomentumZFlux` returns outward `dJz/du = Σ m Im(conj(Nₗₘ) Hₗₘ)/(16π)` for strain `H` and news `N` on identical times and modes. Use the same input curvature and cutoff for both. For `H ∝ exp(−iωu)` with positive `ω`, positive `m` carries positive `Jz`.
9. `projectDetectorStrain` computes `F₊ h₊ + F× h×` using supplied constant antenna factors in the same polarization basis. Apply distance scaling before projection for a dimensionless detector strain.
10. `scaleWaveStrainToSI` converts times in total-mass units to seconds and multiplies `r h/M` by `GM/(c² D)` for distance `D` in metres. The time origin is preserved.

## Conventions and limits

For powers of two with at least 16 samples the default integrator uses a
binary64 radix-2 FFT without padding. Other records of 128 samples or more
use Bluestein convolution with a shared kernel across modes. Only the
convolution is padded. The frequency bins, cutoff and output length stay
on the original grid. Shorter non-power-of-two records use direct summation.
Pass `'direct'` as the third argument to `psi4ToStrain` or `psi4ToNews`
to reproduce direct summation. Run `rtk proxy bun tools/benchmark-wave-integration.ts`
for the same 2048 complex samples on both paths with elementwise validation.
Append `2047` to exercise the non-power-of-two path including plan construction.

- The field convention is `h = h₊ − i h×`, `Ψ₄ = ∂²h/∂u²`, with harmonics proportional to `exp(i m φ)`. Both fluxes use the supplied modes only, in the extraction frame, with `G = c = 1`. Single-sphere results use a wave-zone approximation.
- Use a common frame, extraction center, time coordinate and mode inventory across spheres. The extrapolation uses a first-order fit with a static radius per sphere. Its accuracy depends on radius leverage, gauge, sampling and wave-zone coverage. The Schwarzschild delay is an approximation when applied to a dynamical spacetime. [Boyle and Mroué](https://arxiv.org/abs/0905.3177)
- Fixed-frequency integration takes uniformly spaced complex samples and an angular cutoff in radians per simulation time unit, up to Nyquist. It replaces the magnitude of frequencies below the cutoff with the cutoff, preserves the frequency sign, sets the DC bin to zero and assigns the even-length Nyquist bin positive frequency. Inverse factors are `1/(iω)` for news and `−1/ω²` for strain. The direct DFT costs quadratic time per mode and is intended for short records. Condition the input for a periodic transform if needed. Finite-record leakage, edge effects and suppression of low-frequency content limit accuracy, including recovery of memory and integration constants. [Reisswig and Pollney](https://arxiv.org/abs/1006.1632)
- SI conversion assumes total-mass normalization and uses the mass and distance provided by the caller. Detector projection models a constant response in a specified polarization basis. The tests use analytic synthetic signals and establish numerical behavior for those cases.
