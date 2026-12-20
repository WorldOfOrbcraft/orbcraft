// Hatano asymmetrical equal-area alone: the entry `@dajiaohuang/orbcraft/projections/hatano`. Since 0.49 (docs/guides/projection-tools.md).
// PROJ hatano (hatano.cpp). No frame: its halves differ, which a pseudocylindrical frame does not allow.
import {geoProjection} from 'd3-geo'
import {hatanoRaw} from '../separable'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

const raw = /* @__PURE__ */ hatanoRaw()

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.6703537556, -1.3107786739], [2.6703537556, 1.2769220202]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'hatano' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'hatano', name: {en: 'Hatano asymmetrical equal-area', zh: '波多野非对称等积'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 1.0000014700853321, bounds: () => bounds,
}
/**
 * Makes 'hatano' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
