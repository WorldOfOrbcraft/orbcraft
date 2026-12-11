// Hill eucyclic alone: the entry `@dajiaohuang/orbcraft/projections/hill`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoHill} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.5984167927, -1.8656158765], [2.5984167927, 1.1121585481]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'hill' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'hill', name: {en: 'Hill eucyclic', zh: '希尔'}, family: 'pseudoconic', properties: ['equal-area'],
  create: geoHill, camera: 'rotate', centreScale: 1.0000000000009608, bounds: () => bounds,
}
/**
 * Makes 'hill' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('hill')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection hill is already registered' : 'hill')
  registered.set('hill', definition)
  forgetRange()
}
