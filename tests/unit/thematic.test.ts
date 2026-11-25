import {geoContains, geoDistance} from 'd3-geo'
import type {Polygon} from 'geojson'
import {expect, it} from 'vitest'
import {choroplethLayer, flowLayer, greatCircleArcLayer, gridFlowField} from '../../src/adapters'
import type {LonLat} from '../../src/core/types'

it('joins region values to class colors and preserves the source polygon and hole', () => {
  const geometry: Polygon = {type: 'Polygon', coordinates: [
    [[-12, -12], [12, -12], [12, 12], [-12, 12], [-12, -12]],
    [[-2, -2], [-2, 2], [2, 2], [2, -2], [-2, -2]],
  ]}
  const original = structuredClone(geometry)
  const style = {thresholds: [10, 20], colors: ['#123456', '#567890', '#abcdef'], noDataColor: '#777777'}
  const layer = choroplethLayer('sample', [
    {id: 'lower', label: 'Low', geometry, value: -1}, {id: 'at-threshold', geometry, value: 10},
    {id: 'high', geometry, value: 21}, {id: 'missing', geometry, value: null},
  ], style)
  expect(layer.features.map(({fill}) => fill)).toEqual([...style.colors, style.noDataColor])
  const feature = layer.features[0]
  expect(feature.label).toBe('Low')
  expect(geoContains(feature.geometry, [8, 0])).toBe(true)
  expect(geoContains(feature.geometry, [0, 0])).toBe(false)
  expect(geoContains(feature.geometry, [60, 0])).toBe(false)
  expect(geometry).toEqual(original)
  expect(() => choroplethLayer('bad', [], {...style, thresholds: [20, 10]})).toThrow(/thresholds/)
})

it('samples the shorter great-circle arc across the antimeridian', () => {
  const from: LonLat = [170, 44], to: LonLat = [-170, 44]
  const route = greatCircleArcLayer('routes', [{id: 'dateline', from, to}], 1).features[0]
  if (route.geometry.type !== 'LineString') throw Error('Expected a route line')
  const coordinates = route.geometry.coordinates as LonLat[]
  expect(coordinates[0]).toEqual(from)
  expect(coordinates.at(-1)).toEqual(to)
  expect(coordinates.every(([lon]) => Math.abs(lon) >= 170)).toBe(true)
  expect(Math.max(...coordinates.map(([, lat]) => lat))).toBeGreaterThan(44)
  const length = coordinates.slice(1).reduce((sum, point, i) => sum + geoDistance(coordinates[i], point), 0)
  expect(length).toBeCloseTo(geoDistance(from, to), 10)
  expect(() => greatCircleArcLayer('routes', [{id: 'antipodal', from: [0, 0], to: [180, 0]}])).toThrow(/waypoint/)
})

it('advances sampled flows on a sphere and stops wherever coverage ends', () => {
  const grid = {width: 2, height: 2, bounds: [-180, -90, 180, 90] as [number, number, number, number], values: [10, 10, 10, 10]}
  const field = gridFlowField(grid, {...grid, values: [0, 0, 0, 0]})
  const flow = flowLayer('wind', {radiusM: 1000}, [{id: 'seam', position: [179, 0]}, {id: 'missing', position: [0, 0]}], position => Math.abs(position[0]) > 175 ? field(position) : null, {steps: 6, stepSeconds: 5})
  expect(flow.features.map(({id}) => id)).toEqual(['seam'])
  const geometry = flow.features[0].geometry
  if (geometry.type !== 'MultiLineString') throw Error('Expected a trace and arrowhead')
  const [trace, arrow] = geometry.coordinates as LonLat[][]
  expect(trace).toHaveLength(4)
  expect(trace[1][0]).toBeLessThan(-175)
  expect(trace.at(-1)?.[0]).toBeGreaterThan(-175)
  expect(geoDistance(trace[0], trace[1])).toBeCloseTo(.05, 10)
  expect(arrow[1]).toEqual(trace.at(-1))
  expect(gridFlowField({...grid, values: [NaN, 10, 10, 10]}, grid)([0, 0])).toBeNull()
})
