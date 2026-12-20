// Gall isographic (equirectangular, 45°) alone: the entry `@dajiaohuang/orbcraft/projections/gall-isographic`. Since 0.49 (docs/guides/projection-tools.md).
// Gall's isographic (1855): the equirectangular map with standard parallels ±45°, x = λ cos 45°, y = φ (Snyder
// 1987, p. 90). The scale at the middle of the map for matchZoom (`centreScale`): the root of cos 45° / cos φ.
import {geoProjection} from 'd3-geo'
import type {GeoRawProjection} from 'd3-geo'
import {RAD} from '../../core/angles'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

// cos 45° as JavaScript computes it.
const COS45 = 0.7071067811865476
const raw: GeoRawProjection = /* @__PURE__ */ Object.assign((lambda: number, phi: number): [number, number] => [lambda * COS45, phi], {invert: (x: number, y: number): [number, number] => [x / COS45, y]})

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const gallIsographicFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.2214414691, -1.5707963268], [2.2214414691, 1.5707963268]]
/** The definition `/projections` holds for 'gall-isographic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'gall-isographic', name: {en: 'Gall isographic (equirectangular, 45°)', zh: '高尔等距圆柱（45°）'}, family: 'cylindrical', properties: ['equidistant'],
  create: () => geoProjection(raw), camera: 'longitude', centreScale: latitude => Math.sqrt(COS45 / Math.cos(latitude * RAD)), frame: gallIsographicFrame, bounds: () => bounds,
}
/**
 * Makes 'gall-isographic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
