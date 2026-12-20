// Cassini alone: the entry `@dajiaohuang/orbcraft/projections/cassini`. Since 0.49 (docs/guides/projection-tools.md).
// True to scale along the central meridian and along the great circles square to it.
import type {GeoRawProjection} from 'd3-geo'
import {transverseProjection} from '../transverse'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// The spherical Cassini, the transverse equirectangular map (Snyder 1987, ch. 13): the equirectangular raw transposed.
const raw: GeoRawProjection = /* @__PURE__ */ Object.assign((lambda: number, phi: number): [number, number] => [phi, -lambda],
  {invert: (x: number, y: number): [number, number] => [-y, x]})

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// The world at zoom 0 is 256 pixels along the central meridian's great circle (`unitWidth` 2π), as transverse Mercator's
// square: the map is taller than it is wide.
// 2π written out: Bun keeps `2 * Math.PI` in a bundle as if it could run code.
const TAU = 6.283185307179586
// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-1.5707963268, -3.1415926536], [1.5707963268, 3.1415926536]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'cassini' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'cassini', name: {en: 'Cassini', zh: '卡西尼'}, family: 'cylindrical', properties: ['equidistant'],
  create: () => transverseProjection(raw), camera: 'rotate', unitWidth: TAU, centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'cassini' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
