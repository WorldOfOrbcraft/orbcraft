# Conservative radiation transfer between AMR and coupled spacetime

`RadiationAmrBridge` exchanges grey M1 snapshots between an `AdaptiveKerrRadiation3D` octree and a uniform cell-centred Cartesian grid. Construct the bridge with the adaptive solver options. Its `adaptive` solver exposes the usual stepping, regridding and budget methods.

```ts
// Use the same Cartesian chart and bounds for both solvers.
const bridge = new RadiationAmrBridge(adaptiveOptions)
bridge.adaptive.adapt(markForRefinement)

const geometry = createCoupledSpacetime(coupledOptions)
const projected = bridge.restrict(geometry)
const coupled = createCoupledSpacetime({
  ...coupledOptions,
  radiation: {...coupledOptions.radiation, initialize: projected.initialize},
})

// Make a fresh adaptive solver using the current octree topology.
const restored = bridge.prolong(coupled)
```

Both directions accept the live coupled solver through its public `grid`, `metricAt` and, for `prolong`, `radiationAt` interfaces. `restrict` also returns a read-only array of local moments in x-fastest order. Its initializer is a snapshot lookup at uniform cell centres. Use it with the same grid and metric slice supplied to `restrict`. `prolong` returns a bridge with the original adaptive options and topology as they apply at transfer time. The new solver starts at time zero with a fresh energy budget.

## Variables and weights

The transfer uses geometric units with \(G=c=1\). Coordinates and time are in a common length unit. Eulerian energy density \(E\) and orthonormal flux \(F_{\hat i}\) have units of inverse length squared. At each source cell centre the bridge uses the solver's spatial frame to convert flux to the covariant Cartesian components \(F_i\). The coordinate energy density is \(e_K=\alpha E-\beta^iF_i\).

The bridge remaps the four components \(\sqrt{\det\gamma}(e_K,F_i)\). It treats these as piecewise constant and weights each source value by the Cartesian coordinate overlap volume divided by the destination cell's coordinate volume. The metric determinant is already included in the transferred components. Summing those densities times each grid's coordinate cell volume preserves the integrated coordinate energy and momentum components to floating-point precision. On a stationary chart the energy component is the Killing energy. During coupled evolution a time-dependent metric can do work on the radiation.

Destination cell-centre lapse, shift and spatial metric determine the local moments returned to the destination solver. Changing resolution can average away spatial variation. A roundtrip across different partitions generally preserves the integrated components while changing individual cell values.

## Compatibility

- Both grids must cover the same axis-aligned Cartesian box with identical bounds, axis order and units. Uniform cell faces may cut through octree leaves. Both grids must use the same time coordinate, spatial chart and slicing. For custom metrics the caller supplies that chart contract.
- The octree's metric sampler must stay stationary and deterministic. At uniform cell centres the bridge compares lapse, shift and all six spatial metric components with that sampler using a tolerance of `1e-10 × max(1, |a|, |b|)` for each component. A coupled slice that has moved away from the stationary geometry can fail this check. Metric gradients and time derivatives do not enter snapshot transfer.
- The bridge rejects incompatible bounds and metrics, known spherical charts, missing uniform radiation and destination states outside the M1 realizability cone. Strong metric variation can make a conservative average unrealizable in the destination frame. The bridge does not clip flux or inject energy to repair such a state.
- Transfer covers a single radiation snapshot. Coupled and adaptive stepping, boundary fluxes, metric work, and matter exchange remain the responsibility of their respective solvers.
