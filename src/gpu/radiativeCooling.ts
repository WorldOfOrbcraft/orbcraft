// Moved to orbcraft/physics in 0.31 (docs/sim-0310.md §5): radiative cooling is pure arithmetic. This path stays so
// existing imports of orbcraft/gpu keep working.
export {radiativeCooling, exposedSurfaceK, BASALT_COOLING, type CoolingCurve, type CoolingFragment, type CoolingMaterial, type CoolingState} from '../physics/radiativeCooling'
export {STEFAN_BOLTZMANN} from '../physics/contract'
