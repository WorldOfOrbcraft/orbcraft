# lib-physics-0240: rigid and structural physics for modular machines (`./physics`)

The physics of the DriftRelay prototype (离轴, a modular-mech duel built on Three.js and Rapier 3D), and the parts of
its physics selection note that the game left out (materials, load distribution, fatigue, heat, aerodynamics,
continuous permanent deformation), distilled into orbcraft. The numerical work runs in a Rust kernel compiled to
WebAssembly; a TypeScript backend runs the same operations where WebAssembly is missing. Nothing in it is specific
to DriftRelay: the parts, masses and thrusts of its tests live in the test fixture.

New entry `./physics` (`src/physics/`). `./simulation` stays the planetary simulations (climate, orbits, n-body
gravity); rigid machines are a different scale and a different set of users, so they get their own entry.

## Layers

AGENTS.md keeps scientific data, authored settings and illustrative simulations apart. Each module says which it is
(`PhysicsLayer` in `contract.ts`):

| Layer | Modules | What it means here |
| --- | --- | --- |
| physics | `mass`, `forces`, `rigid`, `graph`, `loads`, `thermal` | Classical mechanics that hold whatever the numbers: composite mass properties, Newton–Euler, momentum conservation in a split, linear elastic equilibrium on the connection graph, conduction and radiation balance. |
| authored | `materials` (registry), `field` (registry), the damage rules of `damage`, `power` budgets, solver settings and damping | Settings a world author chooses. The four built-in materials are fictional (`source: 'fictional, orbcraft 0.24.0'`); register measured ones with `layer: 'physics'` and a `source`. |
| illustrative | `aero` (`AERO_LAYER`) | Tunable drag and plate lift for play and teaching; density and wind are parameters, not an atmosphere. |

## Modules (each usable alone)

| Concept | API | Notes |
| --- | --- | --- |
| Units, layouts | `contract.ts`: `PHYSICS_UNITS`, `OP_*`, strides, `STEFAN_BOLTZMANN`, `STEP_DEFAULTS`, `BACKEND_TOLERANCE` | SI throughout. A body's frame has its origin at its centre of mass; quaternions `[x, y, z, w]`, body to world. The one contract of both backends. |
| Backend | `physicsBackend(backend)`, `runPhysics(input, backend)` | `'auto'` (WebAssembly where available), `'wasm'`, `'ts'`. |
| Mass properties | `massProperties(parts)`, `massPropertiesTs`, `boxInertia`, `sphereInertia`, `cylinderInertia`, `rotateInertia`, `parallelAxis`, `principalAxes` | Parallel axis theorem over parts with their own inertia. `massPropertiesTs` never bundles the kernel. |
| Forces and torques | `wrench`, `nozzleDirection`, `thrusterForces` | Thrusters push at their mount along a body-frame direction; off-centre thrust gives a torque. |
| Rigid step | `stepRigid(world, options)`, `packWorld`, `detectContacts`, `hingeFrom`, `kineticEnergy`, `linearMomentum`, `angularMomentum`, `pointVelocity`, `worldPoint` | See *Integrator*. Returns new bodies; inputs are never modified. |
| Joints | `HingeJoint` in `RigidWorld.joints` | Single axis; limits; position motor as a torque-limited spring–damper (soft constraint); speed guard. A joint carries its downstream bodies. Per-step reaction impulses on B are returned (for the load solve). |
| Collision | `CollisionShape` in `RigidWorld.shapes` | Sphere, box, static plane; several per body; group/mask filters. See *Collision*. |
| Connection graph, splitting | `components`, `reachable`, `splitBody`, `shiftParts` | Pieces inherit the velocity field: v + ω × (c_i − c), same ω. Mass, linear and angular momentum are conserved exactly; positions do not move. |
| Structural loads | `solveLoads`, `permanentShape` | Axial and shear springs per connection; external forces plus d'Alembert inertial loads −m (a + α × r + ω × (ω × r)); Jacobi-preconditioned conjugate gradients; each component held at one node (the root where given). Redundant paths share load by stiffness. |
| Materials | `registerMaterial`, `getMaterial`, `listMaterials`, `connectionStiffness`, `shearModulusPa`, `yieldAt`, `ultimateAt`, `cyclesToFailure` | Density, stiffness, yield, ultimate, Basquin fatigue, plasticity, heat capacity, conductivity, emissivity, thermal softening. |
| Damage, fatigue, permanent set | `connectionDemand`, `updateConnections`, `freshConnection` | Demand = load over yield (1 at yield). Past yield a share of the stretch stays as a permanent offset and health drops; the ultimate stress breaks; Miner's rule on half cycles between turning points. |
| Stabilisation fields | `allocateField`, `proportionalField`, `registerFieldModel`, `getFieldModel`, `listFieldModels` | Default model from the selection note: min(share × D, C), scaled evenly when energy runs short. Models see demands only, never bodies. |
| Heat | `stepThermal`, `heatCapacity`, `conductance`, `thermalEnergy` | Lumped nodes, conduction, convection, radiation; backward Euler with radiation linearised per step; fixed nodes as sinks. |
| Power | `allocatePower` | Each connected circuit is an independent network; priorities; recharge bounded by capacity; switching a source off changes capability, not mass. |
| Aerodynamics | `aeroForces` | Quadratic drag and thin-plate lift with stall, per surface, as world forces and torques for `stepRigid`. |
| Capabilities | `physicsCapabilities` | The honest list below, as a literal. |

### Continuous permanent deformation

`updateConnections` turns overload into a permanent offset per connection; `solveLoads` treats offsets as initial
strain, and `permanentShape(nodes, edges)` solves the unloaded structure with them: the whole shape bends
continuously, not just the overloaded joint. Feeding the deformed positions back into `massProperties` changes the
mass properties and, from then on, the trajectory — as the note requires (fields and damage leave trajectories alone
until the configuration changes).

## Integrator

Semi-implicit (symplectic) Euler with a fixed step. Per step: forces into velocities; the gyroscopic term ω × Iω
taken implicitly in the body frame (one Newton step, Catto 2015) — explicit integration of it gains energy and blows
up for fast, elongated bodies; joints and contacts by sequential impulses (Gauss–Seidel, `iterations` passes,
Baumgarte feedback `baumgarte`/dt on position error, contact slop); positions from the new velocities; quaternions
renormalised.

- First order: global position error O(dt).
- Linear momentum: exact without external forces (tested bit for bit, and to 1e-12 through sphere collisions).
- Energy: does not grow with no forces and no constraints. A spin about a principal axis keeps it to 1e-12 over 900
  steps; a tumble near the intermediate axis loses some — the test body (2 kg box, ω ≈ 5 rad/s about the middle
  axis, dt = 1/90 s) lost 3.6 % of its kinetic energy in 11 s. Angular momentum then drifts by O(dt).
- Joint and contact constraints: no warm starting, so stacks need more iterations than Rapier for the same stiffness.
- Damping (`linearDamping`, `angularDamping`) is an authored game rule: v ← v / (1 + dt c), default 0.

## Collision

Evaluated before writing:
- **parry3d as an optional crate**: the kernels of `native/compute` are single-file `rustc` builds without Cargo
  (`native/build.ts`), so a crate dependency means a new Cargo project like `native/graph`. Rapier 0.19.3's
  WebAssembly (which DriftRelay inlines) is 1.57 MB (`rapier_wasm3d_bg.wasm`; the inlined `rapier.mjs` is 2.24 MB,
  834 kB gzip); parry alone was not built here and its size is not claimed.
- **Chosen: own simple shapes** in the kernel, 86.6 kB of WebAssembly for the whole physics kernel (46 kB gzip as
  inlined base64). Sphere–sphere, sphere–box, sphere–plane, box–plane, box–box by the separating axis test (15 axes;
  the contacts are the vertices of each box inside the other, else one closest point of the two support edges);
  sweep and prune on x; Coulomb friction with two tangents; restitution above a threshold speed.
- **Not supported** (also in `physicsCapabilities.notSupported`): continuous collision detection (DriftRelay turned
  it on in Rapier; fast thin parts can tunnel here), meshes and hulls, capsules and cylinders, sleeping and islands,
  warm starting, ball/slider/fixed joints (parts of one rigid island are one body), beam bending and buckling,
  networked rollback.

## Rust and TypeScript

`native/compute/physics.rs` and `src/physics/fallback.ts` implement operations `OP_MASS`, `OP_STEP`, `OP_LOADS`,
`OP_THERMAL`, `OP_CONTACTS` over the packed layouts of `contract.ts`, in the same order of floating-point operations.
Results are bit-identical in the tests until a platform's `atan2` differs in the last place (the hinge angle);
collisions are chaotic and amplify such a difference after a few hundred steps, as between any two engines.
`BACKEND_TOLERANCE` (relative to the largest magnitude): mass 1e-12, one step 1e-9, a thousand contact-free steps
1e-6, loads 1e-8, heat 1e-9; `tests/unit/physics-0240-parity.spec.ts` checks them (the contact scene over 120 steps).
The registries and bookkeeping (materials, fields, damage rules, power, graph, aero) take JavaScript callbacks or
are cheap, and stay TypeScript.

`src/native/index.ts` `nativeKernels` lists the crate with its fallback.

## Tests

`tests/unit/physics-0240.spec.ts` (22 tests) and `physics-0240-parity.spec.ts` (3). The 15 groups of DriftRelay's
`verify.mjs`, by meaning (game rules such as the 90-second limit and AI duels become the physics they relied on):

| DriftRelay group | Here |
| --- | --- |
| 1 presets, invalid blueprints, redundant supports | one cut edge of a square keeps it connected; two struts halve the load; invalid input throws |
| 2 field changes load, not trajectory | thrust, loads, field, damage each step: trajectories equal bit for bit, damage lower with the field |
| 3 power saturation shared | four equal requests, cost 1.05, 2.1 J: 2 carried, equal shares; the note's D = 1.6, C = 0.8 table |
| 4 split conserves mass and momentum, debris rigid | plus angular momentum and unchanged part positions |
| 5 off-centre thrust rotates, symmetric cancels | both backends |
| 6 articulated fins, wall contacts | motor against a limit stays at the limit; a block bounces off a wall, contact impulses reported |
| 7 limited hover braking; capability after detach | capped force takes exactly F dt / m; legs cut from their circuit get no power |
| 8 time limit | fixed steps replay bit for bit |
| 9 maximum build | 44 parts, mass and a sustained thrust run |
| 10 left/right thrust opposite torque; idle | both backends |
| 11 axis control, nested branches, detaching | motorised shoulder carries the forearm > 0.65 m; nested hinge holds; detached, the other arm's joint still holds |
| 12 channels, trim, jet directions | nozzle directions; two jets on one key push sideways with no drift along z |
| 13 no automatic turn, independent drift | turning keeps the drift velocity |
| 14 electronic isolation keeps mass | a source switched off supplies nothing; mass properties unchanged |
| 15 complete duels, finite replay | 90 s contact-rich run in an arena: finite, bounded energy, stored power in range |

Also: parallel axis theorem and principal axes, energy bounded and momentum exact, contacts (box on plane, sphere in
box, filters, a box settling on a box), yield → permanent shape, ultimate → break, fatigue within 2 % of N(Sa), heat
softening, the material registry, conduction energy balance, radiation and convection losses, fixed nodes,
independent circuits and priorities, aerodynamics (drag, lift, wind, torque). `shaking-0240-physics.spec.ts` checks
the entry's tree shaking.

## Benchmarks

`bun tools/perf/physics-0240.ts --rounds 5 --driftrelay <DriftRelay source> --rapier <folder with
@dimforge/rapier3d-compat@0.19.3>`; Windows 10, Bun 1.4.4, median of 5 alternating rounds of 9 runs, milliseconds per
call. The step scene: two flat machines of n box parts (one compound body each), one on a floor, the other dropped on
it, gravity on, timed once they touch; Rapier's scene has the same colliders (its own contact manifolds and islands,
so the work is comparable, not identical).

| Case | Rust/WASM | TypeScript | Rapier 0.19.3 | DriftRelay JS |
| --- | --- | --- | --- | --- |
| step, 2 × 44 parts (125 contacts) | 0.066 | 0.664 | 0.288 | — |
| step, 2 × 300 parts (30 contacts) | 0.185 | 0.779 | 0.713 | — |
| mass properties, 44 parts | 0.006 | 0.011 | — | 0.004 (`stats`: mass and centre only, no inertia) |
| mass properties, 300 parts | 0.036 | 0.064 | — | 0.022 (same) |
| structural loads, 44 nodes, 74 connections | 0.055 | 0.216 | — | — (the game has no load solve) |
| structural loads, 300 nodes, 564 connections | 0.939 | 4.367 | — | — |
| split, 44 parts | — | 0.017 | — | 0.009 (`connected` only: no new bodies) |
| split, 300 parts | — | 0.077 | — | 0.328 |
| connection graph, 44 parts | — | 0.008 | — | 0.068 (`graph`, with the joint tree) |
| connection graph, 300 parts | — | 0.210 | — | 0.492 |
| field allocation, 74 / 564 connections | — | 0.003 / 0.011 | — | — |

At 90 Hz a frame has 11 ms; the 44-part duel step with loads and field costs about 0.13 ms on the WASM backend (step 0.066, loads 0.055, field 0.003).

## Entry sizes

`bun tools/perf/entry-sizes.ts` (minified, gzip level 9): `./physics` whole 149 982 B / 60 992 B gzip; `stepRigid`
alone 134 864 / 55 033 (the WebAssembly kernel is inlined as base64, 115.5 kB of it); `splitBody, allocateField,
allocatePower` 3 485 / 1 720 (no kernel). No existing entry changes size: `./physics` is imported by nothing else
(`tests/unit/shaking-0240-physics.spec.ts`).

## Behaviour changes

- New entry `./physics`; nothing existing changed behaviour.
- `nativeKernels` (`./native`) has one more row (`native/compute/physics.rs`). Code that expects a fixed length must
  filter by `crate` instead.
- `tools/check-definitions.ts` gains two rules: the Stefan–Boltzmann constant lives in `src/physics/contract.ts`,
  the quaternion rotation of a vector in `src/physics/math.ts`.

## Site needs

No site's `docs/library-needs.md` asks for rigid or structural physics (the "inertia" entries there are camera
fling in `./view/interact`, already in the library). Nothing to delete in the sites. DriftRelay itself (not an
orbcraft site) could replace `parts.mjs` `stats`, `graph`/`connected` and the field part of `sim.mjs` `settle` with
`massProperties`, `components`/`splitBody` and `allocateField`.

## Not done

- Rapier-grade contacts (warm starting, persistent manifolds, CCD) and more shapes: see *Collision*.
- Beam elements (bending moments, buckling): the spring lattice has axial and shear only.
- A demo page in the dev showcase (optional in the brief): not done this round.
- Networked rollback and replay storage: the step is deterministic for the same backend and inputs, which is what a
  rollback layer needs, but no such layer is provided.
