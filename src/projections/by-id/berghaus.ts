// Berghaus star alone: the entry `@dajiaohuang/orbcraft/projections/berghaus`.
// A star map: the five points of d3-geo-projection's geoBerghaus (azimuthal equidistant within the northern hemisphere), cut at its seams (`lobeClip`). Camera `longitude`: latitude 90 puts the north pole, the
// middle of the map, in the middle of the viewport. No frame: the view culling leaves it to d3 whole (`cullingState`
// reports it unjudged), which cuts it at the seams. Since 0.18.0 (docs/proj-0180.md).
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {geoAzimuthalEquidistantRaw} from 'd3-geo'
import {geoBerghausRaw} from 'd3-geo-projection'
import {berghausSeams, berghausStar} from '../star'
import {lobeClip, lobedProjection} from '../lobes'
import {measureCentreScale} from '../centreScale'

const clip = /* @__PURE__ */ lobeClip({north: [], south: berghausSeams()})
const create = () => lobedProjection(berghausStar(geoAzimuthalEquidistantRaw, geoBerghausRaw(5)), clip)
// The outline d3 draws at scale 1 and every quarter degree, to 11 significant digits, outward (measureUnitBounds climbs
// along the straight edges of these maps for minutes): a unit test measures it again.
const bounds: UnitBounds = [[-3.91112308, -4.4123935767], [2.0645412495, 1.2708009231]]
/** The definition `/projections` holds for 'berghaus' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'berghaus', name: {en: 'Berghaus star', zh: '贝格豪斯星形'}, family: 'azimuthal', properties: [], create, camera: 'longitude',
  // Measured at the camera's latitude on each call (`measureCentreScale`): the scale changes over the map, and the
  // camera's meridian is no seam.
  centreScale: /* @__PURE__ */ measureCentreScale(create, 'longitude') as (latitude: number) => number, bounds: () => bounds,
}
/**
 * Makes 'berghaus' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('berghaus')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection berghaus is already registered' : 'berghaus')
  registered.set('berghaus', definition)
  forgetRange()
}
