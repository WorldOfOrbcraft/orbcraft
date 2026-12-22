// Ginzburg VI alone: the entry `@dajiaohuang/orbcraft/projections/ginzburg-6`. Since 0.49 (docs/guides/projection-tools.md).
// d3-geo-projection's Ginzburg VI, its inverse polished by Newton's method (`../polish`: d3's stops 10⁻⁵ ° short).
import {geoProjection} from 'd3-geo'
import {ginzburg6Raw} from '../polynomial/ginzburg-6'
import {polishedInverse} from '../polish'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

const raw = /* @__PURE__ */ polishedInverse(ginzburg6Raw)

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.617993878, -1.9053771433], [2.617993878, 1.9053771433]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'ginzburg-6' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'ginzburg-6', name: {en: 'Ginzburg VI', zh: '金兹堡 VI'}, family: 'polyconic', properties: [],
  create: () => geoProjection(raw).scale(130.945), camera: 'rotate', centreScale: 0.9128709291753394, bounds: () => bounds,
}
/**
 * Makes 'ginzburg-6' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
