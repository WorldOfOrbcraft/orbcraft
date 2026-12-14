import {expect, test} from 'bun:test'
import {geoOrthographic} from 'd3-geo'
import {graticule, graticuleLabels} from '../../src/guides/index.ts'

// A projection worked out by hand: one pixel per degree, y down.
const flat = ([lon, lat]: [number, number]): [number, number] => [lon, -lat]
const names = (labels: import('../../src/guides/graticule').GraticuleLabel[]) => labels.map(label => `${label.kind[0]}${label.value}`)

test('minSpacingPx keeps the roundest labels first, across meridians and parallels, and returns them in line order', () => {
  // Meridians -30…30 every 10° and the equator, all labelled on the equator; the equator's label sits at (-30, 0).
  const lines = graticule({step: [10, 10], extent: [[-30, 0], [30, 5]]})
  expect(names(graticuleLabels(lines))).toEqual(['m-30', 'm-20', 'm-10', 'm0', 'm10', 'm20', 'm30', 'p0'])
  // Taken in the order m0, p0 (rank of 90), m-30, m30 (30), m-20, m20 (20), m-10, m10 (10):
  // m0 at x 0 kept; p0 at x -30 is 30 px away, kept; m-30 at x -30 lies on p0's anchor, left out; m30 kept;
  // m±20 lie 10 px from m±30, m±10 10 px from m0: left out.
  expect(names(graticuleLabels(lines, {minSpacingPx: 15, projection: flat}))).toEqual(['m0', 'm30', 'p0'])
  // At 10 px exactly a label is kept (the spacing is a least distance); just over it, not.
  expect(names(graticuleLabels(lines, {minSpacingPx: 10, projection: flat}))).toEqual(['m-20', 'm-10', 'm0', 'm10', 'm20', 'm30', 'p0'])
  expect(names(graticuleLabels(lines, {minSpacingPx: 10.001, projection: flat}))).toEqual(['m0', 'm30', 'p0'])
  // No spacing: every label.
  expect(graticuleLabels(lines, {minSpacingPx: 0, projection: flat})).toEqual(graticuleLabels(lines))
})

test('minSpacingPx on a globe: meridian labels crowd towards the limb, where orthographic x = R sin λ', () => {
  const R = 100, globe = geoOrthographic().scale(R).translate([0, 0]).rotate([0, 0])
  const lines = graticule({step: [15, 15], extent: [[-90, 0], [90, 1]]}).filter(line => line.properties.kind === 'meridian')
  const kept = graticuleLabels(lines, {meridianLatitude: 0, minSpacingPx: 20, projection: globe})
  // Ranks: 0 and ±90 (90), ±60 (60), ±45 (45), ±30 (30), ±15 and ±75 (15). x = 100 sin λ:
  // 0 → 0, ±90 → ±100, ±60 → ±86.6 (13.4 from ±90: out), ±45 → ±70.7 (29.3 from ±90, kept), ±30 → ±50 (20.7 from
  // ±45: kept), ±15 → ±25.9 (24.1 from ±30, 25.9 from 0: kept), ±75 → ±96.6 (out).
  expect(names(kept)).toEqual(['m-90', 'm-45', 'm-30', 'm-15', 'm0', 'm15', 'm30', 'm45', 'm90'])
  for (let i = 0; i < kept.length; i++) for (let j = 0; j < i; j++) {
    const a = globe(kept[i].position), b = globe(kept[j].position)
    expect(Math.hypot(a![0] - b![0], a![1] - b![1])).toBeGreaterThanOrEqual(20)
  }
})

test('minSpacingPx keeps labels the projection puts nowhere, needs a projection and leaves the lines alone', () => {
  const lines = graticule({step: [10, 10], extent: [[-30, 0], [30, 5]]})
  const frozen = JSON.stringify(lines)
  const hidden = ([lon, lat]: [number, number]): [number, number] | null => lon < 0 ? null : [lon, -lat]
  expect(names(graticuleLabels(lines, {minSpacingPx: 15, projection: hidden}))).toEqual(['m-30', 'm-20', 'm-10', 'm0', 'm30', 'p0'])
  expect(() => graticuleLabels(lines, {minSpacingPx: 15})).toThrow(RangeError)
  expect(() => graticuleLabels(lines, {minSpacingPx: -1, projection: flat})).toThrow(RangeError)
  expect(JSON.stringify(lines)).toBe(frozen)
})
