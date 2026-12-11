// Foucaut sinusoidal alone: the entry `@dajiaohuang/orbcraft/projections/foucaut-sinusoidal`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoFoucautSinusoidal} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8418998671, -1.4209499336], [2.8418998671, 1.4209499336]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'foucaut-sinusoidal' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'foucaut-sinusoidal', name: {en: 'Foucaut sinusoidal', zh: '富科正弦'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoFoucautSinusoidal, camera: 'rotate', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'foucaut-sinusoidal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('foucaut-sinusoidal')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection foucaut-sinusoidal is already registered' : 'foucaut-sinusoidal')
  registered.set('foucaut-sinusoidal', definition)
  forgetRange()
}
