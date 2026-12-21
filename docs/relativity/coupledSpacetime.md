# Live BSSN-W and GRMHD

`createCoupledSpacetime` evolves a regular spacetime and an ideal gamma-law GRMHD fluid together in geometric units, with \(G=c=1\). Both solvers share a periodic Cartesian cell-centred grid with at least eight cells on each axis. The fluid uses the existing HLL or LLF fluxes and defaults to upwind constrained transport.

```ts
import {createCoupledSpacetime} from '../../src/physics/relativity/coupledSpacetime'
import {idealGasEos3D} from '../../src/physics/relativity/kerrFluidPhysics'

const rho = 0.012
const p = 0.003
const run = createCoupledSpacetime({
  spacetime: {
    grid: {nx: 8, halfExtent: 2},
    initialData: {kind: 'flat-flrw', dust: rho, radiation: 3 * p},
  },
  fluid: {
    eos: idealGasEos3D(4 / 3),
    initialize: () => ({rho, p, v1: 0, v2: 0, v3: 0}),
  },
})
run.advanceTo(0.5)
const centerCell = run.primitive(4, 4, 4)
const {spacetime, fluid} = run.diagnostics()
```

Here the flat-FLRW seed sets the initial expansion from the total normal energy \(\rho + 3p\). All subsequent stress comes from the evolving GRMHD state. The `radiation` seed value represents the gas internal energy for this example.

## Stage coupling

The shared SSP-RK3 stages occur at \(t\), \(t+\Delta t\), and \(t+\Delta t/2\). At each stage, GRMHD samples the matching geometry at cell centres and faces. Metric time derivatives use the existing ADM kinematic and gauge expressions. The recovered gas and staggered magnetic field supply the Eulerian energy, covariant momentum and covariant stresses for the BSSN right-hand side. Both states use the same Runge–Kutta weights. The final fluid recovery uses the final geometry after BSSN algebraic projection.

`stableStep()` combines the BSSN and fluid CFL estimates. `step(dt)` commits the new geometry only after GRMHD completes its final recovery and the optional Hamiltonian guard passes. If a stage or final recovery throws, both solvers retain their prior committed time, fields, and conservation budgets. In `advanceTo()`, earlier successful steps remain committed if a later step fails.

`field(name)` and `snapshotFields()` return copies in BSSN field order with \(x\) varying fastest. `primitive(i,j,k)`, `conserved(i,j,k)`, `metricAt(i,j,k)` and `matterAt(i,j,k)` sample one committed cell. `diagnostics()` reports the matter-sourced constraints and separate GRMHD flux and metric-work budgets.

## Tested regime and limits

The homogeneous gas was checked against an independently integrated Friedmann equation, including \(\rho\propto a^{-3}\) and \(p\propto a^{-4}\). On an \(8^3\) grid at \(t=0.5\), halving the time step twice reduced the scale-factor, pressure and Hamiltonian errors by more than a factor of six at each refinement. The finest Hamiltonian L2 residual was below \(10^{-6}\). The noncubic magnetized test checks local stress feedback, anisotropic curvature, rest mass conservation and discrete magnetic divergence. Its prescribed inhomogeneous matter on a flat seed introduces an initial constraint residual.

For general initial conditions, supply regular BSSN fields that satisfy the constraints for the chosen fluid and check the initial residuals. The supported scope is a single uniform periodic grid, positive-density ideal GRMHD and regular BSSN-W fields. Spatial convergence with shocks and strong fields, vacuum-fluid interfaces, punctures, isolated boundaries, radiation and AMR are outside this validation. The existing metric derivatives describe the continuum kinematics and gauge, so discrete BSSN dissipation and post-step projection can also contribute to constraint error.
