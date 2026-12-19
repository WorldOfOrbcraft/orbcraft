import {describe, expect, test} from 'bun:test'
import {maxDeviationOf, refineRegionLayer, refineSegment, type RegionLayer} from '../../src/content'

// 0.35.0, rune-world-atlas library need 9 (open since 0.17.0): the step cap as a share of maxSegment, so one recipe
// keeps its look in frames of other units. The site turned `MAX_DEVIATION_FRACTION * MAX_SEGMENT` into units itself.
const square = (k: number): RegionLayer => ({id: 'l', title: {en: 'l'}, frame: 'plane', claims: [], regions: [
  {id: 'a', geometry: {type: 'Polygon', coordinates: [[[0, 0], [40 * k, 0], [40 * k, 30 * k], [0, 30 * k], [0, 0]]]}},
]} as unknown as RegionLayer)

describe('maxDeviationFraction', () => {
  test('is maxDeviation in units of maxSegment', () => {
    expect(maxDeviationOf({maxSegment: 2})).toBe(12)
    expect(maxDeviationOf({maxSegment: 2, maxDeviationFraction: 4})).toBe(8)
    expect(maxDeviationOf({maxSegment: 2, maxDeviation: 5})).toBe(5)
    expect(() => maxDeviationOf({maxSegment: 2, maxDeviation: 5, maxDeviationFraction: 4})).toThrow(RangeError)
    expect(() => maxDeviationOf({maxSegment: 2, maxDeviationFraction: 0})).toThrow(RangeError)
  })
  test('refines a layer as the same cap in units does', () => {
    const options = {seed: 'rune', maxSegment: 2, roughness: 0.36}
    const byFraction = refineRegionLayer(square(1), {...options, maxDeviationFraction: 4})
    const byUnits = refineRegionLayer(square(1), {...options, maxDeviation: 8})
    expect(byFraction.layer.regions).toEqual(byUnits.layer.regions)
    expect(byFraction.recipe.maxDeviation).toBe(8)
  })
  test('a recipe in other units keeps its shape', () => {
    // The same edge (same key) in a frame five times larger: the same detail, five times larger.
    const small = refineSegment([0, 0], [80, 10], {seed: 'r', key: 'edge', maxSegment: 2, roughness: 0.3, maxDeviationFraction: 3})
    const large = refineSegment([0, 0], [400, 50], {seed: 'r', key: 'edge', maxSegment: 10, roughness: 0.3, maxDeviationFraction: 3})
    expect(small.length).toBeGreaterThan(10)
    expect(large.length).toBe(small.length)
    for (let i = 0; i < small.length; i++) {
      expect(large[i]![0]).toBeCloseTo(small[i]![0]! * 5, 6)
      expect(large[i]![1]).toBeCloseTo(small[i]![1]! * 5, 6)
    }
  })
})
