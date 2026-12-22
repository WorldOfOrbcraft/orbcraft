// Adapted from d3-geo-projection 4.0.1 (ISC). See NOTICE.md.
import {geoProjection} from 'd3-geo'
import {asin, epsilon, halfPi, pi, sqrt} from '../formulaMath'

const A = sqrt(6 / (4 + pi))

export function mtFlatPolarSinusoidalRaw(lambda: number, phi: number): [number, number] {
  const k = (1 + pi / 4) * Math.sin(phi)
  let theta = phi / 2;
  for (var i = 0, delta; i < 25; i++) {
    theta -= delta = (theta / 2 + Math.sin(theta) - k) / (0.5 + Math.cos(theta));
    if (Math.abs(delta) < epsilon) break;
  }
  return [
    A * (0.5 + Math.cos(theta)) * lambda / 1.5,
    A * theta
  ];
}

mtFlatPolarSinusoidalRaw.invert = function(x: number, y: number): [number, number] {
  let theta = y / A;
  if (Math.abs(Math.abs(theta) - halfPi) < epsilon) theta = theta < 0 ? -halfPi : halfPi;
  return [
    1.5 * x / (A * (0.5 + Math.cos(theta))),
    asin((theta / 2 + Math.sin(theta)) / (1 + pi / 4))
  ];
};

export function mtFlatPolarSinusoidal() {
  return geoProjection(mtFlatPolarSinusoidalRaw)
      .scale(166.518);
}
