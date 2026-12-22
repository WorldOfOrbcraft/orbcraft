// McBryde–Thomas flat-polar sinusoidal alone: the entry `@dajiaohuang/orbcraft/projections/mt-flat-polar-sinusoidal`.
import {mtFlatPolarSinusoidal, mtFlatPolarSinusoidalRaw} from '../pseudo/mt-flat-polar-sinusoidal'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own, since 0.18.0 (docs/proj-0180.md). */
export const mtFlatPolarSinusoidalFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: mtFlatPolarSinusoidalRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8795721221, -1.4397860611], [2.8795721221, 1.4397860611]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'mt-flat-polar-sinusoidal' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'mt-flat-polar-sinusoidal', name: {en: 'McBryde–Thomas flat-polar sinusoidal', zh: '麦克布赖德-托马斯平极正弦'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: mtFlatPolarSinusoidal, camera: 'rotate', centreScale: 1, frame: mtFlatPolarSinusoidalFrame, bounds: () => bounds,
}
/**
 * Makes 'mt-flat-polar-sinusoidal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
