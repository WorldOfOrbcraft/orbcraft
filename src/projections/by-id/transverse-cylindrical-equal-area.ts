// Transverse cylindrical equal-area alone: the entry `@dajiaohuang/orbcraft/projections/transverse-cylindrical-equal-area`. Since 0.49 (docs/guides/projection-tools.md).
import type {GeoRawProjection} from 'd3-geo'
import {transverseProjection} from '../transverse'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// Lambert's cylindrical equal-area map in the transverse aspect (Snyder 1987, ch. 10): its raw projection transposed.
const raw: GeoRawProjection = /* @__PURE__ */ Object.assign((lambda: number, phi: number): [number, number] => [Math.sin(phi), -lambda],
  {invert: (x: number, y: number): [number, number] => [-y, Math.asin(x > 1 ? 1 : x < -1 ? -1 : x)]})

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// The world at zoom 0 is 256 pixels along the central meridian's great circle (`unitWidth` 2π), as transverse Mercator's
// square: the map is taller than it is wide.
// 2π written out: Bun keeps `2 * Math.PI` in a bundle as if it could run code.
const TAU = 6.283185307179586
// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-1, -3.1415926536], [1, 3.1415926536]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'transverse-cylindrical-equal-area' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'transverse-cylindrical-equal-area', name: {en: 'Transverse cylindrical equal-area', zh: '横轴等积圆柱'}, family: 'cylindrical', properties: ['equal-area'],
  create: () => transverseProjection(raw), camera: 'rotate', unitWidth: TAU, centreScale: 0.9999999999997462, bounds: () => bounds,
}
/**
 * Makes 'transverse-cylindrical-equal-area' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
