import type {PlanetForces} from '../../simulation/planetForces'
import type {PlanetMaterial} from '../../simulation/planetForces/materials'
import {materialSurface} from '../../simulation/planetForces/thermalScale'

/** Field and displayed materials may differ, e.g. an old scenario with a generic ocean solver.
 * Keep temperatures in kelvin until the lighting stage subtracts the undisturbed emission. */
export function fieldThermal(forces: Pick<PlanetForces, 'material'|'heatScaleK'>, mode: PlanetMaterial) {
  const source=materialSurface[forces.material??mode], shown=materialSurface[mode]
  return {
    surface:source.surfaceTempK,
    scale:Number.isFinite(forces.heatScaleK)?forces.heatScaleK:source.heatScaleK,
    reference:Math.max(source.surfaceTempK,shown.surfaceTempK),
    melt:shown.fluid==='lava'?shown.surfaceTempK+shown.heatScaleK:0,
  }
}
