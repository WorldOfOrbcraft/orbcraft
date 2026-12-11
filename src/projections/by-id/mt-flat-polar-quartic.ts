// McBryde–Thomas flat-polar quartic alone: the entry `@dajiaohuang/orbcraft/projections/mt-flat-polar-quartic`.
import {geoMtFlatPolarQuartic, geoMtFlatPolarQuarticRaw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own, since 0.18.0 (docs/proj-0180.md). */
export const mtFlatPolarQuarticFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoMtFlatPolarQuarticRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.2214414691, -1.3256542962], [2.2214414691, 1.3256542962]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'mt-flat-polar-quartic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'mt-flat-polar-quartic', name: {en: 'McBryde–Thomas flat-polar quartic', zh: '麦克布赖德-托马斯平极四次'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoMtFlatPolarQuartic, camera: 'rotate', centreScale: .8685300682673, frame: mtFlatPolarQuarticFrame, bounds: () => bounds,
}
/**
 * Makes 'mt-flat-polar-quartic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('mt-flat-polar-quartic')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection mt-flat-polar-quartic is already registered' : 'mt-flat-polar-quartic')
  registered.set('mt-flat-polar-quartic', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
