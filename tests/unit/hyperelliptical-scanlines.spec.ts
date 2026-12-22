import {expect, test} from 'bun:test'
import {geoHyperelliptical as reference} from 'd3-geo-projection'
import {geoHyperelliptical} from '../../src/projections/adjustable/hyperelliptical'

type Projection = ReturnType<typeof geoHyperelliptical>
type Point = [number, number]

function forward(actual: Projection, expected: Projection, point: Point) {
  expect(actual(point)).toEqual(expected(point))
}

function inverse(actual: Projection, expected: Projection, point: Point) {
  expect(actual.invert!(point)).toEqual(expected.invert!(point))
}

test('repeated longitude and pixel scanlines match D3 at the equator and near poles', () => {
  for (const [alpha, k, gamma] of [[0, 2.5, 1.183136], [0.3, 3.2, 0.8]]) {
    const actual = geoHyperelliptical().alpha(alpha).k(k).gamma(gamma)
    const expected = (reference() as Projection).alpha(alpha).k(k).gamma(gamma)
    for (const lat of [-89.999, -70, -0, 0, 35, 89.999]) {
      for (const lon of [-179, -90, -0, 0, 40, 179]) forward(actual, expected, [lon, lat])
      const y = expected([0, lat])![1]
      for (const dx of [-120, -10, -0, 0, 10, 120]) inverse(actual, expected, [expected.translate()[0] + dx, y])
    }
  }
})

test('nearby rows sharing a cache slot retain exact coordinates after warmup', () => {
  const actual = geoHyperelliptical()
  const expected = reference() as Projection
  // Exercise the unique-point bypass, then switch back to repeated rows.
  for (let i = 0; i < 1160; i++) {
    forward(actual, expected, [22, i / 20])
    inverse(actual, expected, [500, 180 + i / 20])
  }
  for (let i = 0; i < 100; i++) {
    const offset = [0, 0, 1e-7, -1e-7, 0, NaN][i % 6]
    forward(actual, expected, [i, 25 + offset])
    inverse(actual, expected, [480 + i, 210 + offset])
    inverse(actual, expected, [480 - i, 290 - offset])
  }
})

test('invalid inputs do not contaminate following valid scanlines', () => {
  const actual = geoHyperelliptical()
  const expected = reference() as Projection
  for (const point of [[NaN, 30], [20, NaN], [Infinity, 10]] as Point[]) {
    forward(actual, expected, point)
    for (const lon of [-120, 0, 120]) forward(actual, expected, [lon, 30])
  }
  for (const point of [[NaN, 250], [480, NaN], [480, Infinity], [480, 1e9]] as Point[]) {
    inverse(actual, expected, point)
    for (const x of [400, 480, 560]) inverse(actual, expected, [x, 250])
  }
})

test('interleaved cameras and changed parameters retain independent scanlines', () => {
  const actual = [geoHyperelliptical(), geoHyperelliptical()]
  const expected = [reference() as Projection, reference() as Projection]
  for (const pair of [actual, expected]) {
    pair[0].alpha(0.2).k(3).gamma(0.9).scale(200).translate([80, 140]).rotate([25, -10, 5])
    pair[1].alpha(0.4).k(1.8).gamma(1.5).scale(90).translate([300, 200]).rotate([-40, 15, -8])
  }
  for (const lat of [20, 20, -45, 89.999, 20]) {
    for (const lon of [-100, -20, 0, 70, 150]) {
      for (const i of [0, 1]) {
        forward(actual[i], expected[i], [lon, lat])
        inverse(actual[i], expected[i], [expected[i].translate()[0] + lon / 2, 180])
      }
    }
  }
  actual[0].gamma(1.4).alpha(0.1)
  expected[0].gamma(1.4).alpha(0.1)
  for (const i of [1, 0, 1]) {
    for (const x of [220, 250, 280]) inverse(actual[i], expected[i], [x, 180])
    for (const lon of [-90, 0, 90]) forward(actual[i], expected[i], [lon, 20])
  }
})
