# Spherical matter initial constraints

Pass `radialMatterInitialData(solution)` as the `initialData` of
`createSpacetimeEvolution` to initialize or reset directly from this solve.
The mapper supplies the geometry and ADM estimate only. Supply a consistent
`matterSource` for subsequent evolution. The radial constraints alone do not
determine the spatial stress or the later matter dynamics.

The source module `src/physics/relativity/matterConstraints.ts` solves the
Einstein initial constraints on a regular, spherically symmetric, conformally
flat maximal slice in geometric units (`G = c = 1`). Coordinates are isotropic,
`r` is isotropic radius, and `K = 0`. Use a consistent length unit throughout.
Energy and momentum densities have inverse-length-squared units.

1. **`sampleRadialMatterProfile`** samples a user-defined nonuniform density and
   radial momentum on a uniform cell-centered grid. Use smooth data with
   even energy and odd radial momentum through the origin.
2. **`weightRadialMatter`** forms the freely specifiable sources
   `Ehat = psi^8 E` and `Jhat = psi^10 J^r` from Eulerian energy and
   **contravariant coordinate** radial momentum at a supplied conformal factor.
3. **`reconstructRadialMatter`** inverts those weights at a solved point. The
   orthonormal radial momentum is then `psi^2 J^r`.
4. **`solveRadialMatterMomentum`** integrates
   `(r^3 a)' = 8 pi r^3 Jhat` outward from zero central flux. The radial and
   tangential eigenvalues of the flat CTT tensor are `a, -a/2, -a/2`.
5. **`solveRadialMatterConstraints`** composes the momentum solution with a
   spherical finite-volume Hamiltonian solve,
   `Delta psi + (3/16) a^2 psi^-7 + 2 pi Ehat psi^-3 = 0`. Damped Newton
   iteration keeps `psi` positive and throws if the requested absolute
   discrete residual is unattainable within the iteration limits.
6. **`radialMatterConstraintResiduals`** recomputes both discrete conformal
   equations per cell. The momentum residual compares face-flux differences
   with the sampled source integrated against `r^3 dr`. These residuals
   measure discrete equation balance. Use refinement or an analytic
   solution to assess truncation error.
7. **`radialMatterOuterBoundary`** reports the outer-face value, outward
   derivative, and monopole from matching to `psi = 1 + C/r`. Use a
   boundary beyond the matter support and vary its radius to assess
   finite-domain sensitivity.
8. **`radialMatterAdmDiagnostics`** reports the mass estimate `2 C`, the
   interior Hamiltonian source integral, and their difference. The difference
   measures discrete flux balance. Net ADM linear momentum vanishes by
   spherical symmetry even with local radial flow.
9. **`mapRadialMatterToBssn`** samples onto an existing Cartesian spacetime grid
   and returns the 24 BSSN-W buffers. It sets `W = psi^-2`, the flat
   conformal metric, and `A_BSSN = psi^-6 A_CTT` with unit lapse and zero
   shift and shift-driver fields. The origin uses the regular tensor limit.
10. **`studyRadialMatterConvergence`** compares the conformal factor in the
    maximum norm at common radii on grids with `N`, `2N`, and `4N` cells.
    It reports the two differences and the observed order when both are
    positive. Solver and finite-boundary errors can affect interpretation.

```ts
const solution = solveRadialMatterConstraints({
  outerRadius: 8,
  cells: 128,
  profile: r => {
    const taper = Math.max(0, 1 - (r / 2) ** 2) ** 3
    return {energy: 0.002 * taper, momentum: 0.0002 * r * taper}
  },
})
const mass = radialMatterAdmDiagnostics(solution).surfaceMass
```

The free inputs are conformal sources. Prescribing fixed Eulerian densities
would require a different coupled solve. Fluid equilibrium, an equation of
state, stress reconstruction and evolution, punctures, nonmaximal slices,
and nonspherical initial data are outside this module's scope. The
Cartesian mapping returns field buffers for callers and does not register
a new initialization mode with the evolution solver.

The outer monopole match models the leading asymptotic behavior. For compact
matter and zero radial curvature flux it reproduces the vacuum exterior
form. Nonzero radial curvature flux yields an exterior `a ~ r^-3` and a
nonzero exterior Hamiltonian curvature source. The monopole extension omits
that source, so the returned mass is a finite-radius estimate in that case.
The Cartesian mapping uses this same extension.

The conformal equations and source weights follow the [CTT formulation in
Gourgoulhon's initial-data lectures](https://people-lux.obspm.fr/gourgoulhon/fr/present_rec/pohang08-2.pdf#page=19).
