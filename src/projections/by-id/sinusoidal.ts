// Sinusoidal alone: the entry `@dajiaohuang/orbcraft/projections/sinusoidal`.
import {geoSinusoidal} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

function sinusoidalRaw(lambda: number, phi: number): [number, number] {
  return [lambda * Math.cos(phi), phi]
}
/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const sinusoidalFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: sinusoidalRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.5707963268], [3.1415926536, 1.5707963268]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'sinusoidal' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'sinusoidal', name: {en: 'Sinusoidal', zh: '正弦'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoSinusoidal, camera: 'rotate', centreScale: 1, frame: sinusoidalFrame, bounds: () => bounds,
}
/**
 * Makes 'sinusoidal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
