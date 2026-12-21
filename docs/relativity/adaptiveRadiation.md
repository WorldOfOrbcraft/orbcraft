# Adaptive grey M1 radiation transport

`AdaptiveKerrRadiation3D` evolves transparent grey radiation on a stationary
metric over a rectangular coordinate domain. Octants split along all three
coordinate axes. The initial mesh can combine uniform subdivision through
`minLevel` with a spatial `refineInitial` selector. Initial moments are
Eulerian orthonormal values sampled at leaf centers.

`maxCells` defaults to 131072 leaves. The budget includes refinements before
sibling restriction. Exceeding it rejects the regrid without changing the
active mesh. Raise it explicitly for larger offline jobs after sizing memory.

Run `rtk proxy bun tools/benchmark-adaptive-radiation.ts` to compare a
localized periodic beam on uniform and adaptive meshes. Both runs use
the same analytic initial profile, finest spacing and end time. The
absolute error is evaluated on all 4096 finest-grid centers. Timings
separate setup from transport including regrids, with a cold run and
the median of five repeated advances. Coarser cells change the error.

```ts
const radiation = new AdaptiveKerrRadiation3D({
  lower: [6, 1, 1],
  upper: [9, 4, 4],
  metric: cartesianKerrSchildMetric(1, 0.3),
  minLevel: 2,
  maxLevel: 5,
  initial: (x, y, z) => ({
    E: 1 + Math.exp(-8 * ((x - 7) ** 2 + (y - 2) ** 2 + (z - 2) ** 2)),
    fx: 0.4, fy: 0, fz: 0,
  }),
})

for (let i = 0; i < 20; i++) {
  if (i % 4 === 0) radiation.adaptEnergy(0.12, 0.025)
  radiation.step()
}
const budget = radiation.energyBudget()
```

`adaptEnergy` marks leaves from their maximum relative Eulerian energy jump
across shared face tiles. For custom marking, use `adapt` and return
`'refine'`, `'keep'`, or `'coarsen'` for each current leaf. Each call changes
the mesh by at most one level locally, and coarsening requires all eight leaf
siblings to be marked. Both methods report counts of refined and coarsened
parents. Use a nonzero `minLevel` or `refineInitial` to resolve the initial
field. A single leaf has no neighboring energy samples.

The finite-volume state is the cell average of `√γ (eK, Fx, Fy, Fz)` in
coordinate volume. Prolongation copies this density to children and
restriction averages it over equal coordinate volumes. One area-weighted
Rusanov flux is computed for each shared face tile and contributes with
opposite signs to its two cells. This supports arbitrary differences in
leaf level, including across periodic seams. The signed Killing-energy
budget includes the net flux through extrapolating outer boundaries.
The stationary geometric source changes the coordinate momentum directly.
`cells()` returns copies with undensitized conserved moments.

The solver uses first-order time stepping and piecewise-constant
reconstruction with metric samples at cell centers. It advances all leaves
at the same time with a step bounded by the strongest face Courant
constraint. Regridding can lower this bound, so query `stableStep()` after
each regrid when specifying a step. A regrid transfer is skipped if the
conservative result lies outside the new cells' realizable moment cone.
A failed update throws before changing the state or budget. The domain
must contain regular metric samples. Matter coupling, excision, local
time stepping, and a well-balanced discretization are outside this solver.
