# Simulation realism, 0.28 round

This round audited the physical realism of `src/simulation` and `src/physics` against analytic solutions and published scaling laws. Each finding below gives the measurement, the formula and source of any change, before-and-after numbers on fixed inputs, and the cost. `tests/unit/sim-realism-0280.spec.ts` holds the regression tests and their error bounds.

**Scientific and illustrative parts.** The planet-force layer (`createPlanetForces`) remains an illustration. Its event shapes follow scaling laws, and its processes run on separate time-lapse clocks. The changes below calibrate *magnitudes* against observation, so the read-outs fall in the right range. They are not forecasts. The collision outcome law (`disruption`) is a fit to hydrocode simulations with about a factor-2 scatter in the disruption threshold. Treat its results as the expected outcome class, not a prediction for one specific impact.

All measurements: Windows x64, Bun 1.4.4, TypeScript backend unless stated. The scratch scripts that produced the tables are reproduced by the tests named in each section.

## 1. Seismic sources did not scale with the event

**Finding.** Every impact, quake and rift injected the same ground velocity per cell (`1.5 × strength` m/s, rift 0.6), whatever its size. The far field therefore grew only with the source area. A quake on a north-striking fault at (0°, 0°) on `material: 'rock'`, peak ground speed at 40° east and west over 5 animation seconds:

| Grid | Rupture half-length | Mw (this round's moment) | Before, m/s | After, m/s | Prague 2π·A/T, m/s |
| --- | --- | ---: | ---: | ---: | ---: |
| 512 × 256 | 1.1° | 8.56 | 2.33e-2 | 3.45e-3 | 2.51e-3 |
| 512 × 256 | 8° | 9.84 | 5.76e-2 | 2.16e-2 | (Ms saturates) |
| 256 × 128 | 4° | 9.24 | 5.16e-2 | 1.47e-2 | |
| 512 × 256 | 4° | 9.24 | 3.61e-2 | 1.60e-2 | |
| 1024 × 512 | 4° | 9.24 | 3.91e-2 | 1.64e-2 | |

- Between Mw 8.56 and 9.84 (moment × 84), the 40° amplitude grew 2.5× before and grows 6.3× after.
- Against the IASPEI surface-wave magnitude, log₁₀(A/T) = Ms − 3.3 − 1.66 log₁₀Δ, the Mw 8.56 event was 9.3× too strong before and is 1.4× after.
- The same event on 256 and 512 columns differed by 43 % before and 8 % after; 512 against 1024 is within 3 %.

The Prague formula describes 20 s waves while this field represents waves of 100 s and longer. The comparison is an order-of-magnitude check and not a calibration target.

**Change** (`src/simulation/planetForces/seismicSource.ts`):

- **Fault slip** (quake gesture, and the rupture that opens a rift):
  - Seismic moment M₀ = μ L W D. The length L and slip D = 3×10⁻⁵ L come from the gesture, as before.
  - The rupture width is W = min(L/2, T/sin δ). A thrust fault has T = 50 km and δ = 15°; a normal fault has T = 15 km and δ = 60° (Scholz 2002).
  - The rigidity is μ = ρ (c/0.92)², from the Rayleigh speed of a Poisson solid.
  - The radiated energy is E_s = M₀/(2×10⁴) (Kanamori 1977).
  - A Tohoku-like rupture (500 km, 15 m) gives Mw 9.1.
- **Impact**:
  - The impactor is inverted from the final crater with the π-group scaling of Collins, Melosh and Marcus (2005, eqs. 21, 22 and 27). It is a 3000 kg/m³ body at 45°, arriving at √(v_esc² + (12 km/s)²).
  - The seismic energy is E_s = 10⁻⁴ E_k (Schultz and Gault 1975).
  - Meteor Crater gives a 48 m impactor and 2.4×10¹⁶ J. Chicxulub gives 18 km and 1.3×10²⁴ J.
- **Coupling to the membrane field**:
  - The field's kinetic energy is ½ ρ H ∫ w_t² dA, where H = cT/2π (56 km for rock) is the depth that carries the energy of a 100 s Rayleigh wave.
  - A source is fixed by its velocity integral S = √(2 E_s A / (ρH)), where A is the physical source area (rupture L·W, or the transient crater).
  - S is spread over a footprint no narrower than half the reference wavelength (cT/2, 175 km). A sub-grid source therefore does not radiate the short waves that only a fine grid carries.
- **Elastic limit.** The source speed is capped at σ/(ρc): 26 m/s for rock and 1.9 m/s for ice. Beyond that the crust breaks instead of radiating.
- **Degree-0 mode.** The membrane equation leaves the uniform part of w and w_t with no restoring force. With calibrated (larger) impacts, that mode lifted the whole surface. Float32 rounding of the offset then kept a 4–5×10⁻⁴ m/s tremor alive indefinitely. In a 128 × 64 session with 30 random impacts, the shaking stalled at that level and never reached rest.
  - The area-weighted mean is now removed after steps that fired sources.
  - The discrete Laplacian of a constant is zero and its fluxes sum to zero, so no propagating mode changes.
  - The same session now reaches rest (0 m/s) within 70 animation seconds of the last event.

**Cost** (median of 9, `material: 'rock'`):

| Grid | Before | After |
| --- | --- | --- |
| 256 × 128, `apply` | quake 0.11 ms, impact 0.14 ms, rift 0.08 ms | 0.13, 0.17, 0.12 ms |
| 512 × 256, `apply` | 0.25, 0.34, 0.19 ms | 0.34, 0.36, 0.23 ms |
| `step` with live shaking, 256 / 512 | 0.470 / 2.09 ms | 0.472 / 2.13 ms |

**Behaviour change.**

- Far-field `shake` from quakes is now millimetres per second instead of centimetres. Large impacts are stronger than before, up to the elastic limit near the source.
- The front-speed test now measures the advance between 0.3 s and 0.6 s, because the band-limited source starts wider. The measured speed (32.8°/s against 28°/s expected) is unchanged.

## 2. Collisions shattered whatever the energy

**Finding.** `advanceCollisions` shattered any contact above `splitSpeed` (default 75 caller units per second, independent of size) into 5–12 pieces of random, comparable mass. Earth and a Mars-mass body meeting head-on at 10 km/s (SI, `maxFragments` 24) came apart into 24 pieces, the largest 13.8 % of the mass (fragment shares are seeded random draws). The scaling law for gravity-dominated bodies predicts that Earth keeps 97.9 %.

**Change.** A new `disruption` option (`src/simulation/disruption.ts`; off by default, so existing callers are unchanged) applies Leinhardt and Stewart (2012).

- **Specific impact energy:** Q_R = μv²/(2M) (eq. 1).
- **Head-on, equal-mass threshold:** Q*_RD = c\*(4/5)πρ₁G R_C1², with c\* = 1.9 and μ̄ = 0.36 (eq. 28).
- **Unequal masses:** Q*_RD × ((1+γ)²/4γ)^(2/3μ̄ − 1) (eq. 23).
- **Oblique impacts:** the interacting mass fraction gives Q'*_RD = Q*_RD (μ/μ_α)^(2 − 3μ̄/2) (eqs. 11, 12, 15).
- **Largest remnant:**
  - M_lr/M = 1 − Q_R/(2Q'*_RD) below 1.8 Q'*_RD (eq. 5);
  - 0.1 (Q_R/1.8Q'*_RD)^−1.5 above it (eq. 44).
- **Merge and hit-and-run:** contacts below the mutual escape speed merge. Grazing contacts (b > R_t/(R_t+R_p)) below the threshold bounce as hit-and-run.
- **Debris** follows N(>D) ∝ D^−2.85. No piece outweighs the remnant. Debris leaves at up to about twice the escape speed, and the rest of the energy is dissipated.
- **Density:** pass `density: 1000` with SI units to reproduce the published fits. The default uses the pair's own density, which raises Q*_RD by about 1.7 for rocky planets.

| Earth (target) and | Speed | Before (speed rule) | After: regime, Q_R/Q'*_RD, M_lr/M |
| --- | --- | --- | --- |
| Mars mass, head-on | 10 km/s | shatter, largest 0.138 | partial accretion, 0.042, 0.979 |
| Mars mass, 45° | 15 km/s | shatter, largest 0.129 | hit-and-run, 0.030, both intact |
| equal mass, head-on | 12 km/s | shatter, largest 0.138 | partial accretion, 0.281, 0.860 |
| equal mass, head-on | 40 km/s | shatter, largest 0.138 | super-catastrophic, 3.12, 0.044 |
| Moon mass | 5 km/s | shatter (5 km/s > `splitSpeed` 75 m/s) | merge (below v_esc 10.1 km/s) |

Equal Earth masses give Q*_RD = 6.4×10⁷ J/kg. Mass, centre of mass and momentum stay exact. Without gravity the option falls back to the speed rules, bit for bit. The seeded draws are the same with and without a plan, so the default path is unchanged. The cost is below the timing noise: 2–3 µs for a step with one contact.

## 3. Conservation of the wave solvers (verified, no change needed)

The shallow-water and seismic substeps run bit-identically in TypeScript and WebAssembly (`native/`), so they were measured, not modified.

**Volume.** Volume is exact: the relative change after 2×10⁵ model seconds is at most 4×10⁻¹⁶.

**Shallow-water energy.** This is a 4 km global ocean with a 1 m Gaussian bump, no bed drag and no damping, run for 2×10⁵ s (55 h). Over that time the energy ½ρgη² + ½ρh|u|² changes by:

| Grid | Equator | 60° N | 60° N with Coriolis |
| --- | --- | --- | --- |
| 128 × 64 | −3.5 % | −13.6 % | −13.9 % |
| 256 × 128 | −1.4 % | −6.6 % | −7.1 % |

The loss halves with resolution, so the scheme is first order. It equals 3 % of the energy e-fold of the default one-day damping (`waveDampingS`). Bound in the test: below 5 %.

**Seismic energy.** This is the membrane energy with Q = 10¹², so no physical attenuation, over 2×10⁵ s:

| Grid | Equator | 70° N |
| --- | --- | --- |
| 128 × 64 | −10 % | −29 % |
| 256 × 128 | −3 % | −10 % |

The polar loss comes from the reduced-row smoothing. It equals 0.4 % of the Q = 150 attenuation at 100 s. Bound in the test: below 1 %.

## 4. Tsunami amplitude on the shelf at coarse resolution (audited; needs other lines)

An equatorial N-wave (`tsunami`, radius 10°, bearing 90°) ran toward a coast at 30° E. The coast has a 1° continental slope (4000 → 150 m) and a 1° shelf (150 → 0 m). The table gives the peak `wave` within 24 seconds of model clock:

| Grid | Cell | Deep-water crest | Shelf crest (depth < 200 m) |
| --- | --- | ---: | ---: |
| 128 × 64 | 2.8° | 6.6 m | 2.1 m (× 0.31) |
| 256 × 128 | 1.4° | 6.7 m | no shelf cell on the profile |
| 512 × 256 | 0.7° | 7.2 m | 5.5 m (× 0.76) |
| 1024 × 512 | 0.35° | 8.4 m | 9.9 m (× 1.18) |

Green's law from 4000 m to the 150 m shelf predicts × 2.3. On the game's 256 × 128 grid, a real shelf (50–200 km wide) is one cell or none. The wave never shoals, and nearshore heights are low by a factor of 2–4 or more. The solver cannot fix this without the shelf. The sub-grid bathymetry that would let a coastal estimate (Green's law to a reference isobath, then Synolakis run-up) be applied belongs to the terrain and data lines. Until then, read `wave` at the coast of a coarse grid as a lower bound.

## Not changed this round

- **Storms** remain parametric Holland vortices with a potential intensity set by latitude and the sea-surface anomaly (see [planet forces](planet-forces.md)).
- **The pressure-pulse absorption** (`ABSORPTION` in `pulse.ts`) is an illustrative constant.
- **Volcano shaking** keeps its authored amplitude. It has no event energy to scale from.

## 需求 (requests to other lines)

1. **Rendering and game (`src/render`, `src/gpu`, Doomsday).**
   - Far-field `shake` is now physical, about 10⁻³ m/s at 40° for Mw 8.5. A linear ramp over 0..1 m/s will show almost nothing beyond the epicentral region.
   - Map it logarithmically, for example `log10(shake / 1e-5) / 5`, to keep the global ring visible. The probe text already prints m/s.
2. **Doomsday.** To show collision outcomes consistent with planetary physics, call `advanceCollisions` with `gravity: 6.674e-11`, `disruption: {density: 1000}` and a `maxFragments` of at least 24. An Earth–Mars encounter then leaves a remnant of about 98 % of the mass with a debris swarm. The film's "illustrative" label can stay for the visuals.
3. **Terrain and data (`src/terrain`, `src/data`).** Provide per-cell sub-grid shelf statistics when resampling elevation to a force grid. The useful set is the shallowest wet depth, the shelf width and the slope to the coast. The fluid layer could then report a Green's-law coastal amplitude and a run-up estimate. See finding 4.
4. **Native kernels (`native/`).** None are needed for this round. The degree-0 removal runs after the kernel call, on the shared arrays.
