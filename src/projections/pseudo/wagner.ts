// Adapted from d3-geo-projection 4.0.1 (ISC). See NOTICE.md.
import {geoProjection, geoProjectionMutator, type GeoProjection} from 'd3-geo'
type WagnerSetting = {(): number; (value: number): WagnerProjection}
type WagnerProjection = GeoProjection & {poleline: WagnerSetting; parallels: WagnerSetting; inflation: WagnerSetting; ratio: WagnerSetting}
import {acos, asin, epsilon, halfPi, pi, sqrt} from '../formulaMath'

function wagnerFormula(cx: number, cy: number, m1: number, m2: number, n: number) {
  function forward(lambda: number, phi: number): [number, number] {
    var s = m1 * Math.sin(m2 * phi),
        c0 = sqrt(1 - s * s),
        c1 = sqrt(2 / (1 + c0 * Math.cos(lambda *= n)));
    return [
      cx * c0 * c1 * Math.sin(lambda),
      cy * s * c1
    ];
  }

  forward.invert = function(x: number, y: number): [number, number] {
    var t1 = x / cx,
        t2 = y / cy,
        p = sqrt(t1 * t1 + t2 * t2),
        c = 2 * asin(p / 2);
    return [
      Math.atan2(x * Math.tan(c), cx * p) / n,
      p && asin(y * Math.sin(c) / (cy * m1 * p)) / m2
    ];
  };

  return forward;
}

function wagnerRaw(poleline: number, parallels: number, inflation: number, ratio: number) {
  // 60 is always used as reference parallel
  var phi1 = pi / 3;

  // sanitizing the input values
  // poleline and parallels may approximate but never equal 0
  poleline = Math.max(poleline, epsilon);
  parallels = Math.max(parallels, epsilon);
  // poleline must be <= 90; parallels may approximate but never equal 180
  poleline = Math.min(poleline, halfPi);
  parallels = Math.min(parallels, pi - epsilon);
  // 0 <= inflation <= 99.999
  inflation = Math.max(inflation, 0);
  inflation = Math.min(inflation, 100 - epsilon);
  // ratio > 0.
  // sensible values, i.e. something that renders a map which still can be
  // recognized as world map, are e.g. 20 <= ratio <= 1000.
  ratio = Math.max(ratio, epsilon);

  // convert values from boehm notation
  // areal inflation e.g. from 0 to 1 or 20 to 1.2:
  var vinflation = inflation/100 + 1;
  // axial ratio e.g. from 200 to 2:
  var vratio  = ratio / 100;
  // the other ones are a bit more complicated...
  var m2 = acos(vinflation * Math.cos(phi1)) / phi1,
      m1 = Math.sin(poleline) / Math.sin(m2 * halfPi),
      n = parallels / pi,
      k = sqrt(vratio * Math.sin(poleline / 2) / Math.sin(parallels / 2)),
      cx = k / sqrt(n * m1 * m2),
      cy = 1 / (k * sqrt(n * m1 * m2));

  return wagnerFormula(cx, cy, m1, m2, n);
}

export function wagner() {
  // default values generate wagner8
  var poleline = 65 * (Math.PI / 180),
      parallels = 60 * (Math.PI / 180),
      inflation = 20,
      ratio = 200,
      mutate = geoProjectionMutator(wagnerRaw) as unknown as (poleline: number, parallels: number, inflation: number, ratio: number) => GeoProjection,
      projection = mutate(poleline, parallels, inflation, ratio) as WagnerProjection;

  projection.poleline = function(_?: number) {
    return arguments.length ? mutate(poleline = +_! * (Math.PI / 180), parallels, inflation, ratio) : poleline * (180 / Math.PI);
  } as WagnerSetting;

  projection.parallels = function(_?: number) {
    return arguments.length ? mutate(poleline, parallels = +_! * (Math.PI / 180), inflation, ratio) : parallels * (180 / Math.PI);
  } as WagnerSetting;
  projection.inflation = function(_?: number) {
    return arguments.length ? mutate(poleline, parallels, inflation = +_!, ratio) : inflation;
  } as WagnerSetting;
  projection.ratio = function(_?: number) {
    return arguments.length ? mutate(poleline, parallels, inflation, ratio = +_!) : ratio;
  } as WagnerSetting;

  return projection
    .scale(163.775);
}

export function wagner7() {
  return wagner()
      .poleline(65)
      .parallels(60)
      .inflation(0)
      .ratio(200)
      .scale(172.633);
}
