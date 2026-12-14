import {describe, expect, test} from 'bun:test'
import {geoEquirectangular, geoOrthographic} from 'd3-geo'
import {geoMollweide} from 'd3-geo-projection'
import {visiblePointProjector} from '../../src/core/projection.ts'
import {graticule, graticuleLabels} from '../../src/guides/index.ts'
import {graticuleLabels as labels0154} from './fixtures/graticule-0154.ts'

const flat = ([lon, lat]: [number, number]): [number, number] => [lon, -lat]
const names = (labels: import('../../src/guides/graticule').GraticuleLabel[]) => labels.map(label => `${label.kind[0]}${label.value}`)

// Stellaris's surface maps: meridians and parallels every 30°, labelled on the equator and the prime meridian, the text
// drawn 9 px high at the anchor + (2, 2) with textBaseline top. A 9 px system-ui digit or letter is about 5.5 px wide.
const stellarisLines = graticule({step: [30, 30], precision: 1})
const stellarisOptions = {meridianLatitude: 0, parallelLongitude: 0}
const textBox = (text: string) => [text.length * 5.5, 9]
const stellarisMeasure = (text: string): [number, number, number, number] => {const [w, h] = textBox(text); return [w, h, 2 + w / 2, 2 + h / 2]}
const width = 1200, height = 700
// A globe hides its far side: labels there are put nowhere, as a page that clips them sees it.
const visible = (p: import('d3-geo').GeoProjection) => Object.assign(visiblePointProjector(p), {rotate: () => p.rotate()})
const views = {
  equirectangular: (zoom: number) => {const p = geoEquirectangular().fitSize([width, height], {type: 'Sphere'}); return p.scale(p.scale() * zoom)},
  orthographic: (zoom: number) => {const p = geoOrthographic().fitSize([width, height], {type: 'Sphere'}); return visible(p.scale(p.scale() * zoom).rotate([-20, -10]))},
  mollweide: (zoom: number) => {const p = geoMollweide().fitSize([width, height], {type: 'Sphere'}); return p.scale(p.scale() * zoom)},
}
const zooms = [1, 2]
/** The boxes of labels as Stellaris draws them, for those the projection puts somewhere on the canvas. */
const boxes = (labels: import('../../src/guides/graticule').GraticuleLabel[], projection: (p: [number, number]) => [number, number] | null) => labels.flatMap(label => {
  const at = projection(label.position)
  if (!at || !isFinite(at[0] + at[1])) return []
  const [w, h] = textBox(label.text)
  return [{label, x0: at[0] + 2, y0: at[1] + 2, x1: at[0] + 2 + w, y1: at[1] + 2 + h}]
})
const overlaps = (list: ReturnType<typeof boxes>) => {
  let n = 0
  for (let i = 0; i < list.length; i++) for (let j = 0; j < i; j++) {
    const a = list[i], b = list[j]
    if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) n++
  }
  return n
}

describe('graticuleLabels without the 0.15.5 options is 0.15.4 to the byte', () => {
  test('every view, zoom, step and spacing', () => {
    let compared = 0
    for (const [step, extent] of [[[30, 30]], [[10, 10]], [[15, 5], [[-40, -60], [70, 60]]], [[20, 20], [[150, -50], [-150, 50]]]] as [[number, number], [[number, number],[number, number]]?][]) {
      const lines = graticule({step, extent})
      expect(JSON.stringify(graticuleLabels(lines))).toBe(JSON.stringify(labels0154(lines)))
      for (const make of Object.values(views)) for (const zoom of [0.5, ...zooms]) for (const spacing of [0, 8, 20, 45, 120]) {
        const projection = make(zoom)
        for (const options of [{minSpacingPx: spacing, projection}, {...stellarisOptions, minSpacingPx: spacing, projection}]) {
          expect(JSON.stringify(graticuleLabels(lines, options))).toBe(JSON.stringify(labels0154(lines, options)))
          compared++
        }
      }
    }
    expect(compared).toBe(4 * 3 * 3 * 5 * 2)
  })
})

describe('measure: labels kept apart by their boxes', () => {
  test('worked by hand on a flat map', () => {
    // Meridians -30…30 every 10° on the equator: anchors 10 px apart. Boxes 8 px wide, centred: 2 px apart, all kept.
    const lines = graticule({step: [10, 10], extent: [[-30, 0], [30, 5]]}).filter(line => line.properties.kind === 'meridian')
    expect(names(graticuleLabels(lines, {projection: flat, measure: () => [8, 4]}))).toEqual(['m-30', 'm-20', 'm-10', 'm0', 'm10', 'm20', 'm30'])
    // 12 px wide: neighbours overlap by 2 px. Order m0 (90), m±30 (30), m±20 (20), m±10 (10): 0 and ±30 kept, ±20
    // touches ±30 at 2 px overlap (out), ±10 out next to 0.
    expect(names(graticuleLabels(lines, {projection: flat, measure: () => [12, 4]}))).toEqual(['m-30', 'm0', 'm30'])
    // 10 px wide: boxes touch. 0.15.5 let a gap of 0 pass; since 0.15.6 (#55) boxes that touch crowd. With
    // minSpacingPx 1 the gap must be 1 px; 9 px wide leaves a gap of 1 px, which passes.
    expect(names(graticuleLabels(lines, {projection: flat, measure: () => [10, 4]}))).toEqual(['m-30', 'm0', 'm30'])
    expect(graticuleLabels(lines, {projection: flat, measure: () => [9, 4]})).toHaveLength(7)
    expect(names(graticuleLabels(lines, {projection: flat, measure: () => [10, 4], minSpacingPx: 1}))).toEqual(['m-30', 'm0', 'm30'])
    // Boxes side by side do not crowd however close their anchors are when they lie apart down: the offset moves them.
    const twoRows = (text: string, label: {value: number}): [number, number, number, number] => [12, 4, 0, label.value % 20 === 0 ? 0 : 6]
    expect(graticuleLabels(lines, {projection: flat, measure: twoRows})).toHaveLength(7)
    // The text and the label are handed to measure.
    const seen: ((string | number)[])[] = []
    graticuleLabels(lines, {projection: flat, measure: (text, label) => {seen.push([text, label.value]); return [1, 1]}})
    expect(seen.map(([text]) => text).sort()).toEqual(['0°', '10°E', '10°W', '20°E', '20°W', '30°E', '30°W'])
  })

  test('a pair minSpacingPx spaces across and down separately', () => {
    // Anchors 10 px apart across, 0 down: [15, 1] crowds them, [5, 1] and [15, 0] do not.
    const lines = graticule({step: [10, 10], extent: [[-30, 0], [30, 5]]}).filter(line => line.properties.kind === 'meridian')
    expect(names(graticuleLabels(lines, {projection: flat, minSpacingPx: [15, 1] as [number, number]}))).toEqual(['m-30', 'm0', 'm30'])
    expect(graticuleLabels(lines, {projection: flat, minSpacingPx: [5, 1] as [number, number]})).toHaveLength(7)
    expect(graticuleLabels(lines, {projection: flat, minSpacingPx: [15, 0] as [number, number]})).toHaveLength(7)
    expect(() => graticuleLabels(lines, {projection: flat, minSpacingPx: [-1, 2] as [number, number]})).toThrow(RangeError)
    expect(() => graticuleLabels(lines, {measure: () => [1, 1]})).toThrow(RangeError)
    expect(() => graticuleLabels(lines, {seamLabels: 'both'})).toThrow(RangeError)
  })

  test('labels the projection puts nowhere are kept and not measured; the lines are not changed', () => {
    const lines = graticule({step: [10, 10], extent: [[-30, 0], [30, 5]]})
    const frozen = JSON.stringify(lines), measured: string[] = []
    const hidden = ([lon, lat]: [number, number]): [number,number] | null => lon < 0 ? null : [lon, -lat]
    const kept = graticuleLabels(lines, {projection: hidden, measure: text => {measured.push(text); return [30, 4]}})
    // m0 and m30 lie 30 px apart, their 30 px boxes touch: kept both in 0.15.5, m30 crowds since 0.15.6 (#55).
    expect(names(kept)).toEqual(['m-30', 'm-20', 'm-10', 'm0', 'p0'])
    expect(measured).not.toContain('10°W')
    expect(JSON.stringify(lines)).toBe(frozen)
  })
})

describe('seamLabels: both edges of the map', () => {
  test('an unrotated world map labels 180° on both edges; a globe has no seam', () => {
    const projection = views.equirectangular(1)
    const one = graticuleLabels(stellarisLines, {...stellarisOptions, projection, seamLabels: 'one', minSpacingPx: 0})
    const both = graticuleLabels(stellarisLines, {...stellarisOptions, projection, seamLabels: 'both', minSpacingPx: 0})
    expect(both).toHaveLength(one.length + 1)
    const seam = both.filter(label => label.value === -180)
    expect(seam.map(label => label.position)).toEqual([[-180, 0], [180, 0]])
    expect(seam.map(label => label.text)).toEqual(['180°', '180°'])
    expect(projection(seam[0].position)![0]).toBeCloseTo(0, 6)
    expect(projection(seam[1].position)![0]).toBeCloseTo(width, 6)
    // The second follows the first.
    expect(both.indexOf(seam[1])).toBe(both.indexOf(seam[0]) + 1)
    // Rotated so that the map is centred on 30°E: the seam is the meridian at 150°W, labelled at both edges.
    const rotated = views.equirectangular(1).rotate([-30, 0])
    const turned = graticuleLabels(stellarisLines, {...stellarisOptions, projection: rotated, seamLabels: 'both'})
    const ends = turned.filter(label => label.value === -150)
    expect(ends.map(label => Math.abs(Math.round(rotated(label.position)![0])))).toEqual([0, width])
    expect(ends.every(label => Math.abs(label.position[0] + 150) < 1e-5 || Math.abs(label.position[0] - 210) < 1e-9)).toBe(true)
    // A globe: no meridian lies on a seam, so nothing is added. Since 0.15.6 (#54) the labels on its far side, which
    // the projection puts nowhere, are left out under 'both'.
    const globe = views.orthographic(1)
    expect(graticuleLabels(stellarisLines, {...stellarisOptions, projection: globe, seamLabels: 'both'}))
      .toEqual(graticuleLabels(stellarisLines, {...stellarisOptions, projection: globe, minSpacingPx: 0}).filter(label => globe(label.position)))
  })

  test('the 150°E Stellaris saw alone on the right edge now has 180° beside it', () => {
    // 0.15.4 with minSpacingPx 120 (the try Stellaris's docs/performance.md tells of): 180°, 90°W, 0°, 90°E and a lone
    // 150°E on the right edge.
    const projection = views.equirectangular(1), right = (label: import('../../src/guides/graticule').GraticuleLabel) => projection(label.position)![0] > width * 0.9
    const before = labels0154(stellarisLines, {...stellarisOptions, minSpacingPx: 120, projection})
    expect(before.filter(label => label.kind === 'meridian').map(label => label.text)).toEqual(['180°', '90°W', '0°', '90°E', '150°E'])
    expect(before.filter(right).map(label => label.text)).toEqual(['150°E'])
    const after = graticuleLabels(stellarisLines, {...stellarisOptions, projection, measure: stellarisMeasure, minSpacingPx: 4, seamLabels: 'both'})
    // Boxes 100 px apart along the equator do not crowd, so every 30° stays; the second 180° follows the first.
    expect(after.filter(right).map(label => label.text)).toEqual(['180°', '150°E'])
    expect(after.filter(label => !right(label) && projection(label.position)![0] < width * 0.1).map(label => label.text)).toEqual(['180°', '150°W'])
  })
})

describe('Stellaris views: equirectangular, orthographic and Mollweide at two zooms', () => {
  for (const [name, make] of Object.entries(views)) for (const zoom of zooms) test(`${name} ×${zoom}`, () => {
    const projection = make(zoom)
    const after = graticuleLabels(stellarisLines, {...stellarisOptions, projection, measure: stellarisMeasure, seamLabels: 'both'})
    // No two boxes overlap.
    expect(overlaps(boxes(after, projection))).toBe(0)
    // Every label of 0.15.4's whole set whose box overlaps none of the kept is kept: nothing is dropped for nothing.
    const all = boxes(graticuleLabels(stellarisLines, stellarisOptions), projection), keptBoxes = boxes(after, projection)
    const keptTexts = new Set(after.map(label => `${label.kind}${label.value}`))
    for (const box of all) if (!keptTexts.has(`${box.label.kind}${box.label.value}`))
      expect(overlaps([box, ...keptBoxes]) > 0).toBe(true)
  })
})
