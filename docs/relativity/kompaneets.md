# Kompaneets Photon Redistribution, Stiff Evolution, Equilibria & Feedback

`src/physics/relativity/kompaneets.ts` provides ten complementary capabilities for isotropic thermal Comptonization that extend the explicit reference solvers in [`compton.ts`](compton.md) (`thermalComptonize`, `comptonizeIntensity`, `exchangeComptonEnergy`) without duplicating them.

All functions operate on strictly increasing positive frequency edges `frequencyEdgesHz` in Hz, evaluate spectra at arithmetic bin centers $\nu_{c,i} = \frac{1}{2}(\nu_i + \nu_{i+1})$ with exact $x^2$-volume cell weights $V_{\nu,i} = \frac{\Delta \nu_i}{3}(\nu_i^2 + \nu_i \nu_{i+1} + \nu_{i+1}^2)$, preserve caller-owned inputs, and throw `RangeError` on invalid grids, negative occupations, or exhausted solver budgets.

## Numbered Public Capability List & Domain Limits

1. **`convertKompaneetsSpectrum`** — Bidirectional conversion among dimensionless photon occupation $n$, isotropic specific intensity $I_\nu = \frac{2h\nu^3}{c^2} n$ ($\text{W m}^{-2}\text{ Hz}^{-1}\text{ sr}^{-1}$), spectral energy density $u_\nu = \frac{4\pi}{c} I_\nu$ ($\text{J m}^{-3}\text{ Hz}^{-1}$), and spectral photon number density $n_\nu = \frac{8\pi\nu^2}{c^3} n$ ($\text{m}^{-3}\text{ Hz}^{-1}$), plus optional dimensionless $x = h\nu/(k_B T_e)$.
   - *Domain limits*: Assumes an isotropic, unpolarized radiation field evaluated at arithmetic bin centers on a finite positive frequency grid; values outside IEEE-754 finite range throw `RangeError`.

2. **`measureKompaneetsMoments`** — Exact discrete quadrature of photon number density $N_\gamma$ ($\text{m}^{-3}$), radiation energy density $u_r$ ($\text{J m}^{-3}$), exact quartic-edge energy density, mean photon energy $\langle h\nu \rangle$, effective temperature $(u_r / a_{\text{rad}})^{1/4}$, peak intensity frequency, and per-bin brightness temperature $T_b(\nu_{c,i}) = h\nu_{c,i} / [k_B \ln(1 + 1/n_i)]$.
   - *Domain limits*: Piecewise-constant occupation per bin; bolometric accuracy relative to continuum integrals depends on band coverage and resolution $\Delta\nu / \nu$.

3. **`solveBoseEinsteinEquilibrium`** — Constructs Planck ($\mu = 0$), Bose–Einstein ($\mu \ge 0$), and Wien ($e^{-(x+\mu)}$) equilibria; solves the inverse problem for $\mu(N_\gamma, T_e)$ at fixed temperature; and solves the closed-cell joint equilibrium $(T_{\text{eq}}, \mu_{\text{eq}})$ conserving both photon number $N_\gamma$ and total electron-plus-radiation energy $u_r + f n_e k_B T_e$.
   - *Domain limits*: Requires $\mu \ge 0$ for Bose–Einstein equilibria. When $N_\gamma$ exceeds the finite-band $\mu = 0$ Planck capacity, sets $\mu = 0$, flags `condensed: true`, and reports the excess `condensateExcessM3` rather than solving sub-grid condensate kinetics.

4. **`solveComptonTemperature`** — Solves for the exact discrete Compton equilibrium temperature $T_C$ where the net conservative Kompaneets electron–photon energy transfer vanishes ($\dot{u}_{r,\text{Compton}}(T_C) = 0$), including the nonlinear $n^2$ stimulated-scattering term, alongside the analytic continuum estimate $T_{C,\text{cont}} = \frac{h}{4k_B} \frac{\int \nu^4 n(1+n)\,d\nu}{\int \nu^3 n\,d\nu}$ and the linear ($n^2=0$) shift.
   - *Domain limits*: Nonrelativistic Kompaneets limit ($h\nu \ll m_e c^2$, $k_B T_C \ll m_e c^2$); requires a non-empty spectrum with at least 2 bins. Spectra whose occupation cannot cool at low $T_e$ or upscatter at high $T_e$ on a finite reflecting grid (e.g., uniform occupation $n_i = C > 0$) have no finite discrete $T_C$ and throw `RangeError`.

5. **`evaluateSpectralBoundary`** — Evaluates conservative Chang–Cooper boundary fluxes $F_0$ (lower edge) and $F_N$ (upper edge) for `'reflecting'`, `'dirichlet'` (fixed occupation), `'thermalBath'` (Planck/Bose–Einstein wall at $T_b, \mu_b$), `'outflow'` (one-way zero-ghost escape sink), and `'flux'` (prescribed `fluxPerComptonY` or `photonFluxM3S`).
   - *Domain limits*: Optional `ghostFrequencyHz` must lie strictly outside the domain ($<\nu_0$ for lower, $>\nu_N$ for upper). Default ghost placement evaluates the boundary state at the domain edge with half-cell separation $\frac{1}{2}\Delta\nu_{\text{adj}}$ so matched thermal baths produce exact zero flux.

6. **`evaluateKompaneetsTendency`** — Computes instantaneous Chang–Cooper face fluxes $F_{i+1/2}$, cell tendencies $\partial n_i / \partial y$, boundary fluxes, and exact discrete photon-number and energy exchange rates decomposed into spontaneous linear (diffusion + recoil) and nonlinear stimulated ($n^2$) contributions, with optional volumetric sources, escape, and physical $\text{W m}^{-3}$ electron/photon heating powers.
   - *Domain limits*: Instantaneous operator evaluation only; valid in the Fokker–Planck Kompaneets regime ($h\nu \ll m_e c^2$, $k_B T_e \ll m_e c^2$, and resolved bins $\Delta\nu/\nu \ll 1$ for continuum accuracy).

7. **`analyzeStimulatedScattering`** — Quantifies stimulated (induced) Compton scattering dominance: per-bin brightness-to-electron temperature ratio $T_b / T_e$, per-face stimulated flux fraction, crossover frequency where $n = 1$, continuum diffusive/recoil/stimulated rate breakdown, induced-to-spontaneous electron heating ratio ($|\dot{E}_{\text{stim}}| / |\dot{E}_{\text{recoil}}|$), induced cascade timescale in Compton $y$, and physical induced electron heating power ($\text{W m}^{-3}$).
   - *Domain limits*: Classical isotropic Kompaneets limit without relativistic Klein–Nishina corrections, double-Compton emission, or anisotropic narrow-beam induced beaming corrections.

8. **`evolveKompaneetsStiff`** — Unconditionally stable implicit conservative time integrator (`'tr-bdf2'` L-stable 2nd-order default or `'backward-euler'` 1st-order) using an $O(N)$ tridiagonal damped Newton–Raphson solver with positivity preservation ($n_i \ge 0$), optional `relativeTolerance` adaptive step control, configurable spectral boundaries, volumetric sources/escape, and `includeStimulated` toggle.
   - *Domain limits*: Fixed nonrelativistic Maxwellian electron temperature $T_e$; no spatial transport or angular dependence. Outward prescribed `flux` boundaries that drain empty cells below zero throw `RangeError` on step underflow.

9. **`evolveKompaneetsCoupled`** — Self-consistently evolves the coupled photon occupation and electron temperature $T_e(t)$ on a fixed physical frequency grid using an $O(N)$ bordered-tridiagonal (Schur-complement) implicit Newton solver with exact analytical $\partial/\partial T_e$ derivatives, supporting constant or callback `externalElectronHeatingWm3`, configurable `heatCapacityFactor`, open spectral boundaries, photon sources, and escape.
   - *Domain limits*: Homogeneous, isotropic single-temperature nonrelativistic electron plasma ($k_B T_e \ll m_e c^2$) without electron-positron pair production, bremsstrahlung/synchrotron emission, or bulk fluid advection.

10. **`solveKompaneetsSteadyState`** — Solves directly for the steady-state spectrum ($\partial n/\partial y = 0$) of open or source-escape Comptonizing media (e.g., unsaturated thermal Comptonization with soft-photon injection and escape), using a single exact tridiagonal solve in the linear case and damped Newton with pseudo-transient continuation fallback in the stimulated nonlinear case, returning steady moments and the Compton energy amplification factor $A_C$.
    - *Domain limits*: Closed reflecting systems without escape require an initial spectrum (returning its conserved-number equilibrium); open injection with zero escape and no absorbing/outflow boundary has no steady state and throws `RangeError`.

## Verification

Run `rtk bun test ./tests/unit/relativity-kompaneets.test.ts` to execute the ten scientific test suites covering round-trip spectral conversions, Stefan–Boltzmann blackbody moments, Bose–Einstein chemical potential and condensation, discrete Compton equilibrium temperatures, boundary equilibria, operator conservation and decomposition, stimulated heating scaling, 2nd-order stiff convergence and long-time equilibration against `compton.ts`, coupled closed-cell and external-heating energy conservation, and steady-state Comptonization.
