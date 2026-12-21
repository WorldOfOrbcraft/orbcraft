# Equilibrium Kerr torus and radial flux diagnostics

`createKerrTorus` constructs a constant-specific-angular-momentum barotropic torus in ingoing spherical Kerr–Schild coordinates. It sets ℓ = −uφ/uₜ to its circular-geodesic value at the equatorial pressure maximum. The logarithmic enthalpy is Wᵢₙ − W, with W = log(−uₜ). The gamma-law polytrope is normalized to the supplied peak density. The returned velocity is the solver's Eulerian three-velocity, including the radial shift term needed for zero radial coordinate flow in the torus. Radii use geometrized code units with G = c = 1. Spin is dimensionless a/M. The analytic construction follows the constant-ℓ equilibrium described in [Foundations of Black Hole Accretion Disk Theory](https://link.springer.com/article/10.12942/lrr-2013-1).

The optional density-contour seed uses Aφ proportional to the square of the excess density fraction above a cutoff. The solver takes its staggered discrete curl, yielding a poloidal field with roundoff-level discrete divergence. The amplitude is in vector-potential code units. Use the initialized magnetization to assess the perturbation for your grid and normalization. The atmospheric floors, field forces and discretization alter the exact hydrodynamic equilibrium. The magnetic topology follows the closed-loop seed used in [HARM](https://arxiv.org/abs/astro-ph/0301509).

```ts
const torus = createKerrTorus({
  mass: 1,
  spin: 0.8,
  innerRadius: 8,
  pressureMaximumRadius: 12,
  gamma: 4 / 3,
  magneticAmplitude: 0.08,
  atmosphere: {density: 1e-4, pressure: 1e-6},
})
const fluid = new KerrFluid3D({
  metric: torus.metric,
  eos: idealGasEos3D(torus.gamma),
  domain: {x1: [1.5, 26.5], x2: [0.35, Math.PI - 0.35], x3: [0, 2 * Math.PI]},
  cells: [28, 12, 4],
  boundary: {x3: {low: {kind: 'periodic'}, high: {kind: 'periodic'}}},
  floors: {density: 1e-5, pressure: 1e-7},
  integrator: 'rk2',
  cfl: 0.2,
})
initializeKerrTorus(fluid, torus)
for (let step = 0; step < 3; step++) fluid.step()
const horizon = measureKerrTorusHorizonFlux(fluid, torus)
const outerPolarCaps = measureKerrTorusFlux(fluid, 25, 0.7)
```

The diagnostics integrate instantaneous cell-centre samples over the simulated angular extent of a radial shell. The optional half-angle selects both polar caps, intersected with that extent. Matter and electromagnetic power integrate the corresponding −Tʳₜ, and angular momentum integrates Tʳφ, weighted by √(−g). Signed power and angular momentum are positive toward increasing radius. The mass inflow and outflow rates are positive magnitudes. Matter power includes rest mass. The combined power without rest mass subtracts the signed outward baryon rate. Unsigned magnetic flux integrates |√γ Bʳ| with no factor of one half. The horizon diagnostic reports both the physical horizon radius and the nearest exterior cell-centre radius. These measurements are shell quadratures using the current primitive state and do not represent the solver's Riemann-face conservation budgets.

The example exercises evolution and diagnostics on a coarse grid for three RK2 steps. It has axisymmetric initial data, a polar cutout and no injected outflow. Testing jet formation requires longer evolution, resolving nonaxisymmetric dynamics, assessing resolution and atmosphere sensitivity, and tracking whether magnetic flux reaches the horizon and electromagnetic power persists from the inner shell to outer polar shells. Initial magnetic loops and positive instantaneous polar power alone do not establish a jet.
