// Adapted from d3-geo-projection 4.0.1 (ISC). See NOTICE.md.
import {geoProjection} from 'd3-geo'
import {asin, epsilon, sqrt} from '../formulaMath'

export function mtFlatPolarQuarticRaw(lambda: number, phi: number): [number, number] {
  var k = (1 + Math.SQRT1_2) * Math.sin(phi),
      theta = phi;
  for (var i = 0, delta; i < 25; i++) {
    theta -= delta = (Math.sin(theta / 2) + Math.sin(theta) - k) / (0.5 * Math.cos(theta / 2) + Math.cos(theta));
    if (Math.abs(delta) < epsilon) break;
  }
  return [
    lambda * (1 + 2 * Math.cos(theta) / Math.cos(theta / 2)) / (3 * Math.SQRT2),
    2 * sqrt(3) * Math.sin(theta / 2) / sqrt(2 + Math.SQRT2)
  ];
}

mtFlatPolarQuarticRaw.invert = function(x: number, y: number): [number, number] {
  var sinTheta_2 = y * sqrt(2 + Math.SQRT2) / (2 * sqrt(3)),
      theta = 2 * asin(sinTheta_2);
  return [
    3 * Math.SQRT2 * x / (1 + 2 * Math.cos(theta) / Math.cos(theta / 2)),
    asin((sinTheta_2 + Math.sin(theta)) / (1 + Math.SQRT1_2))
  ];
};

export function mtFlatPolarQuartic() {
  return geoProjection(mtFlatPolarQuarticRaw)
      .scale(188.209);
}
