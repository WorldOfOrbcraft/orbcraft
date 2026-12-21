# Polarized Stokes transfer

Import from `src/physics/relativity/polarizedTransfer.ts`. Stokes vectors and
Mueller matrices use `[I, Q, U, V]` and row-major order. The local equation is
`dS/dℓ = j − KS`, where ℓ is comoving path length in metres. Coefficients in
`K` have units m⁻¹. For specific Stokes in W m⁻² Hz⁻¹ sr⁻¹, local emissivity
is in W m⁻³ Hz⁻¹ sr⁻¹. Positive V is right-hand circular polarization in the
IEEE convention. The signs of the propagation matrix and the invariant
normalization follow equations 6 and 7 and the discussion of covariant transfer
in [Mościbrodzka & Gammie (2018), §2](https://arxiv.org/html/1712.03057#S2).

## Capabilities and validation

Each numbered case is executable in `tests/unit/relativity-polarizedTransfer.test.ts`.

1. **Screen-basis rotation** via `rotateStokesBasis`. A passive rotation by ψ
   maps `Q + iU` to `exp(−2iψ)(Q + iU)` while preserving I and V. A 45° turn,
   its inverse and π periodicity test the spin-2 convention.
2. **Mueller evolution** via `polarizedPropagationMatrix`,
   `polarizedSlabOperator` and `applyPolarizedOperator`. The homogeneous
   matrix is `exp(−Kℓ)`. A mixed-coefficient case with signed emissivity is
   compared against a separately expressed four-component ODE integrated by
   1,024 RK4 steps, with an absolute tolerance of 3 × 10⁻¹² per component.
3. **Isotropic absorption** via `polarizedSlabOperator` and `alphaI`.
   Beer–Lambert attenuation applies equally to every Stokes component.
   Each component is checked against the existing scalar transfer kernel from
   zero path through optical depth 70,000.
4. **Dichroic absorption** via `polarizedSlabOperator` and `dichroism`.
   The polarization along the differential absorption vector couples to I.
   The test resolves the `I ± Q` modes, verifies both Beer–Lambert rates and
   checks the sign of the linear polarization acquired by unpolarized light.
5. **Faraday rotation** via `polarizedSlabOperator` and `faraday[2]`. The
   coefficient rotates Q/U by phase `ρV ℓ`, advancing EVPA by half that phase.
   A caller-supplied cold-plasma law checks the EVPA change at two frequencies
   against `RM λ²`.
6. **Faraday conversion** via `polarizedSlabOperator` and `faraday[0:2]`
   (the Q and U entries). Analytic quarter turns verify both conversion signs
   and preservation of polarized intensity. A Rodrigues integral verifies the
   emitted Q/U/V for the published rotativity example at four path lengths.
   The benchmark supplies signed mathematical source components.
   [Mościbrodzka & Gammie (2018), §4.2](https://arxiv.org/html/1712.03057#S4.SS2)
7. **Relativistic frequency frame** via `propagatePolarizedRay` and
   `PolarizedRaySegment`. For `g = ν_obs/ν_comoving`, each slab samples
   coefficients at `ν_obs/g`, uses comoving path `Δλ/g`, and weights local
   emissivity by `g³` when propagating in observed specific Stokes units.
   A flat-spacetime Doppler case at β = 0.6 checks the sample frequency,
   all four components of the source term, and the vacuum boundary term.
8. **Thin, thick and singular emission integration** via `polarizedSlabOperator`.
   The source term integrates `exp(−Ks)j` over the slab. The mixed kernel uses
   a scaled Taylor series and doubling without inverting K. Tests resolve
   the thin `jℓ` term at a path of 10⁻¹⁶ m, recover mixed equilibrium from
   `j = KS_eq`, and verify linear emission into an exactly transparent
   dichroic mode. A scalar test covers optical-depth overflow.
9. **Ordered, composable path propagation** via `composePolarizedOperators`
   and `propagatePolarizedRay`. Affine maps carry both transmission and source
   terms. Noncommuting rotation and conversion screens verify propagation
   order, source composition and rotation into a local coefficient basis.
10. **Polarization diagnostics** via `stokesDiagnostics`. Reports total,
    linear and signed circular fractions, EVPA modulo π, and whether the
    vector lies inside the physical Stokes cone within a relative tolerance.
    A fully polarized analytic vector, an overpolarized vector, darkness and
    a passive propagator test the results.

## Path inputs

Pass segments in boundary-to-observer order. Use `redshiftFactor` from
`transfer.ts` to calculate the supplied redshift from a covariant photon
wave vector and contravariant four-velocities. Supply each segment's affine
step in metres with the photon wave vector normalized to unit observer-frame
frequency. Supply the passive rotation from a common parallel-transported
screen to the local coefficient basis in `basisAngleRad`. The optional
boundary state uses observer-frame specific Stokes units in the common screen
basis. For a standalone slab, the incident Stokes and emissivity may use
specific or invariant units, provided they share the same normalization.

## Limits

- Coefficients and basis angle are constant inside each slab. The caller
  supplies geometry, parallel transport, plasma coefficients and any spatial
  or spectral sampling. Transfer covers emission, absorption, dichroism and
  dispersion. Scattering and maser gain are outside this model.
- Absorption must satisfy `αI ≥ |dichroism|`. Signed source components are
  accepted for mathematical benchmarks. For a physical source require
  `jI ≥ hypot(jQ, jU, jV)`, and use diagnostics to check incident and output
  vectors. Outputs are returned without projection onto the physical cone.
- Dispersive slabs with `||Kℓ||∞ > 2²⁴` throw a `RangeError`. Subdivide
  such slabs before propagating. Phase and roundoff error can accumulate when
  following large depths or long paths, especially near a lossless mode.
  The input and output dynamic range is limited by double precision.
