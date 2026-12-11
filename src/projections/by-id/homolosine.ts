// Goode homolosine alone: the entry `@dajiaohuang/orbcraft/projections/homolosine`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoProjection} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'
import {homolosineRaw} from '../raws'

// d3-geo-projection's homolosine.js step for step, made here (`../raws`): d3's builds on its Mollweide, which a bundle
// cannot then copy into two maps loaded on demand.
const raw = /* @__PURE__ */ homolosineRaw()

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's, step for step; the definition carries it. */
export const homolosineFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.3614100349], [3.1415926536, 1.3614100349]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'homolosine' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'homolosine', name: {en: 'Goode homolosine', zh: '古德等积'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: () => geoProjection(raw), camera: 'rotate', centreScale: 1, frame: homolosineFrame, bounds: () => bounds,
}
/**
 * Makes 'homolosine' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('homolosine')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection homolosine is already registered' : 'homolosine')
  registered.set('homolosine', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
