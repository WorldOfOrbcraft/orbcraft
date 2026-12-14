// Lambert conformal conic alone: the entry `@dajiaohuang/orbcraft/projections/conic-conformal`.
import {geoConicConformal} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame} from '../../core/frames'
import {conicConformalFrame} from '../../core/framesConic'
import {RAD} from '../../core/angles'

/** The formula by which the view culling knows the map (`ProjectionFrame`, a frame that reads its own bounds); the definition carries it. */
export {conicConformalFrame}

// measureUnitBounds(create, latitudeRange) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-4.4036694751, -2.279507057], [4.4036694751, 2.1241624181]]
// The scale at the middle of the map for matchZoom (`centreScale`) at the camera's latitude, as d3 makes the cone of
// its default parallels (30°, 30°): n = sin 30°, f = cos 30° tan(45° + 15°)^n / n and ρ = f / tan(45° + φ/2)^n; the
// map is conformal and its scale is n ρ / cos φ.
const Y0 = 30 * RAD, N = Math.sin(Y0), tany = (y: number) => Math.tan((Math.PI / 2 + y) / 2), F = Math.cos(Y0) * tany(Y0) ** N / N
/** The definition `/projections` holds for 'conic-conformal' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'conic-conformal', name: {en: 'Lambert conformal conic', zh: '兰伯特等角圆锥'}, family: 'conic', properties: ['conformal'],
  create: geoConicConformal, camera: 'longitude', centreScale: latitude => N * F / tany(latitude * RAD) ** N / Math.cos(latitude * RAD), frame: conicConformalFrame, latitudeRange: [-60, 85], bounds: () => bounds,
}
/**
 * Makes 'conic-conformal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('conic-conformal')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection conic-conformal is already registered' : 'conic-conformal')
  registered.set('conic-conformal', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
