// Adapted from d3-geo-projection 4.0.1 (ISC). See NOTICE.md.
import {geoProjection} from 'd3-geo'
import {epsilon} from '../formulaMath'

export function nellHammerRaw(lambda: number, phi: number): [number, number] {
  return [
    lambda * (1 + Math.cos(phi)) / 2,
    2 * (phi - Math.tan(phi / 2))
  ];
}

nellHammerRaw.invert = function(x: number, y: number): [number, number] {
  var p = y / 2;
  for (var i = 0, delta = Infinity; i < 10 && Math.abs(delta) > epsilon; ++i) {
    var c = Math.cos(y / 2);
    y -= delta = (y - Math.tan(y / 2) - p) / (1 - 0.5 / (c * c));
  }
  return [
    2 * x / (1 + Math.cos(y)),
    y
  ];
};

export function nellHammer() {
  return geoProjection(nellHammerRaw)
      .scale(152.63);
}
