# Two-temperature accretion plasma

The [two-temperature module](../../src/physics/relativity/twoTemperature.ts) models a quasineutral plasma cell with a shared bulk velocity and separate ion and electron temperatures. It supports local thermal evolution and post-processing of GRMHD primitives.

## Capabilities

| # | Entry points | Outputs and checks |
| --- | --- | --- |
| 1 | `plasmaComposition`, `speciesThermodynamics`, `twoTemperatureStateFromTemperatures` | Pure hydrogen, abundance-based, or effective-ion composition. Synge, Taub–Mathews, and constant-gamma equations of state give partial pressures, heat capacities, entropies, enthalpy, and frozen-composition sound speed. Tests check charge and mass balance, heat-capacity derivatives, and the cold and ultrarelativistic Synge limits. [Mignone & McKinney](https://arxiv.org/abs/0704.1679) |
| 2 | `recoverSpeciesTemperature`, `recoverTwoTemperatureFromEnergies`, and the pressure/ratio, energy/fraction, and energy/entropy recovery functions | Recover positive temperatures from thermodynamic data. Round trips cover all three EOS models and span nonrelativistic through ultrarelativistic temperatures. |
| 3 | `coulombLogarithm`, `coulombExchangeRate` | Debye screening, impact-parameter cutoffs, and signed Stepney–Guilbert or nonrelativistic Spitzer exchange. Tests check the nonrelativistic and hot-electron limits and zero transfer at equal temperatures. [Stepney & Guilbert](https://www-users.york.ac.uk/~ss44/bib/ss/ast/number.htm) |
| 4 | `heatingPartitionFraction`, `moscibrodzkaTemperatureRatio` | Split dissipative power using a constant fraction, Howes or Kawazura turbulence, or Werner or Rowan reconnection. The `rowan2017` option uses the Chael et al. fit to **irreversible** heating. The separate R-low/R-high function assigns a temperature ratio for snapshot post-processing. Tests cover asymptotes and evaluate the Howes and Rowan formulas within their parameter ranges. [Howes eq. 3](https://arxiv.org/pdf/1009.4212#page=4), [Kawazura et al.](https://pubmed.ncbi.nlm.nih.gov/30598448/), [Werner et al.](https://inspirehep.net/literature/1503360), [Chael et al. eq. 13](https://arxiv.org/pdf/1804.06416#page=6), [Mościbrodzka et al. eq. 1](https://www.aanda.org/articles/aa/pdf/2016/02/aa26630-15.pdf#page=3) |
| 5 | `twoTemperatureCoolingBudget` | Thermal e–i and e–e bremsstrahlung, optically thin cyclo-synchrotron power, and a signed external Compton term. A cell thickness enables a synchrotron escape estimate and optional local self-Compton enhancement. Tests check fit continuity, thin-limit power, Compton sign reversal, and self-absorption suppression. [Mahadevan et al.](https://dash.harvard.edu/entities/publication/65958573-d6a4-486d-8edb-24b7eb9a2546) |
| 6 | `advanceTwoTemperatureThermal` | Fixed-density backward-Euler energy update with explicit or partitioned heating, Coulomb exchange, and cooling. Returns signed energy increments and residuals. Tests check energy conservation from 0.01 to 100 million Coulomb equilibration times, simultaneous stiff cooling and heating, and the energy equations with an ion-dependent cooling callback. [Sa̧dowski et al.](https://arxiv.org/abs/1605.03184) |
| 7 | `evolveTwoTemperatureAdiabatic` | Evolve separate species isentropes over a specified density ratio. Returns the new state and specific compression work in J/kg. Tests check entropy conservation, differential heating, reversibility, and the first-law derivative. |
| 8 | `twoTemperatureScale`, `twoTemperatureScaleFromBlackHole`, `twoTemperatureFromGrmhd1D`, `twoTemperatureFromKerrFluid3D`, `twoTemperatureFromOrthonormalGrmhd`, `twoTemperatureCoolingToKerrFluidForce` | Lift geometric-unit primitives to an SI state and comoving field, then convert signed radiative power density back to a covariant Kerr-fluid source. Tests compare all three adapters in flat space and verify the force contraction in spinning Kerr–Schild coordinates. |
| 9 | `solveElectronThermalBalance` | Find a local root of electron heating plus Coulomb exchange minus cooling at fixed ion temperature and density. Returns the balance residual, slope, and local radiative and advection estimates. Tests check the root and its local stability for dilute and Coulomb-coupled cells. [Narayan & Yi](https://doi.org/10.1086/176343) |
| 10 | `twoTemperatureDiagnostics`, `buildThermalSynchrotronBins` | Report plasma scales, relative timescales, and model applicability. Convert a finite Maxwell–Jüttner tail into bins for [`synchrotronMedium`](synchrotron.md) with captured number and kinetic-energy fractions. Tests check validity flags, EOS-independent fractions, and integrated optically thin synchrotron power in a hot example. |

## Units and signs

- Use kg/m³ for total rest-mass density, m⁻³ for number density, K for temperature, Pa for pressure, T for comoving magnetic field, and Hz for frequency. Thermal energy densities in J/m³ exclude rest mass. Enthalpy density includes rest mass and pressure. `entropyPerParticleK` stores dimensionless entropy per particle in units of `k_B`, relative to an EOS reference.
- Local rates use W/m³ and thermal timesteps use proper seconds. Positive Coulomb exchange transfers heat from ions to electrons. Positive net cooling removes energy from the gas. Use a consistent primitive and source scale with `t₀ = L₀/c`, `p₀ = ρ₀ c²`, `B₀ = c√(μ₀ρ₀)`, and `Q₀ = p₀/t₀`. For metric signature `(-+++)` and isotropic comoving cooling, the four-force contracted with the fluid four-velocity equals `+Λ_SI/Q₀`.
- Pressure-based GRMHD closures preserve the primitive's gas pressure. The electron-entropy closure preserves the gamma-law internal energy `p/(Γ−1)` and electron entropy. A host integrator supplies the spatial transport and applies the returned source.

## Model limits

- The EOS assumes a fully ionized, classical, nondegenerate gas with one effective ion species and thermal electrons. Pair creation, ionization changes, quantum degeneracy, anisotropic distributions, and nonthermal particle acceleration are outside this model. A high electron temperature flags the possible relevance of pairs. Their abundance also depends on the photon field.
- Coulomb exchange assumes weak coupling. Spitzer is a nonrelativistic option, and a composition represented by a mean ion mass approximates a multispecies collision calculation. Treat the heating fits as subgrid prescriptions within their calibration regimes. Reported warnings identify common extrapolations.
- External Compton exchange is a local Thomson-limit estimate with a temperature-based recoil approximation. Use full frequency-dependent scattering when photon energies in the electron frame approach the electron rest energy. The single-zone escape and self-Compton estimates depend on the supplied thickness. The transfer bridge uses an ultrarelativistic synchrotron kernel and captures a finite electron tail, so inspect its fractions before using it in cool cells.
- The thermal step requires a bracketed positive solution and a consistent final cooling rate. Ion-dependent custom rates require a convergent fixed-point iteration. For very stiff exchange, the electron equation's reported residual is scaled by the stiffness because a tiny temperature error can produce a large rate error. Check the energy conservation residual separately.
- The equilibrium search returns the first bracketed local root found in a logarithmic scan at the supplied density and ion temperature. Its stability slope applies to this local electron problem. The ratio of net radiative loss to dissipation is a local diagnostic and can fall outside `[0, 1]`.

## Verification

```powershell
rtk proxy bun test tests/unit/relativity-twoTemperature.test.ts
```

The focused suite uses analytical limits, reference Bessel values, thermodynamic and energy invariants, and a transfer integration check. Its GRMHD cases exercise local adapters and the source term.
