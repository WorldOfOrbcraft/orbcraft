# Divergence-preserving magnetic AMR

The `magneticAmr` source module provides a block-structured, finite-volume ideal GRMHD solver for a prescribed stationary metric. Use `MagneticAmr3D` for a synchronized hierarchy or use the transfer and synchronization operators independently. Supply a coordinate domain, three root cell counts, a metric and an EOS. `initializeWithVectorPotential` takes the staggered discrete curl of a supplied vector potential for a roundoff-level divergence seed. Use `step()` to advance all active levels, `adapt()` or `adaptWithBoxes()` between steps, and `diagnostics()` to inspect leaf divergence and conservation budgets.

## Ten reusable capabilities

| # | Capability | API and invariant |
| --- | --- | --- |
| 1 | Topology and metric sampling | `createPatchGeometry`, `validateProperNesting2to1`, `discoverCoarseFineInterfaces` and `AmrMetricCache3D` define parent-aligned, half-open patch boxes, coarse–fine face and edge maps, and cached stationary metric data. |
| 2 | Conservative cell transfer | `prolongateFluidCells3D` and `restrictFluidCells3D` preserve each complete parent's coordinate-volume integral. Constant, minmod and MC reconstruction are available. The optional recovery check damps a common slope factor for the entire parent group. `unrealizableParents` counts groups whose constant fallback still requires a caller's recovery policy. |
| 3 | Divergence-preserving face prolongation | `prolongateStaggeredPatch3D` splits each outer face into four area-conservative quadrants and reconstructs the twelve internal faces. Each child receives one eighth of the parent net flux and has the same divergence density as its parent. Preserved fine faces can constrain halo reconstruction. |
| 4 | Staggered face restriction | `restrictFaceFluxes3D` averages four aligned fine face densities onto each coarse face, conserving the area-integrated magnetic flux. `patchDivergenceStats3D` and `cellDivergenceFromFaces3D` measure the resulting finite-volume divergence. |
| 5 | Fluid flux reflux | `AmrFluxRefluxRegister3D` tracks coarse and fine contributions with their stage time weights and face areas, then applies the mismatch to the neighboring uncovered coarse cells. |
| 6 | Magnetic curl reflux | `AmrCurlRefluxRegister3D` forms coarse–fine differences in time-integrated edge EMFs using both aligned fine edge segments. The signed discrete curl corrects uncovered coarse faces in concert with face restriction. |
| 7 | Subcycling and temporal interpolation | `planSubcycleSteps` partitions a parent interval subject to the fine CFL limit. `AmrSubcycleClock` tracks level time, and linear interpolation of conserved cells and staggered faces supplies intermediate parent data. The face interpolant preserves a common discrete divergence at both endpoints. |
| 8 | Primitive recovery and floors | `recoverPatchPrimitives3D` checks admissibility with the local metric and EOS. Optional density and pressure floors and a Lorentz cap leave the magnetic field intact. Committed floors report coordinate-volume changes in the five fluid conserved quantities over active cells. |
| 9 | Error tagging and box planning | `computeGrmhdErrorIndicators3D` combines density, pressure, magnetic energy and current-shear indicators with optional magnetization and Lorentz thresholds. `planRefinedBoxesFromTags3D` buffers and groups tags into disjoint, parent-aligned boxes. |
| 10 | Hierarchy evolution and regridding | `MagneticAmr3D` connects finite-volume steps, ghost fills, recursive subcycling, recovery and reflux. Regridding retains overlapping fine states and reconstructs new faces against their surviving seam values. Failed steps and rejected hierarchy changes restore the active state. |

## Coordinates and units

- The solver uses the metric's `x1`, `x2`, `x3` chart and coordinate time, with `G = c = 1` and rationalized magnetic units (`p_mag = b²/2`). In a length-valued Cartesian chart, time and position use the same length scale. For a Kerr metric normalized by mass `M`, the corresponding scales are `GM/c³` in seconds and `GM/c²` in metres. Angular chart coordinates, where applicable, use radians.
- Cell arrays store `sqrt(γ) [D, S1, S2, S3, e, B¹, B², B³]`, where `γ` is the spatial metric determinant, `D = ρW`, and `e` is the solver's coordinate energy density with `D` subtracted. Recovered primitives use proper rest-mass density, pressure and Eulerian coordinate components of velocity and magnetic field. Their scales follow the supplied EOS and density normalization.
- A staggered `Phi` value stores the face density `sqrt(γ) Bⁱ`. Multiply it by transverse coordinate area for integrated flux. Divergence uses the signed sum of those fluxes divided by coordinate volume. Edge EMFs are stored as coordinate components, with coordinate edge length and timestep supplying the weights for integrated circulation.

## Physical and numerical limits

Refinement is isotropic 2:1 in coordinate spacing with rectangular patches. The fixed metric models a background spacetime. The optional external four-force can represent prescribed cooling or drag, with its contribution tracked in the budget. This approximation does not evolve the metric, a radiation transport field, or explicit plasma resistivity.

Divergence preservation applies to staggered CT modes, compatible boundary data and a divergence-compatible initial field. Existing discrete divergence is transported through transfer rather than cleaned. Cell-sampled magnetic initialization can introduce divergence. Floors preserve face flux but can inject mass, momentum and energy. The conservation residual accounts for floor changes, boundary fluxes and prescribed sources, and the magnetic totals in CT use the synchronized root flux budget. These are discrete conservation diagnostics, with no claim of convergence for long physical integrations.

## Verification

Run `rtk proxy bun test tests/unit/relativity-magneticAmr.test.ts`. The 11 focused cases cover topology and curved metric caching, cell conservation and limiter fallback, staggered transfer, both reflux operators, CFL scheduling and time interpolation, recovery and floor budgets, tagging, single-level parity with `KerrFluid3D`, three-level periodic GRMHD, curved two-level cooling and open boundaries, and periodic regridding and rollback. The periodic regridding test checks maximum staggered divergence below `1e-13` immediately after regridding and below `1e-12` after the next step. The coverage is CPU binary64 on the supplied fixtures.
