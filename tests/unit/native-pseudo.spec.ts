import {describe, expect, test} from 'bun:test'
import * as d3 from 'd3-geo-projection'

const cases = [
  ['baker', d3.geoBaker, d3.geoBakerRaw],
  ['bromley', d3.geoBromley, d3.geoBromleyRaw],
  ['natural-earth-2', d3.geoNaturalEarth2, d3.geoNaturalEarth2Raw],
  ['nell-hammer', d3.geoNellHammer, d3.geoNellHammerRaw],
  ['mt-flat-polar-parabolic', d3.geoMtFlatPolarParabolic, d3.geoMtFlatPolarParabolicRaw],
  ['mt-flat-polar-quartic', d3.geoMtFlatPolarQuartic, d3.geoMtFlatPolarQuarticRaw],
  ['mt-flat-polar-sinusoidal', d3.geoMtFlatPolarSinusoidal, d3.geoMtFlatPolarSinusoidalRaw],
  ['wagner-4', d3.geoWagner4, d3.geoWagner4Raw],
  ['wagner-7', d3.geoWagner7, undefined],
  ['wagner-8', d3.geoWagner, undefined],
] as const

function same(actual: number[] | null | undefined, expected: number[] | null | undefined) {
  expect(actual).toBeDefined()
  expect(actual).not.toBeNull()
  expect(expected).toBeDefined()
  expect(expected).not.toBeNull()
  for (let i = 0; i < 2; i++) {
    if (Number.isFinite(expected![i])) expect(actual![i]).toBeCloseTo(expected![i], 10)
    else expect(actual![i]).toBe(expected![i])
  }
}

describe('native pseudo projections', () => {
  for (const [id, reference, raw] of cases) test(id, async () => {
    const {definition} = await import(`../../src/projections/by-id/${id}.ts`)
    const actual = definition.create(), expected = reference()
    for (const property of ['scale', 'center', 'translate', 'rotate', 'clipAngle', 'clipExtent', 'precision'] as const)
      expect(actual[property]()).toEqual(expected[property]())
    for (const longitude of [-180, -120, -30, 0, 45, 179.999, 180]) for (const latitude of [-90, -89.9, -45, 0, 45, 89.9, 90]) {
      const point: [number, number] = [longitude, latitude]
      const projected = expected(point)
      same(actual(point), projected)
      same(actual.invert!(projected!), expected.invert!(projected!))
      if (raw) {
        const lambda = longitude * Math.PI / 180, phi = latitude * Math.PI / 180
        const ref = raw(lambda, phi)
        same(definition.frame.raw(lambda, phi), ref)
        same(definition.frame.raw.invert(...ref), raw.invert!(...ref))
      }
    }
  })

  for (const id of ['wagner-7', 'wagner-8']) test(`${id} settings`, async () => {
    const {definition} = await import(`../../src/projections/by-id/${id}.ts`)
    const actual = definition.create(), expected = (id === 'wagner-7' ? d3.geoWagner7() : d3.geoWagner()) as ReturnType<typeof d3.geoWagner> & Record<'poleline' | 'parallels' | 'inflation' | 'ratio', (value?: number) => unknown>
    for (const [property, value] of [['poleline', 40], ['parallels', 110], ['inflation', 35], ['ratio', 300]] as const) {
      expect(actual[property]()).toBe(expected[property]())
      expect(actual[property](value)).toBe(actual)
      expected[property](value)
      expect(actual[property]()).toBe(expected[property]())
      same(actual([72, 36]), expected([72, 36]))
      same(actual.invert!(expected([72, 36])!), expected.invert!(expected([72, 36])!))
    }
  })
})
