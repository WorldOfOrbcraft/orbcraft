// Airy's minimum-error azimuthal alone: the entry `@dajiaohuang/orbcraft/projections/airy`. Since 0.49 (docs/guides/projection-tools.md).
// d3-geo-projection's Airy (β = 90°: the hemisphere, clipped at 90°).
import {geoAiry} from '../adjustable/airy'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.0857295197, -3.0857295197], [3.0857295197, 3.0857295197]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'airy' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'airy', name: {en: "Airy's minimum-error azimuthal", zh: '艾里最小误差方位'}, family: 'azimuthal', properties: ['compromise'],
  create: geoAiry, camera: 'rotate', centreScale: 0.8466100360850851, bounds: () => bounds,
}
/**
 * Makes 'airy' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
