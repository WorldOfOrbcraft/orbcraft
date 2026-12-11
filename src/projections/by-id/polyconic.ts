// American polyconic alone: the entry `@dajiaohuang/orbcraft/projections/polyconic`.
import {geoPolyconic} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -2.4076333597], [3.1415926536, 2.4076333597]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'polyconic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'polyconic', name: {en: 'American polyconic', zh: '美国多圆锥'}, family: 'polyconic', properties: [],
  create: geoPolyconic, camera: 'rotate', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'polyconic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('polyconic')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection polyconic is already registered' : 'polyconic')
  registered.set('polyconic', definition)
  forgetRange()
}
