// orbcraft/physics (0.24.0): rigid-body and structural physics for modular machines, distilled from the DriftRelay
// prototype and its physics selection note. Each module stands alone; docs/physics-0240.md describes the models.
// Layers (contract.ts PhysicsLayer): physics — mass, forces, rigid, graph, loads, thermal; authored — materials,
// field, damage rules, power budgets; illustrative — aero.
export * from './contract'
export {physicsBackend, runPhysics, type PhysicsBackend} from './kernel'
export {boxInertia, sphereInertia, cylinderInertia, rotateInertia, parallelAxis, massProperties, massPropertiesTs, principalAxes, type MassPart, type MassProperties} from './mass'
export * from './forces'
export * from './rigid'
export * from './graph'
export * from './loads'
export * from './materials'
export * from './damage'
export * from './field'
export * from './thermal'
export * from './power'
export * from './aero'
// 0.31 (docs/sim-0310.md §5–6): radiative cooling and Planck radiance moved from orbcraft/gpu; equilibrium tides.
export * from './radiation'
export * from './radiativeCooling'
export * from './tide'
// 0.32: glow of the shock-heated impact plume (also `./physics/shock-plume`; `./physics/tide` and
// `./physics/radiative-cooling` load without the physics kernel).
export * from './shockPlume'
// 0.49: impact and planetary-body realism (also `./physics/entry`, `./physics/blast`, `./physics/crater`,
// `./physics/ejecta`, `./physics/thermal-evolution`, `./physics/tidal-heating`; none loads the kernel).
export * from './entry'
export * from './blast'
export * from './crater'
export * from './ejecta'
export * from './thermalEvolution'
export * from './tidalHeating'
// 0.50: what an impact does after the crater: water layer, tsunami and ocean heat, seismic magnitude, stratospheric
// aerosols and the three-box energy balance with the CO₂ response (also `./physics/impact-ocean`, `./physics/seismic`,
// `./physics/aerosols`, `./physics/energy-balance`; none loads the kernel).
export * from './impactOcean'
export * from './seismic'
export * from './aerosols'
export * from './energyBalance'

/**
 * What this entry does and does not do. Kept literal so it can be checked against the code (tests/unit/physics-0240).
 */
export const physicsCapabilities = {
  backends: ['wasm (native/compute/physics.rs)', 'ts (fallback.ts)'],
  integrator: 'semi-implicit Euler, implicit gyroscopic term, fixed step',
  joints: ['hinge with limits, position motor (spring–damper, torque limited) and speed guard'],
  collision: {
    shapes: ['sphere', 'box', 'plane (static)'],
    pairs: ['sphere–sphere', 'sphere–box', 'sphere–plane', 'box–box (SAT; vertices inside the other box, else one edge–edge point)', 'box–plane'],
    broadphase: 'sweep and prune on x; planes test every other shape',
    friction: 'Coulomb, two tangents per contact',
    continuous: false,
    sameBody: 'shapes of one body never collide with each other',
  },
  structure: 'linear axial and shear springs on the connection graph (no bending moments), conjugate gradients',
  notSupported: ['continuous collision detection', 'meshes and convex hulls', 'capsules and cylinders as shapes', 'sleeping and islands',
    'warm starting', 'ball, slider and fixed joints (fix parts by merging them into one body)', 'beam bending and buckling', 'networked rollback'],
} as const
