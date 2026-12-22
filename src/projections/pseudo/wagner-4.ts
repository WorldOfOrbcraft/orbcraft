// Adapted from d3-geo-projection 4.0.1 (ISC). See NOTICE.md.
import {geoProjection} from 'd3-geo'
import {mollweideBromleyRaw} from './bromleyRaw'
import {pi, sqrt} from '../formulaMath'

const A = 4 * pi + 3 * sqrt(3),
    B = 2 * sqrt(2 * pi * sqrt(3) / A);

export const wagner4Raw = mollweideBromleyRaw(B * sqrt(3) / pi, B, A / 6);

export function wagner4() {
  return geoProjection(wagner4Raw)
      .scale(176.84);
}
