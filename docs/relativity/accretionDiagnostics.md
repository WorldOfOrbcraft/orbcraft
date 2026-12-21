# Accretion and Jet-Formation Diagnostics for `KerrFluid3D`

Entry point: `src/physics/relativity/accretionDiagnostics.ts` (re-exporting `accretionDiagnosticsCore.ts`, `accretionDiagnosticsLocal.ts`, `accretionDiagnosticsShells.ts`, and `accretionDiagnosticsTemporal.ts`).

This module provides **10 distinct, nonduplicative physical diagnostics** for evaluating magnetized accretion flows and testing whether long-run 3D GRMHD evolutions on `KerrFluid3D` develop sustained relativistic jets. All calculations run in CPU `binary64` directly on existing `KerrFluid3D` spherical-coordinate grids $(x^1, x^2, x^3) = (r, \theta, \phi)$ with $r > 0$, $\theta \in (0, \pi)$, $0 < \Delta\phi \le 2\pi$, in geometric units $G = c = 1$, metric signature $(-, +, +, +)$, and Heaviside–Lorentz electromagnetic units ($p_{\text{mag}} = b^2/2$, no $4\pi$ in $T^{\mu\nu}$).

The diagnostics measure numerical simulation states; they do not evolve the spacetime, alter `KerrFluid3D` state, or infer a jet from instantaneous or floored quantities alone.

## Shared Conventions and Grid Constraints

- **Comoving orthonormal magnetic field**: At each cell, the spatial metric is Cholesky-factored ($\gamma = L L^T$) into the solver's Eulerian orthonormal frame ($\tilde{\mathbf{v}} = L^T \mathbf{v}$, $\tilde{\mathbf{B}} = L^T \mathbf{B}$) and Lorentz-boosted to the fluid rest frame:
  $$\mathbf{b}_{\text{co}} = \frac{\tilde{\mathbf{B}}}{W} + \frac{W}{W + 1}(\tilde{\mathbf{v}}\cdot\tilde{\mathbf{B}})\tilde{\mathbf{v}}, \qquad |\mathbf{b}_{\text{co}}|^2 \equiv b^2.$$
- **Stress–energy split**: On any radial shell, $T^r_t = T^r_{t,\text{HD}} + T^r_{t,\text{EM}}$ with $T^r_{t,\text{HD}} = \rho h u^r u_t$ and $T^r_{t,\text{EM}} = b^2 u^r u_t - b^r b_t$, weighted by $\sqrt{-g}\,\Delta\theta\,\Delta\phi = \alpha\sqrt{\gamma}\,\Delta\theta\,\Delta\phi$.
- **Spherical ghost-cell cutout**: `KerrFluid3D` uses `NG = 2` ghost cells per axis, so `sphericalKerrSchildMetric` grids must keep $r_{\min} > 1.5\,\Delta r$ and polar cutouts $\theta_{\min} > 1.5\,\Delta\theta$, $\pi - \theta_{\max} > 1.5\,\Delta\theta$. Diagnostics explicitly report `hasPolarCutout`, `azimuthalCoverage`, and `solidAngleCoverage` rather than silently assuming full $4\pi$ coverage.

---

## Numbered Capabilities, Public Functions, and Limits

### 1. MRI Quality Factors — `measureMriQualityFactors`

- **Public API**: `measureMriQualityFactors(solver, options?)`, constants `MRI_TARGET_Q_THETA = 10`, `MRI_TARGET_Q_PHI = 20`.
- **Physics**: Evaluates fastest-growing magnetorotational instability (MRI) resolution quality factors in the accretion disk body (Hawley, Guan & Krolik 2011; Porth et al. 2019):
  $$Q_\theta = \frac{2\pi\, v_{A,\theta}}{|\Omega|\,\Delta s_\theta}, \qquad Q_\phi = \frac{2\pi\, v_{A,\phi}}{|\Omega|\,\Delta s_\phi}, \qquad v_{A,i} = \frac{|b_{\text{co},i}|}{\sqrt{\rho h + b^2}},$$
  with $\Omega = u^\phi / u^t$ and proper cell widths $\Delta s_\theta = \sqrt{\gamma_{\theta\theta}}\Delta\theta$, $\Delta s_\phi = \sqrt{\gamma_{\phi\phi}}\Delta\phi$. Returns baryon-mass-weighted and volume-weighted means, weighted quantiles (`p10`, `p50`, `p90`), resolved mass/volume fractions, per-radius profiles, and `isMriResolved`.
- **Limits**:
  - `isMriResolved` ($Q_\theta \ge 10$ and $Q_\phi \ge 20$) is a necessary resolution heuristic for linear MRI modes, not proof of converged nonlinear MHD turbulence.
  - Cells with $|\Omega| \le \text{minOmega}$ are excluded and tallied in `lowOmegaCells` so non-rotating atmosphere cannot inflate $Q$.
  - On non-orthogonal Kerr–Schild slices ($a \ne 0$, $\gamma_{r\phi} \ne 0$), $b_{\text{co},3}$ is the orthonormal toroidal component orthogonal to $(r,\theta)$ and $\Delta s_\phi = \sqrt{\gamma_{\phi\phi}}\Delta\phi$ is the Eulerian coordinate cell width.

### 2. Magnetization Structure & Regimes — `measureMagnetizationProfile`

- **Public API**: `measureMagnetizationProfile(solver, options?)`.
- **Physics**: Tracks **both** cold magnetization $\sigma_{\text{cold}} = b^2 / \rho$ (standard EHT/GRMHD jet-funnel convention) and hot magnetization $\sigma_{\text{hot}} = b^2 / (\rho h)$ (matching `KerrFluid3D.diagnostics().maxMagnetization`). Partitions proper volume and rest mass into `funnel` ($\sigma_{\text{cold}} \ge 1$), `sheath` ($0.1 \le \sigma_{\text{cold}} < 1$), and `disk` ($\sigma_{\text{cold}} < 0.1$) regimes, computes polar-to-equatorial contrast, and reports `floorExcludedMax` separately from raw `max`.
- **Limits**:
  - Ideal GRMHD with density floors can produce arbitrarily high $\sigma_{\text{cold}}$ in floor-dominated polar cells; `floorExcludedMax` flags clean non-floor maxima, but floor physics itself cannot model true force-free pair-production funnels.
  - When a grid has a polar cutout, the inner polar funnel axis ($\theta < \theta_{\min}$) is not simulated.

### 3. Plasma Beta & Magnetic Energy Partition — `measurePlasmaBetaProfile`

- **Public API**: `measurePlasmaBetaProfile(solver, options?)`.
- **Physics**: Computes local $\beta = 2p/b^2$ and $\beta^{-1} = b^2/(2p)$, volume-integrated $\beta_{\text{int}} = \int p\sqrt{\gamma}\,d^3x / \int (b^2/2)\sqrt{\gamma}\,d^3x$, mass-weighted harmonic $\beta = 1 / \langle\beta^{-1}\rangle_\rho$, weighted $\beta$ quantiles over magnetized cells, magnetically dominated ($\beta < 1$) volume/mass fractions, disk vs. polar integrated $\beta$, and exact comoving poloidal/toroidal magnetic energy decomposition ($E_{\text{pol}} + E_{\text{tor}} \equiv E_{\text{total}}$).
- **Limits**:
  - Single-fluid ideal-gas pressure $p$ is used; two-temperature electron–ion thermodynamics and radiation pressure are not included in $\beta$.
  - On spinning Kerr–Schild slices ($\gamma_{r\phi} \ne 0$), relativistic rotation across a radial field produces a physical comoving toroidal component $b_{\text{co},3}$ even when coordinate $B^\phi = 0$.

### 4. Unbound Outflow & Relativistic Bernoulli / Lorentz — `measureUnboundOutflow`

- **Public API**: `measureUnboundOutflow(solver, options?)`.
- **Physics**: Classifies radially outward flow ($u^r > 0$) under three nested relativistic unboundness criteria on a stationary Kerr background:
  1. Hydrodynamic Bernoulli: $-h u_t > 1$,
  2. Total MHD energy-per-baryon: $\mu = -T^r_t / (\rho u^r) > 1$ (captures Poynting-dominated outflows that are hydrodynamically bound yet magnetically unbound),
  3. Geodesic kinetic unboundness: $-u_t > 1$.
  At the extraction shell, computes unbound mass outflow, EM and matter power, and the flux-weighted asymptotic Lorentz factor estimate $\langle\mu\rangle = \int(-T^r_t)\sqrt{-g}\,d\theta\,d\phi / \int(\rho u^r)\sqrt{-g}\,d\theta\,d\phi$. Excludes near-floor cells by default (`excludeNearFloor = true`) and separately reports `nearFloorUnboundCells`.
- **Limits**:
  - Bernoulli / $\mu$ criteria assume a stationary background and neglect radiative cooling or future dissipation/entrainment outside the extraction radius; $\langle\mu\rangle$ is an upper-bound asymptotic Lorentz factor if all magnetic and thermal energy converts cleanly to bulk kinetic energy.
  - Evaluating near the outer boundary can be affected by outflow boundary reflections on small radial domains.

### 5. Accretion-Normalized Jet & Wind Efficiencies — `measureAccretionEfficiency`

- **Public API**: `measureAccretionEfficiency(solver, options)`.
- **Physics**: Evaluates horizon-shell rest-mass accretion $\dot{M}_H = -\int \rho u^r \sqrt{-g}\,d\theta\,d\phi$, inward Killing energy flux $\dot{E}_H = \int T^r_t \sqrt{-g}\,d\theta\,d\phi$, electromagnetic and hydrodynamic efficiencies satisfying $\eta_{\text{tot}} = \eta_{\text{EM}} + \eta_{\text{HD}} = 1 - \dot{E}_H / \dot{M}_H$, specific angular momentum inflow $j_{\text{in}} = \dot{J}_{\text{in}} / \dot{M}_H$, the instantaneous Gammie–Shapiro–McKinney (2004) spin-up parameter $s = j_{\text{in}}/M - 2\chi(1 - \eta_{\text{tot}})$, and outer-shell polar jet efficiency normalized to $\dot{M}_H$.
- **Limits**:
  - Instantaneous $\dot{M}_H$ fluctuates strongly in turbulent flows; pass a time-averaged `referenceAccretionRate` for multi-orbit efficiency averages. When net horizon flow is non-accreting ($\dot{M}_{\text{ref}} \le 0$), `validAccretion` is `false` and efficiencies return `NaN`.
  - `spinUpParameter` is an instantaneous fixed-metric diagnostic; `KerrFluid3D` does not evolve black-hole mass or spin.

### 6. Polar-Angle Shell Decomposition & Collimation — `measureAngularShellProfile`

- **Public API**: `measureAngularShellProfile(solver, options?)`.
- **Physics**: Produces per-$\theta$-bin profiles across one or more radial shells, decomposes every flux channel into exact sub-cell-weighted `jet`, `wind`, and `disk` angular zones (whose sum equals the shell total to floating-point roundoff), and computes symmetric 50% and 90% enclosed outward-EM-power collimation half-angles (`emPowerHalfAngle50`, `emPowerHalfAngle90`) and corresponding cylindrical jet radii $R = r\sin\theta$.
- **Limits**:
  - Collimation angles are defined only when positive outward electromagnetic power exists on the shell (`NaN` otherwise) and are bounded below by the polar cutout angle $\theta_{\min}$.
  - Shell quadratures use instantaneous cell-centre primitives, not staggered Riemann face fluxes.

### 7. Hemispherical & Azimuthal Fourier Asymmetries — `measureAccretionAsymmetries`

- **Public API**: `measureAccretionAsymmetries(solver, options?)`.
- **Physics**: Splits mass inflow/outflow, EM power, net power, unsigned/signed magnetic flux, and volumetric rest mass into north ($\theta < \pi/2$) and south ($\theta > \pi/2$) hemispheres with exact sub-cell overlap weights across $\theta = \pi/2$, reporting normalized asymmetry indices $(N - S)/(|N| + |S|) \in [-1, 1]$. Computes Parseval-exact azimuthal DFT mode spectra ($m = 0, 1, 2, \dots, \lfloor n_\phi/2\rfloor$) for shell density, shell magnetic pressure, shell EM flux, and volumetric density, reporting single-sided modal amplitudes, phases, and `nonAxisymmetricPowerFraction`.
- **Limits**:
  - Grids with $n_\phi < 8$ trigger `coarseAzimuthalWarning = true` because Nyquist cutoff ($m_{\max} = \lfloor n_\phi/2\rfloor$) cannot resolve non-axisymmetric turbulence or higher-order kink/spiral structure.
  - On azimuthal wedges ($\Delta\phi < 2\pi$), harmonic index $m$ is a harmonic of the wedge span; `effectiveWavenumber = 2πm / Δφ` reports the corresponding full-circle wavenumber.

### 8. Sustained Outflow vs. Startup Transient Classifier — `analyzeSustainedOutflow`

- **Public API**: `captureAccretionTimeSample(solver, options)`, `analyzeSustainedOutflow(samples, options?)`.
- **Physics**: Separates genuine sustained relativistic outflow from initial relaxation spikes or short-duration runs by excluding a burn-in transient window, enforcing causal light-crossing duration ($t_{\text{end}} - t_{\text{start}} \ge |r_{\text{out}} - r_{\text{in}}|$ by default), evaluating trapezoidal time-weighted duty cycles for outer polar EM power, net power, and unbound mass outflow, comparing late-half vs. early-half post-transient power and late-to-peak decay ratio, and verifying radial propagation from horizon to outer shell. Classifies time series into `'sustained' | 'transient-decaying' | 'intermittent' | 'no-outflow' | 'insufficient-duration'` with explicit `reasons`.
- **Limits**:
  - Classification thresholds (`minDutyCycle`, `minLateToEarlyRatio`, `minLateToPeakRatio`, `minRadialPropagationRatio`) are diagnostic criteria; passing `'sustained'` over a short multiple of the light-crossing time still does not substitute for multi-viscous-time or multi-resolution convergence studies.
  - Sparse temporal sampling can miss short intermittent dropouts between snapshots.

### 9. MAD Magnetic Flux Saturation & Horizon Arrest — `measureMadState`

- **Public API**: `measureMadState(solver, options)`, constants `MAD_FLUX_THRESHOLD_GAUSSIAN = 50`, `MAD_FLUX_THRESHOLD_HL = 50 / √(4π) ≈ 14.1047`, `BZ_SPLIT_MONOPOLE_KAPPA = 1 / (6π)`.
- **Physics**: Integrates one-hemisphere unsigned horizon magnetic flux $\Phi_{\text{BH,HL}} = \frac{1}{2}\iint |\sqrt{\gamma} B^r|\,d\theta\,d\phi$, signed net flux $\Phi_{\text{net}}$ and `monopoleLeakage`, dimensionless flux in both Heaviside–Lorentz ($\phi_{\text{BH,HL}} = \Phi_{\text{BH,HL}} / \sqrt{\dot{M} M^2}$) and Gaussian TNM11 conventions ($\phi_{\text{BH,G}} = \sqrt{4\pi}\,\phi_{\text{BH,HL}}$), wedge-scaled `fullAzimuthPhiBhGaussian`, MAD regime (`'sane' | 'intermediate' | 'mad' | 'no-accretion'`), equatorial magnetic-to-total pressure barrier ratio $\int p_{\text{mag}}\,dA / \int (p + p_{\text{mag}} + p_{\text{ram}})\,dA$, azimuthal flux-eruption contrast $\max_k|\Phi_k| / \text{mean}_k|\Phi_k|$, and force-free Blandford–Znajek reference power $P_{\text{BZ,HL}} = \kappa\,\Omega_H^2\,\Phi_{\text{BH,HL}}^2\,f(\omega_H)$ using the Tchekhovskoy, Narayan & McKinney (2010) spin factor $f(\omega_H) = 1 + 1.38\omega_H^2 - 9.2\omega_H^4$.
- **Limits**:
  - `fullAzimuthPhiBhGaussian` extrapolates an azimuthal wedge ($\Delta\phi < 2\pi$) assuming azimuthal periodicity; real MAD flux-eruption interchange modes are strongly non-axisymmetric ($m = 1, 2$) and require full $2\pi$ azimuthal domains.
  - The canonical $\phi_{\text{MAD,G}} \approx 50$ threshold depends moderately on disk scale height $H/R$, adiabatic index $\Gamma$, and black-hole spin.
  - `bzReferencePowerHl` assumes optimal force-free impedance matching ($\Omega_F / \Omega_H = 1/2$) and a split-monopole geometry factor $\kappa = 1/(6\pi)$ by default.

### 10. Mass, Energy, Angular-Momentum & Floor Conservation Audit — `auditAccretionConservation`

- **Public API**: `captureConservationSnapshot(solver)`, `auditAccretionConservation(solver, options?)`.
- **Physics**: Audits numerical trustworthiness of long-run simulations across four layers:
  1. Exact solver Riemann-face conservation budget residuals (`solver.diagnostics().budgetResidual`) for all 8 evolved variables,
  2. Dimensionless normalized magnetic divergence $\max|\nabla\cdot(\sqrt{\gamma}\mathbf{B})| / S_{\text{rms}}$, where $S_{\text{cell}} = \sqrt{\gamma}(|B^1|/\Delta x^1 + |B^2|/\Delta x^2 + |B^3|/\Delta x^3)$ has the exact coordinate dimensions of $\nabla\cdot(\sqrt{\gamma}\mathbf{B})$,
  3. Spatial floor-contamination fractions (`nearFloorVolumeFraction`, `nearFloorMassFraction`, `nearFloorEnergyFraction`, and `polarFunnelNearFloorVolumeFraction`),
  4. Optional multi-snapshot interval closure (`intervalAudit`) comparing $\Delta M$, $\Delta E$, and $\Delta L_\phi$ against trapezoidal cell-centre boundary outflow integrals and `radiationTotals`.
- **Limits**:
  - `solverResiduals` checks the solver's exact Riemann-face budget (expected $\sim 10^{-15}$–$10^{-11}$), whereas `intervalAudit` uses cell-centre midpoint boundary fluxes and trapezoidal time integration, so `intervalAudit` carries $O(\Delta x, \Delta t)$ discretization offset and is a cross-check rather than a machine-precision identity.
  - Passing conservation checks verifies numerical consistency of the discretized PDEs, not physical completeness or spatial convergence.

---

## Example Usage on a Magnetized Kerr Torus

```ts
import {
  analyzeSustainedOutflow,
  auditAccretionConservation,
  captureAccretionTimeSample,
  captureConservationSnapshot,
  measureAccretionAsymmetries,
  measureAccretionEfficiency,
  measureAngularShellProfile,
  measureMadState,
  measureMagnetizationProfile,
  measureMriQualityFactors,
  measurePlasmaBetaProfile,
  measureUnboundOutflow,
} from './src/physics/relativity/accretionDiagnostics'
import {idealGasEos3D} from './src/physics/relativity/kerrFluidPhysics'
import {KerrFluid3D} from './src/physics/relativity/kerrFluidSolver'
import {createKerrTorus, initializeKerrTorus} from './src/physics/relativity/kerrTorus'

const mass = 1, spin = 0.9
const torus = createKerrTorus({
  mass, spin, innerRadius: 8, pressureMaximumRadius: 12, gamma: 4 / 3,
  magneticAmplitude: 0.12, atmosphere: {density: 1e-4, pressure: 1e-6},
})
const solver = new KerrFluid3D({
  metric: torus.metric, eos: idealGasEos3D(torus.gamma),
  domain: {x1: [1.3, 25.3], x2: [0.4, Math.PI - 0.4], x3: [0, 2 * Math.PI]},
  cells: [28, 12, 8],
  boundary: {x3: {low: {kind: 'periodic'}, high: {kind: 'periodic'}}},
  floors: {density: 1e-5, pressure: 1e-7},
  divergenceControl: 'uct', integrator: 'rk2', reconstruction: 'minmod', cfl: 0.25,
})
initializeKerrTorus(solver, torus)

const timeSamples = [captureAccretionTimeSample(solver, {mass, spin})]
const conservation = [captureConservationSnapshot(solver)]
for (let step = 1; step <= 24; step++) {
  solver.step()
  if (step % 4 === 0) {
    timeSamples.push(captureAccretionTimeSample(solver, {mass, spin}))
    conservation.push(captureConservationSnapshot(solver))
  }
}

const report = {
  mri: measureMriQualityFactors(solver),
  magnetization: measureMagnetizationProfile(solver),
  plasmaBeta: measurePlasmaBetaProfile(solver),
  unbound: measureUnboundOutflow(solver),
  efficiency: measureAccretionEfficiency(solver, {mass, spin}),
  angularShells: measureAngularShellProfile(solver),
  asymmetries: measureAccretionAsymmetries(solver),
  persistence: analyzeSustainedOutflow(timeSamples),
  mad: measureMadState(solver, {mass, spin}),
  conservation: auditAccretionConservation(solver, {snapshots: conservation}),
}
```

---

## Validation Summary

Verified via `rtk bun test --timeout 30000 tests/unit/relativity-accretionDiagnostics.test.ts` (15 tests, 190 assertions) and `rtk bun run check`:

| Capability | Analytical / Controlled Invariants Validated | Magnetized Kerr Torus Behavior Observed |
| --- | --- | --- |
| 1. MRI quality factors | Linear $2\times$ scaling when doubling $(n_\theta, n_\phi)$; zero-rotation cells tallied in `lowOmegaCells`; unmagnetized flow returns $Q = 0$ | 3D perturbed torus ($28\times 12\times 8$, $t = 5.24\,M$): $Q_\theta \approx 0.078$, $Q_\phi \approx 0.0043$ (`isMriResolved: false`, honestly flagging coarse weak-field grid) |
| 2. Magnetization | Regime volume & mass fractions sum to $1$ ($<10^{-13}$); $\sigma_{\text{cold}} \ge \sigma_{\text{hot}}$; `floorExcludedMax` isolates non-floor peaks | Clean peak $\sigma_{\text{cold}} \approx 7.7\times 10^{-6}$, $\sigma_{\text{hot}} \approx 7.7\times 10^{-6}$ at $t = 5.24\,M$ |
| 3. Plasma beta | $\beta_{\text{int}}\beta^{-1}_{\text{int}} = 1$ ($<10^{-13}$); comoving $E_{\text{pol}} + E_{\text{tor}} = E_{\text{tot}}$ ($<10^{-14}$) on spinning Kerr–Schild ($a=0.9$) | Toroidal magnetic energy fraction grows from $0.038\%$ ($t=0$) to $2.26\%$ ($t=5.24\,M$) and $34.8\%$ ($t=25\,M$) via differential shear winding |
| 4. Unbound outflow | Bound torus yields 0 hydro unbound cells; separates hydro-unbound, MHD-only Poynting-unbound ($\mu > 1$, $-hu_t < 1$), geodesic-unbound, and near-floor cells | Bound torus at $t = 5.24\,M$ has 0 unbound cells |
| 5. Efficiencies | Matches `measureKerrTorusHorizonFlux` to $<10^{-13}$; $\eta_{\text{tot}} = \eta_{\text{EM}} + \eta_{\text{HD}} = 1 - \dot{E}/\dot{M}$; non-accreting shell returns `validAccretion: false` | $\dot{M}_H \approx 0.0112$, $\eta_{\text{HD}} \approx 0.143$, $\eta_{\text{EM}} \approx 0$ before loop accretion |
| 6. Angular shells | `jet + wind + disk` equals shell totals across all flux channels ($<10^{-12}$); polar EM profile yields strictly smaller $\theta_{50}$ than equatorial profile | Torus-peak ($r \approx 12\,M$) outward EM power sits near equator ($\theta_{50} \approx 1.46\text{ rad}$), not a polar jet |
| 7. Asymmetries | Exact recovery of injected $m=1,2$ amplitudes/phases, Parseval power fraction ($<10^{-12}$), and N/S asymmetry index; axisymmetric torus keeps $<10^{-12}$ symmetry through $t=25\,M$ | 1% $m=1$ pressure perturbation grows non-axisymmetric density power from initial seed while preserving N/S symmetry ($|A_{\text{NS}}| < 10^{-15}$) |
| 8. Sustained vs. transient | Exercises all 5 classifications (`sustained`, `transient-decaying`, `intermittent`, `no-outflow`, `insufficient-duration`) and causal crossing check | $t = 5.24\,M$ run returns `'insufficient-duration'` ($< 23.1\,M$ crossing time); $t = 25\,M$ (139 RK2 steps) weak-field run honestly returns `'no-outflow'` |
| 9. MAD state | Exact $\phi_{\text{BH,G}} = \sqrt{4\pi}\phi_{\text{BH,HL}}$; wedge invariance ($\Delta\phi = \pi$ vs. $2\pi$); split-monopole SANE → intermediate → MAD transitions; exact TNM10 BZ benchmark | $\phi_{\text{BH,G}}$ rises from $4.5\times 10^{-9}$ ($t=5.24\,M$) to $3.6\times 10^{-5}$ ($t=25\,M$), remaining `'sane'` |
| 10. Conservation audit | UCT residuals $< 10^{-11}$, normalized $\max|\nabla\cdot(\sqrt{\gamma}\mathbf{B})| < 10^{-12}$; explicit warning when `divergenceControl === 'none'` | Through 139 RK2 steps ($t = 25\,M$): mass residual $-5.0\times 10^{-16}$, energy residual $-1.1\times 10^{-15}$, normalized $\nabla\cdot B = 9.6\times 10^{-15}$, interval $\Delta M/\Delta E$ closure mismatch $< 0.06\%$ |
