import {expect, test} from 'bun:test'
import {geoPath} from 'd3-geo'
import {geoHyperelliptical as reference} from 'd3-geo-projection'
import {geoHyperelliptical} from '../../src/projections/adjustable/hyperelliptical'

type Projection = ReturnType<typeof geoHyperelliptical>
const line = {type: 'LineString' as const, coordinates: [[-140, -60], [-30, 15], [40, 55], [150, -20]]}
const points: [number, number][] = [[0, 0], [-150, -75], [90, 45], [179, 80], [-45, -30]]

function compare(actual: Projection, expected: Projection, actualPath: ReturnType<typeof geoPath>, expectedPath: ReturnType<typeof geoPath>) {
  expect([actual.alpha(), actual.k(), actual.gamma()]).toEqual([expected.alpha(), expected.k(), expected.gamma()])
  expect(actual.scale()).toBe(expected.scale())
  expect(actual.translate()).toEqual(expected.translate())
  expect(actual.rotate()).toEqual(expected.rotate())
  expect(actual.center()).toEqual(expected.center())
  expect(actual.angle()).toBe(expected.angle())
  expect(actual.precision()).toBe(expected.precision())
  expect(actual.clipAngle()).toBe(expected.clipAngle())
  for (const point of points) {
    const xy = expected(point)!
    expect(actual(point)).toEqual(xy)
    expect(actual.invert!(xy)).toEqual(expected.invert!(xy))
  }
  expect(actualPath(line)).toBe(expectedPath(line))
}

test('alternating instances and gamma changes preserve their own settings and camera', () => {
  const actual = [geoHyperelliptical(), geoHyperelliptical()]
  const expected = [reference() as Projection, reference() as Projection]
  for (const projections of [actual, expected]) {
    projections[0].scale(213).translate([83, 171]).rotate([37, -21, 13]).center([5, -7]).angle(12).precision(0.2).clipAngle(150)
    projections[1].scale(91).translate([15, 42]).rotate([-25, 12, -8]).center([-10, 8]).angle(-6).precision(0.4).clipAngle(130)
    projections[0].alpha(0.2).k(3).gamma(0.8)
    projections[1].alpha(0.2).k(3).gamma(1.7)
  }
  const actualPaths = actual.map(p => geoPath(p))
  const expectedPaths = expected.map(p => geoPath(p))
  for (const [index, gamma] of [[0, 1.4], [1, 0.6], [0, 1.183136], [1, 1.4], [0, 0.8]] as const) {
    actual[index].gamma(gamma)
    expected[index].gamma(gamma)
    for (const i of [0, 1]) compare(actual[i], expected[i], actualPaths[i], expectedPaths[i])
  }
})

test('revisiting more than eight alpha and k pairs matches the reference', () => {
  const actual = geoHyperelliptical()
  const expected = reference() as Projection
  const actualPath = geoPath(actual)
  const expectedPath = geoPath(expected)
  const pairs: [number, number][] = Array.from({length: 12}, (_, i) => [i / 20, 1.5 + i / 5])
  for (const [alpha, k] of [...pairs, pairs[0], pairs[4], pairs[11], [0, 2.5] as [number, number]]) {
    actual.alpha(alpha).k(k)
    expected.alpha(alpha).k(k)
    compare(actual, expected, actualPath, expectedPath)
  }
})
