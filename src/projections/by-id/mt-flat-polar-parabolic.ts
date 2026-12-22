// McBryde–Thomas flat-polar parabolic alone: the entry `@dajiaohuang/orbcraft/projections/mt-flat-polar-parabolic`.
import {mtFlatPolarParabolic, mtFlatPolarParabolicRaw} from '../pseudo/mt-flat-polar-parabolic'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own, since 0.18.0 (docs/proj-0180.md). */
export const mtFlatPolarParabolicFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: mtFlatPolarParabolicRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.908549624, -1.3887301497], [2.908549624, 1.3887301497]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'mt-flat-polar-parabolic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'mt-flat-polar-parabolic', name: {en: 'McBryde–Thomas flat-polar parabolic', zh: '麦克布赖德-托马斯平极抛物线'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: mtFlatPolarParabolic, camera: 'rotate', centreScale: 1, frame: mtFlatPolarParabolicFrame, bounds: () => bounds,
}
/**
 * Makes 'mt-flat-polar-parabolic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
