// Nicolosi globular alone: the entry `@dajiaohuang/orbcraft/projections/nicolosi`. Since 0.49 (docs/guides/projection-tools.md).
// d3-geo-projection's Nicolosi globular: a hemisphere in a circle.
import {geoProjection} from 'd3-geo'
import {nicolosiRaw} from '../polynomial/nicolosi'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.9634954085], [3.1415926536, 1.9634954085]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'nicolosi' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'nicolosi', name: {en: 'Nicolosi globular', zh: '尼科洛西球状'}, family: 'polyconic', properties: [],
  create: () => geoProjection(nicolosiRaw).scale(127.267), camera: 'rotate', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'nicolosi' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
