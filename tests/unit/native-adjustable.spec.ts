import {expect, test} from 'bun:test'
import {geoAzimuthalEquidistantRaw, geoPath, type GeoProjection} from 'd3-geo'
import * as d3 from 'd3-geo-projection'
import {geoAiry} from '../../src/projections/adjustable/airy'
import {geoBerghausRaw} from '../../src/projections/adjustable/berghaus'
import {geoBottomley} from '../../src/projections/adjustable/bottomley'
import {geoFoucautSinusoidal} from '../../src/projections/adjustable/foucaut-sinusoidal'
import {geoHill} from '../../src/projections/adjustable/hill'
import {geoHufnagel} from '../../src/projections/adjustable/hufnagel'
import {geoHyperelliptical} from '../../src/projections/adjustable/hyperelliptical'
import {geoSatellite} from '../../src/projections/adjustable/satellite'
import {definition as airy} from '../../src/projections/by-id/airy'
import {definition as berghaus} from '../../src/projections/by-id/berghaus'
import {definition as bottomley} from '../../src/projections/by-id/bottomley'
import {definition as foucaut} from '../../src/projections/by-id/foucaut-sinusoidal'
import {definition as hill} from '../../src/projections/by-id/hill'
import {definition as hufnagel} from '../../src/projections/by-id/hufnagel'
import {definition as hyperelliptical} from '../../src/projections/by-id/hyperelliptical'
import {definition as satellite} from '../../src/projections/by-id/satellite'
import {lobeClip, lobedProjection} from '../../src/projections/lobes'
import {berghausSeams, berghausStar} from '../../src/projections/star'

function referenceBerghaus(): GeoProjection {
  const raw = berghausStar(geoAzimuthalEquidistantRaw, d3.geoBerghausRaw(5))
  return lobedProjection(raw, lobeClip({north: [], south: berghausSeams()}))
}

const sphere = {type: 'Sphere'} as const
const line = {
  type: 'LineString' as const,
  coordinates: [[-150, -80], [-137, 5], [-20, -10], [25, 40], [148, -75]],
}
const longitudes = [-180, -179.999, -108, -90, -36, 0, 36, 90, 108, 179.999, 180]
const latitudes = [-90, -89.999, -60, -1, 0, 1, 60, 89.999, 90]

function compareCoordinates(actual: GeoProjection, expected: GeoProjection) {
  for (const lon of longitudes) for (const lat of latitudes) {
    const point: [number, number] = [lon, lat]
    const xy = expected(point)!
    expect(actual(point)).toEqual(xy)
    expect(actual.invert!(xy)).toEqual(expected.invert!(xy))
  }
}

const defaults: [string, () => GeoProjection, () => GeoProjection][] = [
  ['Airy', airy.create, d3.geoAiry],
  ['Satellite', satellite.create, d3.geoSatellite],
  ['Berghaus', berghaus.create, referenceBerghaus],
  ['Bottomley', bottomley.create, d3.geoBottomley],
  ['Hill', hill.create, d3.geoHill],
  ['Hufnagel', hufnagel.create, d3.geoHufnagel],
  ['Hyperelliptical', hyperelliptical.create, d3.geoHyperelliptical],
  ['Foucaut sinusoidal', foucaut.create, d3.geoFoucautSinusoidal],
]

for (const [name, create, reference] of defaults) test(`${name} defaults and spherical streaming match the reference`, () => {
  const actual = create()
  const expected = reference()
  expect(actual.scale()).toBe(expected.scale())
  expect(actual.center()).toEqual(expected.center())
  expect(actual.rotate()).toEqual(expected.rotate())
  expect(actual.clipAngle()).toBe(expected.clipAngle())
  expect(actual.precision()).toBe(expected.precision())
  expect(actual.translate()).toEqual(expected.translate())
  compareCoordinates(actual, expected)
  expect(geoPath(actual)(sphere)).toBe(geoPath(expected)(sphere))
  expect(geoPath(actual)(line)).toBe(geoPath(expected)(line))
})

function configure(projection: GeoProjection) {
  return projection.scale(213).translate([83, 171]).rotate([37, -21, 13])
    .center([5, -7]).angle(12).precision(0.2).clipAngle(150)
}

type NumericSetting<P extends GeoProjection> = {
  (): number
  (value: number): P
}

function compareSettings<P extends GeoProjection>(
  create: () => P,
  reference: () => GeoProjection,
  edits: [keyof P, number][],
) {
  const actual = create()
  const expected = reference() as P
  configure(actual)
  configure(expected)

  // Reuse each path across mutations to exercise stream cache invalidation.
  const actualPath = geoPath(actual)
  const expectedPath = geoPath(expected)
  expect(actualPath(line)).toBe(expectedPath(line))
  for (const [name, value] of edits) {
    const getActual = actual[name] as NumericSetting<P>
    const getExpected = expected[name] as NumericSetting<P>
    expect(Reflect.apply(getActual, actual, [])).toBe(Reflect.apply(getExpected, expected, []))
    expect(getActual.call(actual, value)).toBe(actual)
    getExpected.call(expected, value)
    expect(Reflect.apply(getActual, actual, [])).toBe(Reflect.apply(getExpected, expected, []))
    expect(actual.scale()).toBe(expected.scale())
    expect(actual.translate()).toEqual(expected.translate())
    expect(actual.rotate()).toEqual(expected.rotate())
    expect(actual.center()).toEqual(expected.center())
    expect(actual.angle()).toBe(expected.angle())
    expect(actual.precision()).toBe(expected.precision())
    expect(actual.clipAngle()).toBe(expected.clipAngle())
    compareCoordinates(actual, expected)
    expect(actualPath(line)).toBe(expectedPath(line))
  }
}

test('Airy radius', () => compareSettings(geoAiry, d3.geoAiry, [['radius', 45], ['radius', 115], ['radius', 90]]))
test('Satellite distance and tilt', () => compareSettings(geoSatellite, d3.geoSatellite, [
  ['distance', 3.5], ['tilt', 23], ['distance', 1.5], ['tilt', 0],
]))
test('Bottomley fraction', () => compareSettings(geoBottomley, d3.geoBottomley, [['fraction', 0.8], ['fraction', 0.15]]))
test('Hill ratio', () => compareSettings(geoHill, d3.geoHill, [['ratio', 0.2], ['ratio', 2]]))
test('Hufnagel settings and the cylindrical limit', () => compareSettings(geoHufnagel, d3.geoHufnagel, [
  ['a', 0.6], ['b', 0.15], ['psiMax', 30], ['ratio', 1.5], ['psiMax', 0], ['psiMax', 45],
]))
test('Hyperelliptical settings and restoring defaults', () => compareSettings(geoHyperelliptical, d3.geoHyperelliptical, [
  ['alpha', 0.15], ['k', 3], ['gamma', 1], ['alpha', 0], ['k', 2.5], ['gamma', 1.183136],
]))
test('Foucaut sinusoidal alpha and endpoints', () => compareSettings(geoFoucautSinusoidal, d3.geoFoucautSinusoidal, [
  ['alpha', 0], ['alpha', 1], ['alpha', 0.25],
]))

test('Berghaus raw lobes match the reference forward and inverse', () => {
  for (const lobes of [3, 5, 8]) {
    const actual = geoBerghausRaw(lobes)
    const expected = d3.geoBerghausRaw(lobes)
    for (const lon of longitudes) for (const lat of latitudes) {
      const lambda = lon * Math.PI / 180
      const phi = lat * Math.PI / 180
      const xy = expected(lambda, phi)
      expect(actual(lambda, phi)).toEqual(xy)
      expect(actual.invert!(...xy)).toEqual(expected.invert!(...xy))
    }
  }
})
