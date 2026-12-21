# TOV stars: relativistic hydrostatic structure

`src/physics/relativity/tov.ts` integrates the Tolman–Oppenheimer–Volkoff equations for a static, non-rotating,
cold perfect-fluid star in SI. The core stays free of React and datasets: an equation of state (EOS) is a callback
the host supplies.

## Equations

With total energy density ε(P) (rest mass included, J/m³), pressure P (Pa), areal radius r, gravitational mass m(r),
and ρₑ = ε/c²:

```
dm/dr = 4π r² ρₑ
dP/dr = −G (ρₑ + P/c²)(m + 4π r³ P/c²) / (r² (1 − 2Gm/(rc²)))
dΦ/dr = G (m + 4π r³ P/c²) / (c² r² (1 − 2Gm/(rc²)))          so dP/dr = −(ε + P) dΦ/dr
```

Φ is the lapse exponent, `ds² = −e^{2Φ}c²dt² + dr²/(1 − 2Gm/(rc²)) + r²dΩ²`, matched to Schwarzschild at the
surface: `e^{2Φ(R)} = 1 − 2GM/(Rc²)`. The integrator also accumulates the energy-density mass in proper volume,
`∫ 4π r² ρₑ / √(1 − 2Gm/(rc²)) dr`; its excess over M is a gravitational-binding diagnostic in energy-density terms
(it is not a baryon mass, which needs a rest-mass density the EOS callback does not provide).

The centre starts from the series `P = P_c − 2πG(ε_c+P_c)(ε_c+3P_c) r²/(3c⁴)`, `m = 4π ε_c r³/(3c²)`. The integrator
is an embedded Dormand–Prince 5(4) pair with an error norm relative to each variable, and the surface is found by
bisecting the last step for `P = surfacePressureFraction · P_c` (default 1e-14).

## API

| Export | Purpose |
| --- | --- |
| `solveTov(eos, centralPressurePa, options?)` | Solve one star. Returns `TovSolution`; throws `TovError` on any failure. |
| `tovSequence(eos, pressures, options?)` | A central-pressure sequence. Failed points are reported, and `bracketed` says whether M(P_c) turns over in the scan. |
| `logSpacedPressures(min, max, count)` | Log-spaced scan pressures. |
| `polytropicEos({K, gamma})` | The relativistic polytrope `ε = ρc² + P/(Γ−1)`, `P = Kρ^Γ`. |
| `constantDensityStar({energyDensityJm3, radiusM \| centralPressurePa})` | Exact Schwarzschild interior solution (reference). |

The EOS is `{energyDensity(P), soundSpeedRatio?(P)}`. `energyDensity` must be finite, non-negative and continuous for
P ≥ 0. If `soundSpeedRatio` (c_s/c) is absent it is estimated by a central difference of `energyDensity`.

`TovSolution` carries R, M, compactness GM/(Rc²), the Buchdahl margin 4/9 − GM/(Rc²), the surface redshift, the
proper-mass excess, the largest sound speed and P/ε, step counts, a `limits` list of plain-language validity
statements, and a `profile` (radius, pressure, energy density, enclosed mass, Φ, proper mass; empty when
`record: false`).

## References

Checked by web search: Tolman (ADS/Caltech record), Buchdahl (APS DOI link) and Rhoades & Ruffini (DOI link) resolve as
given. The [APS record](https://journals.aps.org/pr/abstract/10.1103/PhysRev.55.374) confirms Oppenheimer and Volkoff's DOI.
The [English translation of Schwarzschild](https://arxiv.org/pdf/physics/9912033) gives the original year and page range.

- R. C. Tolman, "Static Solutions of Einstein's Field Equations for Spheres of Fluid", *Phys. Rev.* **55**, 364 (1939),
  doi:10.1103/PhysRev.55.364. The field equations and the constant-density solution.
- J. R. Oppenheimer & G. M. Volkoff, "On Massive Neutron Cores", *Phys. Rev.* **55**, 374–381 (1939),
  doi:10.1103/PhysRev.55.374. Applies the equations to a cold
  degenerate neutron gas.
- K. Schwarzschild, "Über das Gravitationsfeld einer Kugel aus inkompressibler Flüssigkeit", *Sitzungsber. Preuss.
  Akad. Wiss.* (1916), 424–434. The incompressible interior solution used as the exact reference.
- H. A. Buchdahl, "General Relativistic Fluid Spheres", *Phys. Rev.* **116**, 1027–1034 (1959),
  doi:10.1103/PhysRev.116.1027. Proves GM/(Rc²) < 4/9 (R > 9GM/(4c²)) for static perfect-fluid spheres with
  non-increasing density. The full text was not available to the search, so the 4/9 statement is from secondary summaries.
- C. E. Rhoades & R. Ruffini, "Maximum Mass of a Neutron Star", *Phys. Rev. Lett.* **32**, 324–327 (1974),
  doi:10.1103/PhysRevLett.32.324. A causal EOS (c_s = c above a fiducial density) bounds the maximum mass at about 3.2 M☉.
- Harrison, Thorne, Wakano & Wheeler, *Gravitation Theory and Gravitational Collapse* (Univ. of Chicago Press, 1965).
  The turning-point stability criterion used by `tovSequence`.

## Reference cases and tests

`tests/unit/relativity-tov.test.ts`:

- **Constant density.** The integrator reproduces the exact R, M, P(r), m(r) and Φ(r) of `constantDensityStar` to about 1e-8
  at P_c/ε = 0.01, 0.1 and 1. The exact central pressure diverges as 2GM/(Rc²) → 8/9 (the Buchdahl limit).
- **Newtonian limit.** A weak-field Γ = 2 polytrope matches the n = 1 Lane–Emden star, R = √(πK/(2G)),
  M = 4ρ_c R³/π, to 1e-5.
- **Causal polytrope.** `(dP/dε)/c² = 1/(ρc²/(ΓP) + 1/(Γ−1))`, so any Γ ≤ 2 is causal at every pressure. K = 100 in
  G = c = M☉ = 1 units with Γ = 2 gives a maximum mass of about 1.637 M☉ at R ≈ 11.2 km (2GM/(Rc²) ≈ 0.43) and a
  turning point inside the scan. I recall this value as a common benchmark, but I did not source it, so the test checks only a
  range of 1.5 to 1.8 M☉, and the number is evidence the integrator works, not a measured neutron-star mass.
- **Profiles.** P falls and m, Φ and proper mass rise monotonically; Φ(R) matches Schwarzschild; the dominant energy
  condition and causality hold for the polytrope; the finite-difference sound speed agrees with the analytic one to 1e-6.
- **Convergence.** Tightening `relativeTolerance` converges; `record: false` changes no number.

## Failure and limits

`TovError.code` is one of `invalid-input`, `eos` (non-finite, negative or throwing callback), `horizon`
(2Gm/(rc²) reaches 1), `step-limit`, `step-underflow`, `no-surface` (P still above the cut at `maxRadiusM`) and
`acausal` (only when `requireCausal`). A failed `tovSequence` point keeps its code and message.

Not covered, and said so in `TovSolution.limits` where it applies:

- Non-rotating, cold, one-fluid GR only; no magnetic field, no tides, no modified gravity, no exterior matter.
- The EOS is the model's assumption. `polytropicEos` is an illustrative toy: it is not nuclear matter, and a
  scientific EOS table (with its own provenance) belongs in a data adapter, not here.
- Acausal EOS (incompressible, or Γ > 2 at high P) is solved but flagged `causal: false`; the result is mathematical.
- A first-order phase transition (ε jumping at one P) violates the continuity the step control assumes; split the integration there.
- The envelope below `surfacePressureFraction · P_c` is dropped; for the Γ = 2 polytrope P ∝ (R−r)² near the surface, so
  this shifts R by a relative ~√1e-14 = 1e-7 (a stiffer surface, as for constant density, shifts it far less).
- Stability is the one-parameter turning-point criterion on a scanned sequence; the maximum of a scan that does not
  bracket a turning point is only a lower bound. No radial-mode, rotation or tidal-deformability calculation.
- Constants come from `core/physicalConstants` (G CODATA 2018; c exact).
