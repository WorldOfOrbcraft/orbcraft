# Frequency-Dependent Accretion Plasma Opacity & Matter–Radiation Interaction

Public entry point: `src/physics/relativity/plasmaOpacity.ts` (re-exporting `plasmaOpacityTypes.ts`,
`plasmaOpacityMicrophysics.ts`, `plasmaOpacityMixture.ts`, `plasmaOpacityTransport.ts`, and
`plasmaOpacityMultigroup.ts`). Wiring into `src/physics/relativity.ts` is left to the root barrel owner.

All microphysical calculations run on the CPU in binary64 using **SI units** ($\mathrm{m}$, $\mathrm{kg}$,
$\mathrm{s}$, $\mathrm{K}$, $\mathrm{J}$, $\mathrm{W}$, $\mathrm{Hz}$, $\mathrm{sr}$) with no React,
application-database, or Earth-dataset dependencies. Existing shared primitives are reused directly rather
than duplicated: `planckSpecificIntensity` and `TransferMedium` (`transfer.ts`), `FREE_FREE_COEFFICIENT_SI`
and `freeFreeAbsorption` (`transferMedia.ts`), `gaussKronrod15` and `integrateAdaptive`
(`transferQuadrature.ts`), `planckBandFraction` and `RadiationBand` (`radiationBands.ts`), and
`RadM1ThermalModel` (`radM1Types.ts`).

## Numbered Supported Public Capabilities

1. **Plasma composition, Saha H/He ionization, and microscopic state** (`plasmaState`, `sahaHydrogenHelium`,
   `normalizeComposition`, `SOLAR_COMPOSITION`, `PURE_HYDROGEN_COMPOSITION`).
   Maps macroscopic $(\rho\,[\mathrm{kg\,m^{-3}}], T\,[\mathrm{K}])$ and elemental mass fractions $(X, Y, Z)$
   to electron and ion number densities $[\mathrm{m}^{-3}]$, $\sum_i n_i Z_i^2$, mean molecular weights
   $(\mu, \mu_e)$, and dimensionless regime indicators $(\Theta_e, \chi_{\mathrm{deg}}, \Gamma)$. Supports
   `'fully-ionized'` (default for hot accretion disks) and `'saha'` (coupled LTE H I/H II and He I/He II/He III
   Saha balance with NIST ionization potentials and ground-state statistical weights $g_{\mathrm{H\,I}}=2$,
   $g_{\mathrm{H\,II}}=1$, $g_{\mathrm{He\,I}}=1$, $g_{\mathrm{He\,II}}=2$, $g_{\mathrm{He\,III}}=1$).

2. **Thermal free–free Gaunt factor, absorption opacity, Kirchhoff emission, and bolometric cooling**
   (`freeFreeGauntFactor`, `freeFreeThermal`, `freeFreeBolometricCoolingWm3`, `scaledBesselK0`).
   Computes multi-species bremsstrahlung absorption $\alpha_{\nu,\mathrm{ff}}\,[\mathrm{m}^{-1}]$ (reusing
   `freeFreeAbsorption` from `transferMedia.ts`), mass opacity $\kappa_{\nu,\mathrm{ff}}\,[\mathrm{m^2\,kg^{-1}}]$,
   overflow-safe Kirchhoff thermal emissivity $j_{\nu,\mathrm{ff}} = \alpha_{\nu,\mathrm{ff}} B_\nu(T)$
   $[\mathrm{W\,m^{-3}\,Hz^{-1}\,sr^{-1}}]$, and bolometric cooling rate
   $\epsilon_{\mathrm{ff}} = 4\pi \int_0^\infty j_{\nu,\mathrm{ff}}\,d\nu\,[\mathrm{W\,m^{-3}}]$.
   Provides four cited Gaunt models: `'born'` (exact non-relativistic Born $(\sqrt{3}/\pi) e^{u/2} K_0(u/2)$),
   `'elwert-born'` (Maxwellian-averaged Born × Elwert Coulomb factor), `'classical-radio'` (Oster / R&L
   classical-to-Born low-frequency logarithm), and `'kramers'` ($\bar{g}_{\mathrm{ff}} = 1$).

3. **Defensible bound–free (photoionization) cross-sections, LTE opacity, and recombination emission**
   (`hydrogenicThresholdHz`, `hydrogenicPhotoionizationCrossSectionM2`, `boundFreeThresholdsHz`, `boundFreeThermal`).
   Evaluates photoionization from first-principles hydrogenic physics: exact non-relativistic quantum-mechanical
   Stobbe (1930) / Bethe–Salpeter (1957) $1s$ cross-section for $n = 1$ (reproducing $6.304\,\mathrm{Mb}/Z^2$
   at threshold and the $\nu^{-7/2}$ Born tail) and Kramers ($g_{\mathrm{bf}} = 1$) cross-sections for
   $n = 2\dots n_{\max}$ with LTE Boltzmann level populations and stimulated emission $(1 - e^{-h\nu/k_B T})$.
   Covers H I, He II, optional hydrogen-like metal K-shell ions (e.g. O VIII, Fe XXVI via two-stage bare/H-like
   Saha balance), and optional caller-authored `customEdges`.

4. **Thomson and Klein–Nishina electron scattering** (`thomsonCrossSectionM2`, `kleinNishinaFactor`,
   `kleinNishinaCrossSectionM2`, `kleinNishinaDifferentialM2Sr`, `kleinNishinaTransportCrossSectionM2`,
   `electronScatteringOpacity`, `thermalRosselandScatteringFactor`).
   Computes exact CODATA $\sigma_T = (8\pi/3) r_e^2\,[\mathrm{m}^2]$, exact Klein–Nishina total cross-section
   $\sigma_{\mathrm{KN}}(h\nu/m_e c^2)$ (alternating power series for $x \le 0.05$ eliminating $O(x^{-3})$
   cancellation, closed form for $x > 0.05$), unpolarized differential cross-section $d\sigma_{\mathrm{KN}}/d\Omega$
   $[\mathrm{m^2\,sr^{-1}}]$, momentum-transfer transport cross-section
   $\sigma_{\mathrm{KN,tr}} = \int (1 - \cos\theta)(d\sigma_{\mathrm{KN}}/d\Omega)\,d\Omega\,[\mathrm{m}^2]$,
   linear/mass scattering opacities, and the Paczyński (1983) / Buchler–Yueh (1976) relativistic thermal-electron
   Rosseland scattering factor.

5. **Frequency-dependent plasma opacity mixture model and `TransferMedium` adapter** (`plasmaOpacityAt`,
   `plasmaOpacitySpectrumInto`, `plasmaTransferMedium`).
   Combines free–free, bound–free, optional extra absorption, and electron scattering at any comoving frequency
   $\nu\,[\mathrm{Hz}]$, returning $\alpha_{\nu,a}$, $\alpha_{\nu,s}$, $\alpha_{\nu,\mathrm{ext}}$, effective
   thermalization absorption $\alpha_{\nu,\mathrm{eff}} = \sqrt{\alpha_{\nu,a}(\alpha_{\nu,a}+\alpha_{\nu,s})}$,
   mass opacities, single-scattering albedo $\omega_\nu$, destruction probability $\epsilon_\nu = 1 - \omega_\nu$,
   and Kirchhoff thermal emissivity $j_{\nu,\mathrm{th}}$. `plasmaTransferMedium` adapts per-segment $(\rho, T)$
   arrays directly into `integrateTransfer` (`transfer.ts`) in `'absorption-only'` or `'extinction-attenuation'`
   mode without mutating inputs.

6. **Monochromatic/effective optical depths and modified blackbody emergence** (`integratePlasmaOpticalDepth`,
   `integratePlasmaOpticalDepthProfile`, `modifiedBlackbodyFluxWm2Hz`, `modifiedBlackbodyIntensity`).
   Integrates $\tau_{\nu,a}$, $\tau_{\nu,s}$, $\tau_{\nu,\mathrm{ext}}$, and thermalization depth
   $\tau_{\nu,\mathrm{eff}} = \int \sqrt{\alpha_{\nu,a}(\alpha_{\nu,a}+\alpha_{\nu,s})}\,ds$ along continuous
   profiles (adaptive Gauss–Kronrod) or discrete sorted paths (trapezoidal quadrature). Evaluates two-stream /
   Eddington isothermal modified blackbody emergent flux
   $F_\nu = \frac{2\sqrt{\epsilon_\nu}\tanh(\sqrt{3}\,\tau_{\nu,\mathrm{eff,half}})}{1+\sqrt{\epsilon_\nu}\tanh(\sqrt{3}\,\tau_{\nu,\mathrm{eff,half}})}\pi B_\nu(T)$
   $[\mathrm{W\,m^{-2}\,Hz^{-1}}]$ for semi-infinite or finite symmetric slabs.

7. **Monochromatic and Rosseland photosphere / thermalization-surface locators** (`locatePlasmaPhotosphere`,
   `locatePhotosphereSpectrum`, `locateRosselandPhotosphere`).
   Finds the exact coordinate $s\,[\mathrm{m}]$ and local $(\rho, T, \omega_\nu)$ where optical depth along a
   continuous or discrete path reaches `targetOpticalDepth` (default $2/3$, Eddington–Barbier) under
   `'extinction'`, `'effective'`, `'absorption'`, `'scattering'`, or bolometric `'rosseland'` criteria, cleanly
   reporting `reached: false` for optically thin columns.

8. **Rosseland and Planck group-mean opacities (band and bolometric)** (`rosselandBandFraction`,
   `groupMeanOpacities`, `bolometricMeanOpacities`).
   Computes exact frequency-averaged $\alpha_{P,a}$, $\alpha_{P,s}$, $\alpha_{R,\mathrm{ext}}$, $\alpha_{R,a}$,
   and $\alpha_{R,s}$ $[\mathrm{m}^{-1}]$ (and mass equivalents $[\mathrm{m^2\,kg^{-1}}]$) over any
   $[\nu_{\min}, \nu_{\max})$ including $[0, \infty)$. Automatically splits adaptive Gauss–Kronrod panels at
   every active bound–free photoionization edge inside the band, reuses `planckBandFraction`, and shifts
   exponentials cleanly in deep Wien tails ($h\nu_{\min}/k_B T > 650$).

9. **SI $\leftrightarrow$ geometric unit-scale bridge and real multigroup thermal adapter**
   (`createAccretionUnitScale`, `blackHoleUnitScale`, `createGreyPlasmaThermalModel`,
   `createPlasmaRadiationBands`).
   Maps SI microphysics onto Orbcraft geometric/code units ($c = 1$: $L_0\,[\mathrm{m}]$, $\rho_0\,[\mathrm{kg\,m^{-3}}]$,
   $u_0 = \rho_0 c^2$, $\kappa_{\mathrm{code}} = \alpha_{\mathrm{SI}} L_0$, $a_{R,\mathrm{code}} = (4\sigma/c)/u_0$,
   $\Theta = \mu m_u c^2 / k_B$) and constructs real `RadM1ThermalModel` and contiguous `RadiationBand[]`
   objects that plug directly into `bandThermalModel`, `solveImplicitCoupledSource`, `CoupledKerrRadiation3D`,
   and `MultigroupKerrRadiation3D`, with explicit closure modes `'planck-absorption'`, `'rosseland-matched'`,
   and `'rosseland-extinction'`.

10. **Accretion opacity regime diagnostics, crossover frequency, and physical validity envelope**
    (`assessPlasmaOpacityValidity`, `findScatteringAbsorptionCrossoverHz`, `diagnosePlasmaOpacityRegime`).
    Identifies the dominant opacity channel at the thermal Wien peak and in the Rosseland mean, solves for the
    continuum absorption–scattering crossover $\nu_{\mathrm{eq}}\,[\mathrm{Hz}]$ where
    $\alpha_{\nu,a}(\nu_{\mathrm{eq}}) = \alpha_{\nu,s}(\nu_{\mathrm{eq}})$, reports the effective Eddington
    ratio $L_{\mathrm{Edd,eff}}/L_{\mathrm{Edd,T}} = \kappa_T / \kappa_{R,\mathrm{ext}}$, and flags relativistic
    electron ($\Theta_e$), degeneracy ($\chi_{\mathrm{deg}}$), and Coulomb coupling ($\Gamma$) validity limits.

## Sources for Physical Constants & Specialized Coefficients

| Quantity / Formula | Value / Form | Source |
| --- | --- | --- |
| $c, h, k_B, e$ | Exact SI 2019 definitions | BIPM SI 2019 (reused from `physicalConstants.ts` & `transfer.ts`) |
| $m_e, m_p, m_u, \varepsilon_0, \sigma_T, r_e, a_0, \alpha$ | CODATA 2022 SI values | Tiesinga et al. / CODATA 2022 (consistent with `compton.ts`, `synchrotron.ts`, `thinDisk.ts`) |
| Ionization energies $I_{\mathrm{H\,I}}$, $I_{\mathrm{He\,I}}$, $I_{\mathrm{He\,II}}$ | $13.59843449$, $24.58738880$, $54.4177650\,\mathrm{eV}$ | NIST Atomic Spectra Database |
| Thermal free–free absorption $C_{\mathrm{ff}}$ & bolometric cooling $\epsilon_{\mathrm{ff}}$ | $3.692\times 10^{-2}\,\mathrm{SI}$ (CGS $3.692\times 10^8$) | Rybicki & Lightman (1979) §5.2 eqs. 5.15b, 5.19b (reused from `transferMedia.ts`) |
| Born, Elwert–Born, and classical radio free–free Gaunt factors | $(\sqrt{3}/\pi)e^{u/2}K_0(u/2)$, Elwert factor, Oster log | Greene (1959, ApJ 130, 693); Elwert (1939, Ann. Phys. 426, 178); Oster (1961, RMP 33, 525); Itoh et al. (2000, ApJS 128, 125) |
| Hydrogenic $1s$ and $n\ge 2$ photoionization cross-sections | Stobbe $1s$ ($6.304\,\mathrm{Mb}/Z^2$ at threshold), Kramers $n\ge 2$ | Stobbe (1930, Ann. Phys. 399, 661); Bethe & Salpeter (1957) §71 eq. 71.7; Kramers (1923); Rybicki & Lightman (1979) §10.5 |
| Klein–Nishina total, differential, and transport cross-sections | Exact QED unpolarized rest-frame formulas | Klein & Nishina (1929); Rybicki & Lightman (1979) §7.1 eqs. 7.4–7.6 |
| Relativistic thermal-electron Rosseland scattering factor | $[1 + (T / 4.5\times 10^8\,\mathrm{K})^{0.86}]^{-1}$ | Paczyński (1983, ApJ 267, 315, eq. 18), fit to Buchler & Yueh (1976, ApJ 210, 440) |
| Effective optical depth & two-stream modified blackbody | $\tau_{\mathrm{eff}} = \sqrt{\tau_a(\tau_a+\tau_s)}$, $F_\nu = \frac{2\sqrt{\epsilon}}{1+\sqrt{\epsilon}}\pi B_\nu$ | Rybicki & Lightman (1979) §1.7 eqs. 1.98, 1.119; Felten & Rees (1972) |

## Validity Limits & Explicit Exclusions

- **Relativistic electrons ($\Theta_e = k_B T / (m_e c^2)$)**: Non-relativistic bremsstrahlung, cold-electron
  Klein–Nishina, and pair-free charge balance are valid for $\Theta_e \ll 1$. `assessPlasmaOpacityValidity`
  raises `'caution'` for $\Theta_e > 0.05$ ($T \gtrsim 3\times 10^8\,\mathrm{K}$) and `'out-of-regime'` for
  $\Theta_e > 0.5$ ($T \gtrsim 3\times 10^9\,\mathrm{K}$), where relativistic electron–electron bremsstrahlung,
  Maxwell–Jüttner Compton recoil, and $e^\pm$ pair creation become important.
- **Degeneracy and non-ideal plasma**: Maxwell–Boltzmann and Saha equilibria require non-degenerate electrons
  ($\chi_{\mathrm{deg}} = n_e \lambda_{\mathrm{th}}^3 / 2 \ll 1$) and weak Coulomb coupling ($\Gamma \ll 1$).
  Flags `'caution'` above $0.1$ and `'out-of-regime'` above $1$.
- **Bound–free scope**: Built-in bound–free covers hydrogenic H I, He II, and optional H-like metal K-shells
  in collisional LTE. Multi-electron neutral He I, L/M-shell metal photoionization, Auger edges, bound–bound
  line blanketing, dust/molecular opacity, and non-LTE photoionization equilibrium are intentionally excluded
  (caller-authored `customEdges` may be supplied when needed).
- **Transfer & multigroup M1 coupling**: `plasmaTransferMedium` feeds `integrateTransfer`, which solves
  emission/absorption along rays without in-scattered photon redistribution. `createPlasmaRadiationBands` feeds
  `MultigroupKerrRadiation3D`, whose frequency bands evolve independently without inelastic Compton
  inter-band redistribution or Doppler band shifting (see `docs/relativity/radiationBands.md`).

## Verification

```powershell
rtk bun test tests/unit/relativity-plasmaOpacity.test.ts
```

Covers all 10 capabilities including coupled H/He Saha conservation and exact equilibrium ratios, Born /
Elwert–Born / Oster free–free Gaunt asymptotics, bolometric cooling against numerical quadrature, Stobbe $1s$
threshold ($6.304\,\mathrm{Mb}/Z^2$) and Milne detailed-balance recombination, Klein–Nishina small-$x$ series /
differential angular integral / transport cross-section, `integrateTransfer` thick blackbody and attenuation
tests, analytic stratified exponential optical depths and photosphere crossing, the exact analytical
free–free Planck/Rosseland ratio ($30.2619945\dots$), band additivity across discontinuous bound–free edges,
live 3-band `MultigroupKerrRadiation3D` LTE invariance and energy conservation, and regime/validity checks.
