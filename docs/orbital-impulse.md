# Orbital impulses

`@dajiaohuang/orbcraft/simulation/orbitalTools` turns a short, physical action on a group of bodies into one velocity change per body. Use it when a stroke, a tool or a scripted event pushes, pulls, stirs, brakes or binds bodies in an orbital sandbox. The functions are pure. They never mutate their inputs and return `{changes, momentum}`. Each entry in `changes` holds `{id, dvx, dvy, dvz}` for one body whose velocity changes. `momentum` is the total Σ m·Δv delivered from outside the bodies. Pass the result to `applyImpulses` for updated copies, or apply each change through the host's own impulse command.

## Units and frame

Use one consistent system of length L, time T and mass M. Positions are in L, velocities in L/T, masses in M and durations in T. A gravitational parameter `gm = G·M` is in L³/T². Areal mass is in M/L², and drag coupling is in M/(L²·T). Missing `z`, `vz` and vector components are zero. Use `planar: true` for a planar simulation. Depth is then ignored on input, and every change lies in the XY plane. A body with `fixed: true` is an anchor of unlimited inertia. It never changes velocity and absorbs any reaction.

The functions apply the impulse approximation. The action lasts a short time, positions are held fixed during it and the result is applied at once. The error grows with the distance a body travels during the action compared with the scale over which the action changes. `pointMassImpulse` reduces that error by integrating its field along each body's straight drift. Advancing the simulation afterwards shows the motion. Applying the impulse does not require playback.

## Models

| Function | Physical model | Mass dependence | Bound on the change |
| --- | --- | --- | --- |
| `sweepImpulse` | A moving surface strikes the bodies it passes. The contact share is the body's cross-section πR² times `arealMass`. Contact fades smoothly to zero at `width` beyond the body's surface. With `axis`, the swept edge is a sheet along that axis, such as a stroke seen along the line of sight. | Δv = (1+e)·M/(M+m)·max(0, u − vₙ). Light bodies approach (1+e)·u and heavy ones the impulse limit (1+e)·M·u/m | (1+e)·u − vₙ, along the direction of travel only |
| `shellImpulse` | An expanding spherical shell, such as a blast front. The share is the shell mass times the solid-angle fraction `shellCapFraction(r, R)`. It equals ½(1 − √(1 − R²/r²)) and approaches R²/4r² at a distance. | As for a sweep, radially | (1+e)·(u − v_r) |
| `pointMassImpulse` | A Plummer-softened mass that exists for `duration`. The field is integrated by three-point Gauss–Legendre quadrature along each body's drift. | None: all masses fall together | gm·τ·2/(3√3·ε²) |
| `dragImpulse` | Linear drag in a moving medium: Δv = (u − v)(1 − exp(−β·πR²·τ/m)) | Stopping time m/(β·πR²) | Never overshoots the flow |
| `vortexImpulse`, `rankineVortex` | Drag in a Rankine vortex: solid rotation inside `core`, falling as 1/ρ outside it, with drag coupling tapering to zero at `extent` | Stopping time | Local flow speed |
| `brakeImpulse` | Drag in a still medium near a point. Bodies slow towards `frame` and keep their direction. Nothing stops at once. | Stopping time | The current speed |
| `tetherImpulse` | Tethers reel each listed pair together at a closing speed. Pairs act together on the initial state. | Reduced mass: the heavier end moves less | Requested closing speed |
| `pairVelocityImpulse`, `circularPairVelocity` | Internal impulses set a pair's relative velocity. `circularPairVelocity` gives a circular orbit about the barycentre with the simulation's G and softening. It uses `fallbackSpeed` when gravity cannot bind the pair. | Reduced mass | Target relative velocity |

`dominantAttractor` finds the body with the strongest softened pull on a given body, which is the natural primary for circularisation. `smoothWindow(d, R)` is the compact weight (1 − (d/R)²)² used for soft edges. `combineImpulses` adds outcomes per body.

## Conservation and honesty

- Tethers and pair binding are internal. Σ m·Δv is zero and the barycentre keeps its motion unless an anchor takes the reaction. A pair turns about its barycentre, not about the midpoint between its screen positions.
- Sweeps, shells, temporary masses and drag are external: the agent or medium supplies the momentum reported in `momentum`.
- A temporary point mass gives every body the same free-fall change, whatever its mass. A negative `gm` repels, but anti-gravity has no Newtonian counterpart. For a physical push away from a point, use `shellImpulse`.
- Every model has a finite bound, so extreme masses, coincident centres and tiny radii give finite changes. Out-of-range input raises `RangeError`.
- Persistent `OrbitalField`s remain authored settings integrated by the collision solver. A one-off action should not also create a field. That would apply its force twice.

## Mapping a screen stroke

A host converts a stroke into these quantities without letting the screen geometry leak into the physics:

- **Speed and time**: divide the stroke's mean speed in CSS px/s by the zoom to get L/T, and use its duration as the action time. Both are robust to sampling density.
- **Reference scale**: use one hand coupling for the whole scene, for example the median body mass and radius. Then the reference body at the reference distance gains a chosen fraction of the hand speed, and every other body follows from its own mass, size and distance. Do not derive the coupling from the bodies a stroke happens to select.
- **Depth and direction**: in 3D, place a point action on the line of sight through the stroke centre, at the mass-weighted view depth of the bodies it acts on. Map screen directions through the view basis. Use the view normal as the axis of sheets, vortices and pair orbits. Clockwise on a Y-down screen is right-handed about the normal towards the viewer. In a planar simulation, intersect the stroke with the plane and use ±Z as the axis.
- **Bodies affected**: field-like actions, such as point masses, shells, sweeps, vortices and brakes, apply to every body. Their own spatial falloff keeps the effect local. Tethers and binding apply to the bodies the stroke selected.

`tests/unit/orbital-impulse.spec.ts` checks every model against closed forms and limits, independent RK4 and leapfrog integrations, rotation covariance, planar mode, sampling density and edge cases.
