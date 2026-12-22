// Adapted from d3-geo-projection 4.0.1 (ISC). See NOTICE.md.
import {geoProjection} from 'd3-geo'
import {mollweideBromleyRaw} from './bromleyRaw'
import {pi} from '../formulaMath'

export const bromleyRaw = mollweideBromleyRaw(1, 4 / pi, pi);

export function bromley() {
  return geoProjection(bromleyRaw)
      .scale(152.63);
}
