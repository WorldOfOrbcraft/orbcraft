import {describe, expect, test} from 'bun:test'
import {geoPath, type GeoProjection} from 'd3-geo'
import {geoAugust, geoEisenlohr, geoGringortenRaw, geoGuyou, geoGuyouRaw, geoLagrange} from 'd3-geo-projection'
import {definition as august} from '../../src/projections/by-id/august'
import {definition as eisenlohr} from '../../src/projections/by-id/eisenlohr'
import {definition as gringorten} from '../../src/projections/by-id/gringorten-quincuncial'
import {definition as guyou} from '../../src/projections/by-id/guyou'
import {definition as lagrange} from '../../src/projections/by-id/lagrange'
import {definition as peirce} from '../../src/projections/by-id/peirce-quincuncial'
import {gringortenRaw} from '../../src/projections/conformal/gringorten'
import {guyouRaw} from '../../src/projections/conformal/guyou'
import {geoLagrange as nativeLagrange} from '../../src/projections/conformal/lagrange'
import {lobeClip, lobedProjection} from '../../src/projections/lobes'
import {quincuncialSeams, quincuncialStar} from '../../src/projections/star'

const longitudes = [-180, -179.999, -135, -90, -45, -0, 0, 45, 90, 135, 179.999, 180]
const latitudes = [-90, -89.999, -67, -23, -0, 0, 21, 68, 89.999, 90]
const seamLine = {type: 'LineString', coordinates: [[-170, -50], [0, -40], [170, -50]]} as const

// Keep Orbcraft's seam clipping and rotation in both projections so only the raw kernel differs.
function quincuncialReference(raw: typeof geoGuyouRaw): GeoProjection {
  return lobedProjection(quincuncialStar(raw), lobeClip({north: [], south: quincuncialSeams()}))
}

function compareGrid(actual: GeoProjection, expected: GeoProjection) {
  for (const longitude of longitudes) for (const latitude of latitudes) {
    const xy = expected([longitude, latitude])!
    expect(actual([longitude, latitude])).toEqual(xy)
    expect(actual.invert!(xy)).toEqual(expected.invert!(xy))
  }
}

describe('native projection parity with d3-geo-projection', () => {
  const cases = [
    [august, geoAugust],
    [eisenlohr, geoEisenlohr],
    [gringorten, () => quincuncialReference(geoGringortenRaw)],
    [guyou, geoGuyou],
    [lagrange, geoLagrange],
    [peirce, () => quincuncialReference(geoGuyouRaw)],
  ] as const
  for (const [definition, reference] of cases) test(definition.id, () => {
    const actual = definition.create(), expected = reference()
    expect(actual.scale()).toBe(expected.scale())
    expect(actual.translate()).toEqual(expected.translate())
    expect(actual.center()).toEqual(expected.center())
    expect(actual.rotate()).toEqual(expected.rotate())
    expect(actual.clipAngle()).toBe(expected.clipAngle())
    expect(actual.precision()).toBe(expected.precision())
    compareGrid(actual, expected)
    for (const projection of [actual, expected]) {
      projection.rotate([37, -21, 13]).center([5, -7]).scale(213).translate([83, 171])
    }
    compareGrid(actual, expected)
    const line = {type: seamLine.type, coordinates: seamLine.coordinates.map(point => [...point])}
    expect(geoPath(actual)(line)).toEqual(geoPath(expected)(line))
  })

  for (const [name, raw, reference] of [
    ['Guyou', guyouRaw, geoGuyouRaw],
    ['Gringorten', gringortenRaw, geoGringortenRaw],
  ] as const) test(`${name} raw kernel`, () => {
    for (const longitude of longitudes) for (const latitude of latitudes) {
      const lambda = longitude * Math.PI / 180, phi = latitude * Math.PI / 180
      const xy = reference(lambda, phi)
      expect(raw(lambda, phi)).toEqual(xy)
      expect(raw.invert(...xy)).toEqual(reference.invert!(...xy))
    }
  })

  test('Lagrange spacing updates the same configured projection', () => {
    const actual = nativeLagrange()
    const expected = geoLagrange() as ReturnType<typeof nativeLagrange>
    const other = nativeLagrange()
    for (const projection of [actual, expected]) projection.scale(215).translate([2, 3]).rotate([30, -15])
    for (const value of [0.25, 1, 0.7, 0.5]) {
      expect(actual.spacing(value)).toBe(actual)
      expect(expected.spacing(value)).toBe(expected)
      expect(actual.spacing()).toBe(expected.spacing())
      compareGrid(actual, expected)
      expect(actual.invert!([2, 2000])).toEqual(expected.invert!([2, 2000]))
    }
    actual.spacing(0.8)
    expect(other.spacing()).toBe(0.5)
  })
})
