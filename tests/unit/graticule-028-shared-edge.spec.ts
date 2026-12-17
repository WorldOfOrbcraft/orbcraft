import {expect, test} from 'bun:test'
import {geoOrthographic} from 'd3-geo'
import {graticule} from '../../src/guides/graticule'
import {createMapLabels, type GraticuleLabelData, type GraticuleRequestOptions} from '../../src/labels'

test('the map label collector separates the placed graticule labels by viewport edge', () => {
  const width = 1200, height = 800
  const projection = geoOrthographic().scale(1400).translate([width / 2, height / 2]).rotate([-20, -35])
  const lines = graticule({step: [10, 10]})
  function collect(edges?: GraticuleRequestOptions['edges']) {
    const labels = createMapLabels<GraticuleLabelData>()
    labels.graticule(lines, projection, {edges, measure: text => [text.length * 7, 12], extent: [[0, 0], [width, height]]})
    return labels
  }
  const defaults = collect().requests.map(request => request.data?.source)
  expect(defaults.some(source => source?.kind === 'meridian' && source.edges.some(edge => edge >= 3))).toBe(true)
  const split = collect('split').layout({width, height, gap: 0, padding: 0}).flatMap(label => {
    const source = label.request.data?.source
    const edge = source?.edges[label.candidate]
    return source && edge ? [{kind: source.kind, edge}] : []
  })
  expect(split.some(label => label.kind === 'meridian')).toBe(true)
  expect(split.some(label => label.kind === 'parallel')).toBe(true)
  expect(split.every(({kind, edge}) => kind === 'meridian' ? edge <= 2 : edge >= 3)).toBe(true)
})
