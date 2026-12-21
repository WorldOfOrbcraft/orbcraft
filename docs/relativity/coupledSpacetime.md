# Live BSSN-W, GRMHD and grey M1 radiation

`createCoupledSpacetime` evolves a regular spacetime and an ideal gamma-law GRMHD fluid together in geometric units, with \(G=c=1\). The solvers share a periodic Cartesian cell-centred grid with at least eight cells on each axis. The fluid uses the existing HLL or LLF fluxes and defaults to upwind constrained transport. An optional grey M1 radiation field transports energy and momentum and sources the live geometry.

```ts
import {createCoupledSpacetime} from '../../src/physics/relativity/coupledSpacetime'
import {idealGasEos3D} from '../../src/physics/relativity/kerrFluidPhysics'

const rho = 0.012
const p = 0.003
const photonEnergy = 0.016
const run = createCoupledSpacetime({
  spacetime: {
    grid: {nx: 8, halfExtent: 2},
    initialData: {kind: 'flat-flrw', dust: rho, radiation: 3 * p + photonEnergy},
  },
  fluid: {
    eos: idealGasEos3D(4 / 3),
    initialize: () => ({rho, p, v1: 0, v2: 0, v3: 0}),
  },
  radiation: {initialize: () => ({E: photonEnergy, fx: 0, fy: 0, fz: 0})},
})
run.advanceTo(0.5)
const centerCell = run.primitive(4, 4, 4)
const photons = run.radiationAt(4, 4, 4)
const {spacetime, fluid, radiation} = run.diagnostics()
```

The flat-FLRW seed sets the initial expansion from the total normal energy \(\rho + 3p + E\). Its `radiation` value includes both the gas internal energy and the photon energy. The separate top-level `radiation.initialize` creates the photon state. Its inputs are cell-centre coordinates and its output is the undensitized Eulerian orthonormal \((E,F^{\hat i})\), with \(E>0\) and \(|F|\leq E\). `radiation.closure` defaults to Levermore. Omit the top-level `radiation` option for GRMHD-only evolution.

## Stage coupling

The shared SSP-RK3 stages occur at \(t\), \(t+\Delta t\), and \(t+\Delta t/2\). At each stage, GRMHD samples the matching geometry at cell centres and faces. Radiation evolves \(\sqrt{\gamma}(-R^0{}_0\alpha, F_i)\) with a piecewise-constant periodic Rusanov flux and the dynamic metric source, including energy work from the changing metric. Metric time derivatives use the existing ADM kinematic and gauge expressions. The recovered gas, staggered magnetic field and radiation closure supply Eulerian energy, covariant momentum and covariant spatial stress for the BSSN right-hand side. All three states use the same Runge–Kutta weights. Final recovery uses the final geometry after BSSN algebraic projection.

By default photons and gas interact through gravity. To add local absorption, emission and scattering, provide `radiation.exchange.thermal` with the existing `RadM1ThermalModel` interface. The exchange uses a conservative backward-Euler solve on the final metric with the chosen M1 closure. This split exchange is first-order in time. The Hamiltonian guard includes the post-exchange stress.

`stableStep()` combines the BSSN, fluid and radiation CFL estimates. `step(dt)` commits all states and budgets after final recovery, realizability checks and the optional Hamiltonian guard pass. In `advanceTo()`, earlier successful steps remain committed if a later step fails.

`field(name)` and `snapshotFields()` return copies in BSSN field order with \(x\) varying fastest. `primitive(i,j,k)`, `conserved(i,j,k)`, `metricAt(i,j,k)`, `radiationAt(i,j,k)` and `matterAt(i,j,k)` sample one committed cell. `radiationAt` returns local Eulerian moments when enabled. `matterAt` combines fluid and radiation projections. `diagnostics().radiation` includes the integrated coordinate energy, initial energy, metric work, energy transferred to matter and budget residual. The paired fluid transfer is in `diagnostics().fluid.radiationTotals.energy`.

## Tested regime and limits

The homogeneous gas and the gas-plus-photon solution were checked against independently integrated Friedmann equations. For the mixed solution, \(E\propto a^{-4}\). On an \(8^3\) grid at \(t=0.5\), refining from 8 to 16 to 32 steps reduced the scale-factor, radiation-energy and Hamiltonian errors by more than a factor of six at each refinement. The finest errors were below \(10^{-6}\). Noncubic tests cover near-streaming pulse transport, anisotropic curvature and discrete magnetic divergence. The absorption test checks the predicted local radiation decay, the gas energy gain and the subsequent curvature response. The flat seeds in the spatial tests carry an initial constraint residual.

For general initial conditions, supply regular BSSN fields that satisfy the constraints for the combined stress and check the initial residuals. The supported scope is a single uniform periodic grid, positive-density ideal GRMHD and positive, realizable grey M1 moments on regular BSSN-W fields. The solver rejects a non-realizable stage or final radiation state. Spatial convergence in strong fields and shocks, vacuum interfaces, punctures, isolated boundaries, multigroup radiation and AMR are outside this validation. The existing metric derivatives describe the continuum kinematics and gauge, so discrete BSSN dissipation and post-step projection can also contribute to constraint error.
