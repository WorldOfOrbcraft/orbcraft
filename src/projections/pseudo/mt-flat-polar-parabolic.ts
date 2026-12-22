// Adapted from d3-geo-projection 4.0.1 (ISC). See NOTICE.md.
import {geoProjection} from 'd3-geo'
import {asin, sqrt} from '../formulaMath'

const sqrt6 = sqrt(6),
    sqrt7 = sqrt(7);

export function mtFlatPolarParabolicRaw(lambda: number, phi: number): [number, number] {
  var theta = asin(7 * Math.sin(phi) / (3 * sqrt6));
  return [
    sqrt6 * lambda * (2 * Math.cos(2 * theta / 3) - 1) / sqrt7,
    9 * Math.sin(theta / 3) / sqrt7
  ];
}

mtFlatPolarParabolicRaw.invert = function(x: number, y: number): [number, number] {
  var theta = 3 * asin(y * sqrt7 / 9);
  return [
    x * sqrt7 / (sqrt6 * (2 * Math.cos(2 * theta / 3) - 1)),
    asin(Math.sin(theta) * 3 * sqrt6 / 7)
  ];
};

export function mtFlatPolarParabolic() {
  return geoProjection(mtFlatPolarParabolicRaw)
      .scale(164.859);
}
