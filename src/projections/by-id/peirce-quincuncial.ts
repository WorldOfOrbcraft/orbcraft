// Peirce quincuncial alone: the entry `@dajiaohuang/orbcraft/projections/peirce-quincuncial`.
// A star map: d3-geo-projection's geoPeirceQuincuncial (Guyou's map folded into a square), cut at its seams (`lobeClip`). Camera `longitude`: latitude 90 puts the north pole, the
// middle of the map, in the middle of the viewport. Since 0.18.0 (docs/proj-0180.md); since 0.25.0 the view
// culling knows it by a grid of cells (`gridReading`, docs/view-0250.md), before which it was drawn whole.
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {geoGuyouRaw} from 'd3-geo-projection'
import {quincuncialSeams, quincuncialStar} from '../star'
import {gridReading, interruptedFrame, lobeClip, lobedProjection} from '../lobes'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'
import {measureCentreScale} from '../centreScale'

const clip = /* @__PURE__ */ lobeClip({north: [], south: quincuncialSeams()})
const raw = /* @__PURE__ */ quincuncialStar(geoGuyouRaw)
const create = () => lobedProjection(raw, clip)
// The outline d3 draws at scale 1 and every quarter degree, to 11 significant digits, outward (measureUnitBounds climbs
// along the straight edges of these maps for minutes): a unit test measures it again.
const bounds: UnitBounds = [[-3.3570991736, -3.3570991736], [1.1190330579, 1.1190330579]]
/** The definition `/projections` holds for 'peirce-quincuncial' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'peirce-quincuncial', name: {en: 'Peirce quincuncial', zh: '皮尔斯五点形'}, family: 'miscellaneous', properties: ['conformal'], create, camera: 'longitude',
  // Measured at the camera's latitude on each call (`measureCentreScale`): the scale changes over the map, and the
  // camera's meridian is no seam.
  centreScale: /* @__PURE__ */ measureCentreScale(create, 'longitude') as (latitude: number) => number, bounds: () => bounds,
  frame: /* @__PURE__ */ interruptedFrame(clip, /* @__PURE__ */ gridReading(raw, clip.lobes)),
}
/**
 * Makes 'peirce-quincuncial' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('peirce-quincuncial')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection peirce-quincuncial is already registered' : 'peirce-quincuncial')
  registered.set('peirce-quincuncial', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
/** The frame by which the view culling knows the map (`gridReading`, 0.25.0); the definition carries it. */
export const peirceQuincuncialFrame: ProjectionFrame = definition.frame!
