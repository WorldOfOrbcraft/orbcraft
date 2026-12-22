// Adapted from d3-geo-projection 4.0.1 (ISC). See NOTICE.md.
import {geoProjection} from 'd3-geo'
import {epsilon2, halfPi, quarterPi} from '../formulaMath'

export function bakerRaw(lambda: number, phi: number): [number, number] {
  const phi0 = Math.abs(phi);
  return phi0 < quarterPi
      ? [lambda, Math.log(Math.tan(quarterPi + phi / 2))]
      : [lambda * Math.cos(phi0) * (2 * Math.SQRT2 - 1 / Math.sin(phi0)), Math.sign(phi) * (2 * Math.SQRT2 * (phi0 - quarterPi) - Math.log(Math.tan(phi0 / 2)))];
}

bakerRaw.invert = function(x: number, y: number): [number, number] {
  var y0 = Math.abs(y);
  if (y0 < Math.log(1 + Math.SQRT2)) return [x, 2 * Math.atan(Math.exp(y)) - halfPi];
  var phi = quarterPi, i = 25, delta;
  do {
    var cosPhi_2 = Math.cos(phi / 2), tanPhi_2 = Math.tan(phi / 2);
    phi -= delta = (Math.sqrt(8) * (phi - quarterPi) - Math.log(tanPhi_2) - y0) / (Math.sqrt(8) - cosPhi_2 * cosPhi_2 / (2 * tanPhi_2));
  } while (Math.abs(delta) > epsilon2 && --i > 0);
  return [x / (Math.cos(phi) * (Math.sqrt(8) - 1 / Math.sin(phi))), Math.sign(y) * phi];
};

export function baker() {
  return geoProjection(bakerRaw)
      .scale(112.314);
}
