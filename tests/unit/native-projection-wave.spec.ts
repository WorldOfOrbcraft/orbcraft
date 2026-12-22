import {describe, expect, test} from 'bun:test'
import {geoStream, type GeoProjection} from 'd3-geo'
import * as d3 from 'd3-geo-projection'
import {extendedProjections} from '../../src/projections/index'
import {extendedProjectionIds} from '../../src/core/projectionIds'

type ParallelProjection = GeoProjection & {
  parallel(): number
  parallel(parallel: number): ParallelProjection
}
type Coordinate = [number, number]

const fixed = [
  ['miller', d3.geoMiller, d3.geoMillerRaw],
  ['fahey', d3.geoFahey, d3.geoFaheyRaw],
  ['eckert-1', d3.geoEckert1, d3.geoEckert1Raw],
  ['eckert-2', d3.geoEckert2, d3.geoEckert2Raw],
  ['eckert-3', d3.geoEckert3, d3.geoEckert3Raw],
  ['eckert-4', d3.geoEckert4, d3.geoEckert4Raw],
  ['eckert-5', d3.geoEckert5, d3.geoEckert5Raw],
  ['eckert-6', d3.geoEckert6, d3.geoEckert6Raw],
  ['craster-parabolic', d3.geoCraster, d3.geoCrasterRaw],
  ['foucaut', d3.geoFoucaut, d3.geoFoucautRaw],
  ['kavrayskiy-7', d3.geoKavrayskiy7, d3.geoKavrayskiy7Raw],
  ['wagner-6', d3.geoWagner6, d3.geoWagner6Raw],
  ['times', d3.geoTimes, d3.geoTimesRaw],
  ['patterson', d3.geoPatterson, d3.geoPattersonRaw],
  ['collignon', d3.geoCollignon, undefined],
] as const

const cylindrical = [
  ['balthasart', d3.geoCylindricalEqualArea, 50],
  ['behrmann', d3.geoCylindricalEqualArea, 30],
  ['gall-peters', d3.geoCylindricalEqualArea, 45],
  ['hobo-dyer', d3.geoCylindricalEqualArea, 37.5],
  ['lambert-cylindrical-equal-area', d3.geoCylindricalEqualArea, 0],
  ['smyth-equal-surface', d3.geoCylindricalEqualArea, 37.071435021042824],
  ['tobler-world-in-a-square', d3.geoCylindricalEqualArea, 55.65396654605534],
  ['trystan-edwards', d3.geoCylindricalEqualArea, 37.4],
  ['braun', d3.geoCylindricalStereographic, 0],
  ['gall-stereographic', d3.geoCylindricalStereographic, 45],
] as const

const longitudes = [-180, -179.999999, -145, -91, -28, 0, 21, 89, 146, 179.999999, 180]
const latitudes = [-90, -89.999999, -89.999, -89.9, -86, -70, -41, -12, -0.000001, 0, 0.000001, 12, 41, 70, 86, 89.9, 89.999, 89.999999, 90]
const radians = Math.PI / 180
const seamLine = {type: 'LineString', coordinates: [[163, 63], [178, 79], [-176, 82], [-141, 78]]} as const
const pointedPoles = new Set(['fahey', 'craster-parabolic', 'foucaut', 'collignon'])

function streamAcrossSeam(projection: GeoProjection) {
  const lines: Coordinate[][] = []
  geoStream({type: seamLine.type, coordinates: seamLine.coordinates.map(point => [...point])}, projection.stream({
    point(x, y) { lines[lines.length - 1].push([x, y]) },
    lineStart() { lines.push([]) },
    lineEnd() {},
    polygonStart() {},
    polygonEnd() {},
    sphere() {},
  }))
  return lines
}

function coordinatesClose(actual: Coordinate | null | undefined, expected: Coordinate | null | undefined, tolerance: number, message: string, wrapLongitude = false) {
  expect(actual, message).toBeDefined()
  expect(expected, message).toBeDefined()
  expect(actual, message).not.toBeNull()
  expect(expected, message).not.toBeNull()
  for (const axis of [0, 1] as const) {
    const a = actual![axis], b = expected![axis]
    const difference = a - b
    const distance = wrapLongitude && axis === 0 ? difference - 360 * Math.round(difference / 360) : difference
    if (Number.isFinite(b)) expect(Math.abs(distance), message).toBeLessThanOrEqual(tolerance)
    else expect(a, message).toBe(b)
  }
}

function matchProjection(actual: GeoProjection, expected: GeoProjection, pointed = false) {
  expect(actual.scale()).toBe(expected.scale())
  expect(actual.center()).toEqual(expected.center())
  expect(actual.translate()).toEqual(expected.translate())
  expect(actual.rotate()).toEqual(expected.rotate())
  expect(actual.clipAngle()).toBe(expected.clipAngle())
  expect(actual.clipExtent()).toEqual(expected.clipExtent())
  expect(actual.precision()).toBe(expected.precision())
  const lines = streamAcrossSeam(actual), referenceLines = streamAcrossSeam(expected)
  expect(lines).toHaveLength(referenceLines.length)
  for (const [line, points] of lines.entries()) {
    expect(points).toHaveLength(referenceLines[line].length)
    for (const [index, point] of points.entries()) {
      coordinatesClose(point, referenceLines[line][index], 1e-10, `stream line ${line}, point ${index}`)
    }
  }
  for (const longitude of longitudes) {
    for (const latitude of latitudes) {
      const point: Coordinate = [longitude, latitude]
      const projected = actual(point), reference = expected(point)
      const label = point.join(', ')
      coordinatesClose(projected, reference, 1e-10, label)
      // Longitude is undefined at a pole and ill-conditioned near pointed poles.
      const inverse = actual.invert!(reference!), referenceInverse = expected.invert!(reference!)
      if (Math.abs(latitude) === 90 || (pointed && Math.abs(latitude) > 89.9)) {
        expect(Math.abs(inverse![1] - referenceInverse![1]), label).toBeLessThanOrEqual(2e-6)
      } else {
        coordinatesClose(inverse, referenceInverse, Math.abs(latitude) > 89.9 ? 2e-6 : 1e-7, label, true)
      }
    }
  }
}

describe('analytic projection catalogue', () => {
  for (const [id, createReference, referenceRaw] of fixed) {
    test(`${id} matches D3 defaults, points, inverses and frame`, async () => {
      const {definition} = await import(`../../src/projections/by-id/${id}.ts`)
      expect(definition).toBe(extendedProjections.find(entry => entry.id === id))
      matchProjection(definition.create(), createReference(), pointedPoles.has(id))
      if (!referenceRaw) return
      for (const latitude of latitudes) {
        for (const longitude of longitudes) {
          const reference = referenceRaw(longitude * radians, latitude * radians)
          const raw = definition.frame.raw
          const label = `raw ${longitude}, ${latitude}`
          coordinatesClose(raw(longitude * radians, latitude * radians), reference, 8e-13, label)
          if (Math.abs(latitude) <= 89.9) {
            coordinatesClose(raw.invert(...reference), referenceRaw.invert!(...reference), 5e-10, label)
          }
        }
      }
    })
  }

  for (const [id, factory, parallel] of cylindrical) {
    test(`${id} keeps its configurable standard parallel`, () => {
      const actual = extendedProjections.find(entry => entry.id === id)!.create() as ParallelProjection
      const other = extendedProjections.find(entry => entry.id === id)!.create() as ParallelProjection
      const expected = factory() as ParallelProjection
      expected.parallel(parallel)
      expect(actual.parallel()).toBe(expected.parallel())
      matchProjection(actual, expected)
      for (const projection of [actual, expected]) projection.scale(173).center([20, -24]).rotate([17, 0, 0]).clipAngle(130)
      expect(actual.parallel(-33)).toBe(actual)
      expect(actual.parallel()).toBe(expected.parallel(-33).parallel())
      expect(other.parallel()).toBeCloseTo(parallel, 12)
      matchProjection(actual, expected)
    })
  }

  test('individual entries keep the raw library and sibling definitions out of their bundles', async () => {
    const migrated = [...fixed.map(([id]) => id), ...cylindrical.map(([id]) => id)]
    const builds = await Promise.all(migrated.map(id => Bun.build({
      entrypoints: [`src/projections/by-id/${id}.ts`],
      external: ['d3-geo', 'd3-geo-projection'],
      minify: true,
    })))
    for (const [index, build] of builds.entries()) {
      const id = migrated[index]
      expect(build.success, id).toBe(true)
      expect(build.outputs, id).toHaveLength(1)
      const source = await build.outputs[0].text()
      expect(source, id).not.toContain('d3-geo-projection')
      for (const other of extendedProjectionIds) {
        if (other !== id) expect(source, `${id} includes ${other}`).not.toContain(`id:"${other}"`)
      }
    }
  })
})
