import type {PlanetMaterial, PlanetMaterialModel} from './materials'

/** Reference surface and kelvin excess at unit heat for the Earth-like material.
 * Kept separate from the integrator so a shader needs no simulation state. */
export const HOT_ROCK_KELVIN = {surface: 288, scale: 1200} as const

/** The renderer and the material solver use the same temperature datum, unit and phase.
 * Drawing a field does not need the fluid, atmospheric or seismic model parameters. */
export const materialSurface = {
  ocean: {fluid: 'water', heatScaleK: HOT_ROCK_KELVIN.scale, surfaceTempK: HOT_ROCK_KELVIN.surface},
  rock: {fluid: null, heatScaleK: 1200, surfaceTempK: 210},
  ice: {fluid: null, heatScaleK: 173, surfaceTempK: 100},
  magma: {fluid: 'lava', heatScaleK: 600, surfaceTempK: 1000},
  gas: {fluid: 'gas', heatScaleK: 300, surfaceTempK: 165},
  star: {fluid: 'plasma', heatScaleK: 5000, surfaceTempK: 5772},
} as const satisfies Record<PlanetMaterial, Pick<PlanetMaterialModel, 'fluid'|'heatScaleK'|'surfaceTempK'>>
