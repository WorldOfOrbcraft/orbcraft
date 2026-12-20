// Eckert–Greifendorff alone: the entry `@dajiaohuang/orbcraft/projections/eckert-greifendorff`. Since 0.49 (docs/guides/projection-tools.md).
// d3-geo-projection's Hammer raw projection with coefficient 4 (geoHammer().coefficient(4)): the azimuthal equal-area map of a quarter of the longitude, widened four times.
import {geoProjection} from 'd3-geo'
import {geoHammerRaw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.061467459, -1.4142135624], [3.061467459, 1.4142135624]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'eckert-greifendorff' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'eckert-greifendorff', name: {en: 'Eckert–Greifendorff', zh: '埃克特-格赖芬多夫'}, family: 'miscellaneous', properties: ['equal-area'],
  create: () => geoProjection(geoHammerRaw(4)), camera: 'rotate', centreScale: 0.9999999999999326, bounds: () => bounds,
}
/**
 * Makes 'eckert-greifendorff' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
