// Gringorten quincuncial alone: the entry `@dajiaohuang/orbcraft/projections/gringorten-quincuncial`.
// A star map: d3-geo-projection's geoGringortenQuincuncial (Gringorten's square map folded about its corners), cut at its seams (`lobeClip`). Camera `longitude`: latitude 90 puts the north pole, the
// middle of the map, in the middle of the viewport. Since 0.18.0 (docs/proj-0180.md); since 0.25.0 the view
// culling knows it by a grid of cells (`gridReading`, docs/view-0250.md), before which it was drawn whole.
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {geoGringortenRaw} from 'd3-geo-projection'
import {quincuncialSeams, quincuncialStar} from '../star'
import {gridReading, interruptedFrame, lobeClip, lobedProjection} from '../lobes'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'

const clip = /* @__PURE__ */ lobeClip({north: [], south: quincuncialSeams()})
const raw = /* @__PURE__ */ quincuncialStar(geoGringortenRaw)
const create = () => lobedProjection(raw, clip)
// The outline d3 draws at scale 1 and every quarter degree, to 11 significant digits, outward (measureUnitBounds climbs
// along the straight edges of these maps for minutes): a unit test measures it again.
const bounds: UnitBounds = [[-2.1213210491, -2.1213210491], [0.70710746632, 0.7071074867]]
/** The definition `/projections` holds for 'gringorten-quincuncial' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'gringorten-quincuncial', name: {en: 'Gringorten quincuncial', zh: '格林戈滕五点形'}, family: 'miscellaneous', properties: ['equal-area'], create, camera: 'longitude',
  // Equal-area: √(2/π) everywhere (d3's raw maps area 4π of the sphere onto 8, its square of side 2√2).
  centreScale: () => 0.7978845608028654, bounds: () => bounds,
  frame: /* @__PURE__ */ interruptedFrame(clip, /* @__PURE__ */ gridReading(raw, clip.lobes)),
}
/**
 * Makes 'gringorten-quincuncial' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('gringorten-quincuncial')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection gringorten-quincuncial is already registered' : 'gringorten-quincuncial')
  registered.set('gringorten-quincuncial', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
/** The frame by which the view culling knows the map (`gridReading`, 0.25.0); the definition carries it. */
export const gringortenQuincuncialFrame: ProjectionFrame = definition.frame!
