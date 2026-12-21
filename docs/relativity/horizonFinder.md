# Spherical marginally outer trapped surfaces

`diagnoseSphericalHorizon(slice, radius, options)` evaluates a coordinate sphere on a BSSN slice. It returns proper area, irreducible mass, and mean, RMS, and maximum absolute outgoing expansion over the angular samples. The default center is the grid center. Use `{center}` to evaluate a sphere centered elsewhere.

```ts
const result = findSphericalHorizon(evolution, {
  center: [0, 0, 0],
  minRadius: 0.35,
  maxRadius: 0.7,
  expansionTolerance: 0.004,
})
if (result.status === 'found') {
  console.log(result.surface.radius, result.surface.area, result.surface.maxAbsExpansion)
}
```

The search scans from the largest requested radius toward the smallest, then bisects the first sampled sign change in the mean expansion. The result is `found` when every angular sample meets the absolute expansion tolerance. A mean zero with larger angular residuals returns `residual-too-large` and includes the candidate. A scan without a sampled sign change or exact mean zero returns `no-bracket`. Increase `radialIntervals` to resolve nearby crossings and `latitudeBands` to check angular convergence.

For the BSSN sign convention, outgoing null expansion is
`D_i s^i + K_ij s^i s^j - K`, where `s` is the outward spatial unit normal. The implementation differentiates cubic interpolation of the conformal metric and `W`, then applies `γ_ij = W⁻² γ̃_ij`. It integrates the induced area with equal-solid-angle midpoint quadrature and computes the irreducible mass as `sqrt(area / (16π))`. Radius, expansion, and area use geometric units and have dimensions of length, inverse length, and length squared, respectively. Mean and RMS expansion use coordinate solid-angle weights. See the expansion convention and shape equation in [Thornburg’s review of horizon finders](https://link.springer.com/article/10.12942/lrr-2007-3).

The input can be a `SpacetimeEvolution3D` or any provider of its grid and BSSN snapshot field layout. The search takes one snapshot for the whole operation. The full sphere must fit at least 1.5 cells inward from each grid face to keep cubic stencils on the grid. Accuracy depends on the Cartesian grid, complete stencils free of puncture contamination, angular sampling, and the bisection tolerance. Compare successive grid and angular resolutions for physical use.

This search is restricted to one supplied center and coordinate spheres. A finite scan can miss roots that touch zero or lie between radial samples. Strongly distorted or off-center horizons require a shape solver or another center. Even a converged spherical candidate leaves global outermostness and event-horizon location undetermined.

For time-symmetric isotropic Schwarzschild data of mass `M`, the throat is at coordinate radius `M/2`, with proper area `16πM²`. In flat space the expansion of a sphere is `2/r` and the area is `4πr²`. Both are covered by the focused tests.
