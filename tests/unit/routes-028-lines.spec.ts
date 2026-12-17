import {expect, test} from 'bun:test'
import {RAD} from '../../src/core/angles'
import {centralAngle} from '../../src/core/sphereMath'
import type {LonLat} from '../../src/core/types'
import {greatCircleLatitudeAt} from '../../src/geodesy/sphere'
import {greatCircleLine, greatCircleRoute, isAntipodalRoute} from '../../src/guides'

function parts(line: ReturnType<typeof greatCircleLine>) {
  return line.type === 'LineString' ? [line.coordinates] : line.coordinates
}

function checkShortArcs(route: ReturnType<typeof greatCircleLine>, source: LonLat[], precision = 1) {
  let expected = 0, actual = 0
  for (let i = 1; i < source.length; i++) expected += centralAngle(source[i - 1], source[i])
  for (const part of parts(route)) {
    expect(part.length).toBeGreaterThanOrEqual(2)
    for (let i = 1; i < part.length; i++) {
      const p = part[i - 1], q = part[i], angle = centralAngle(p, q)
      expect(Math.abs(p[0] - q[0])).toBeLessThanOrEqual(180)
      expect(angle / RAD).toBeLessThanOrEqual(precision + 1e-9)
      actual += angle
    }
  }
  expect(actual).toBeCloseTo(expected, 12)
}

test('copies original waypoints without dropping joins or stretching the short arcs', () => {
  const source: LonLat[] = [[-32.25, 10.1], [-20.123456789, -12.567890123], [12.75, 14.125]]
  const copy = source.map(point => [...point] as LonLat)
  const route = greatCircleLine(source, {precision: 4})
  expect(route.type).toBe('LineString')
  const line = parts(route)[0]
  expect(line[0]).toEqual(source[0])
  expect(line.at(-1)).toEqual(source.at(-1))
  expect(line.filter(point => point[0] === source[1][0] && point[1] === source[1][1])).toEqual([source[1]])
  expect(line[0]).not.toBe(source[0])
  checkShortArcs(route, source, 4)
  line[0][0] = 50
  expect(source).toEqual(copy)
})

test('repeated antimeridian crossings are cut exactly in each direction', () => {
  const source: LonLat[] = [[168, 18], [-174, 40], [-165, 52], [167, -18], [-169, -30]]
  const route = greatCircleLine(source)
  expect(route.type).toBe('MultiLineString')
  const cuts = parts(route)
  expect(cuts).toHaveLength(4)
  for (const [index, edge] of [[0, 180], [2, -180], [3, 180]]) {
    const cut = index === 0 ? 0 : index - 1
    const latitude = greatCircleLatitudeAt(source[index], source[index + 1], edge)
    if (latitude === null) throw Error('Expected the seam crossing to have a latitude')
    expect(cuts[cut].at(-1)).toEqual([edge, latitude])
    expect(cuts[cut + 1][0]).toEqual([-edge, latitude])
  }
  checkShortArcs(route, source)
  checkShortArcs(greatCircleLine([...source].reverse()), [...source].reverse())
})

test('seam source points touch, travel along, and leave either sign of ±180', () => {
  for (const path of [
    [[170, 10], [-180, 20], [165, 30]],
    [[-170, 10], [180, 20], [-165, 30]],
    [[170, 10], [-180, 20], [180, 23], [-165, 30]],
    [[-180, 15], [180, 15], [175, 23]],
  ] as LonLat[][]) {
    const route = greatCircleLine(path)
    checkShortArcs(route, path)
    for (const part of parts(route)) for (let i = 1; i < part.length; i++) expect(part[i]).not.toEqual(part[i - 1])
  }
  expect(greatCircleLine([[170, 10], [-180, 20], [165, 30]]).type).toBe('LineString')
})

test('crosses either pole on two meridians and handles a pole supplied as a waypoint', () => {
  for (const latitude of [90, -90]) {
    const start: LonLat = [10, latitude / 2], end: LonLat = [-170, latitude / 3]
    for (const source of [[start, end], [start, [180, latitude] as LonLat, end]]) {
      const result = greatCircleLine(source)
      expect(result.type).toBe('MultiLineString')
      const [first, second] = parts(result)
      expect(first.at(-1)).toEqual([10, latitude])
      expect(second[0]).toEqual([-170, latitude])
      checkShortArcs(result, source)
    }
  }
  const startsAtPole = greatCircleLine([[41, 90], [-178, 80]])
  expect(parts(startsAtPole)[0][0]).toEqual([-178, 90])
})

test('stationary routes keep two positions and duplicate intermediate waypoints are harmless', () => {
  expect(greatCircleLine([[2, 3], [2, 3], [2, 3]])).toEqual({type: 'LineString', coordinates: [[2, 3], [2, 3]]})
  expect(greatCircleLine([[180, 50], [-180, 50]])).toEqual({type: 'LineString', coordinates: [[180, 50], [180, 50]]})
  expect(greatCircleLine([[100, 90], [-5, 90]])).toEqual({type: 'LineString', coordinates: [[100, 90], [100, 90]]})
  expect(greatCircleLine([[1, 1], [1, 1], [3, 3], [3, 3]])).toEqual(greatCircleLine([[1, 1], [3, 3]]))
})

test('ambiguous, malformed or excessively dense routes fail before sampling', () => {
  const a: LonLat = [0, 0], b: LonLat = [179.9999999995, 0]
  expect(isAntipodalRoute(a, b)).toBe(true)
  expect(isAntipodalRoute(a, [179.999999995, 0])).toBe(false)
  expect(greatCircleRoute(a, b).coordinates).toEqual([])
  expect(() => greatCircleLine([a, b])).toThrow(/antipodal.*intermediate point/i)
  expect(() => greatCircleLine([[0, 90], [80, -90]])).toThrow(RangeError)
  expect(() => greatCircleLine([a])).toThrow(RangeError)
  expect(() => greatCircleLine([a, [0, 95]])).toThrow(RangeError)
  for (const precision of [0, -1, NaN, Infinity, Number.MIN_VALUE, 1e-8, null as never]) {
    expect(() => greatCircleLine([a, [1, 0]], {precision})).toThrow(RangeError)
  }
})
