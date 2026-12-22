// Adapted from d3-geo-projection 4.0.1 (ISC). See NOTICE.md.
import {bromleyTheta} from '../raws'
import {asin} from '../formulaMath'

export function mollweideBromleyRaw(cx: number, cy: number, cp: number) {

  function forward(lambda: number, phi: number): [number, number] {
    return [cx * lambda * Math.cos(phi = bromleyTheta(cp, phi)), cy * Math.sin(phi)];
  }

  forward.invert = function(x: number, y: number): [number, number] {
    return y = asin(y / cy), [x / (cx * Math.cos(y)), asin((2 * y + Math.sin(2 * y)) / cp)];
  };

  return forward;
}
