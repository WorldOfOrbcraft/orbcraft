import {describe, expect, test} from 'bun:test'
import {geoPath, geoProjection, type GeoRawProjection} from 'd3-geo'
import * as d3 from 'd3-geo-projection'
import {RAD} from '../../src/core/angles'
import {definition as ginzburg4} from '../../src/projections/by-id/ginzburg-4'
import {definition as ginzburg5} from '../../src/projections/by-id/ginzburg-5'
import {definition as ginzburg6} from '../../src/projections/by-id/ginzburg-6'
import {definition as ginzburg8} from '../../src/projections/by-id/ginzburg-8'
import {definition as ginzburg9} from '../../src/projections/by-id/ginzburg-9'
import {definition as larrivee} from '../../src/projections/by-id/larrivee'
import {definition as laskowski} from '../../src/projections/by-id/laskowski'
import {definition as nicolosi} from '../../src/projections/by-id/nicolosi'
import {ginzburg8Raw} from '../../src/projections/polynomial/ginzburg-8'
import {ginzburg4Raw} from '../../src/projections/polynomial/ginzburg-4'
import {ginzburg5Raw} from '../../src/projections/polynomial/ginzburg-5'
import {ginzburg6Raw} from '../../src/projections/polynomial/ginzburg-6'
import {ginzburg9Raw} from '../../src/projections/polynomial/ginzburg-9'
import {larriveeRaw} from '../../src/projections/polynomial/larrivee'
import {laskowskiRaw} from '../../src/projections/polynomial/laskowski'
import {nicolosiRaw} from '../../src/projections/polynomial/nicolosi'
import {polishedInverse} from '../../src/projections/polish'

// The installed package exports these raw functions, which its declarations omit.
const referenceRaws = d3 as typeof d3 & Record<
  'geoGinzburg4Raw' | 'geoGinzburg5Raw' | 'geoGinzburg8Raw' | 'geoGinzburg9Raw' |
  'geoLarriveeRaw' | 'geoLaskowskiRaw' | 'geoNicolosiRaw', GeoRawProjection
>

const cases = [
  [ginzburg4, d3.geoGinzburg4, ginzburg4Raw, referenceRaws.geoGinzburg4Raw],
  [ginzburg5, d3.geoGinzburg5, ginzburg5Raw, referenceRaws.geoGinzburg5Raw],
  [ginzburg6, d3.geoGinzburg6, ginzburg6Raw, d3.geoGinzburg6Raw],
  [ginzburg8, d3.geoGinzburg8, ginzburg8Raw, referenceRaws.geoGinzburg8Raw],
  [ginzburg9, d3.geoGinzburg9, ginzburg9Raw, referenceRaws.geoGinzburg9Raw],
  [larrivee, d3.geoLarrivee, larriveeRaw, referenceRaws.geoLarriveeRaw],
  [laskowski, d3.geoLaskowski, laskowskiRaw, referenceRaws.geoLaskowskiRaw],
  [nicolosi, d3.geoNicolosi, nicolosiRaw, referenceRaws.geoNicolosiRaw],
] as const

const longitudes = [-180, -179.999999, -124, -90, -89.999999, -30, 0, 28, 89.999999, 90, 121, 179.999999, 180]
const latitudes = [-90, -89.999999, -85, -61, -17, -0.000001, 0, 0.000001, 14, 56, 87, 89.999999, 90]
const seamLine = {type: 'LineString', coordinates: [[163, 63], [178, 79], [-176, 82], [-141, 78]]} as const

describe('internal polynomial projections', () => {
  for (const [definition, createReference, raw, referenceRaw] of cases) {
    test(`${definition.id} matches D3 formulas, inverses and projection defaults`, () => {
      const actual = definition.create()
      const reference = createReference()
      expect(actual.scale()).toBe(reference.scale())
      expect(actual.translate()).toEqual(reference.translate())
      expect(actual.center()).toEqual(reference.center())
      expect(actual.rotate()).toEqual(reference.rotate())
      expect(actual.precision()).toBe(reference.precision())
      expect(actual.clipAngle()).toBe(reference.clipAngle())
      expect(actual.clipExtent()).toEqual(reference.clipExtent())
      const line = {type: seamLine.type, coordinates: seamLine.coordinates.map(point => [...point])}
      expect(geoPath(actual)(line)).toBe(geoPath(reference)(line))

      const inverseReference = definition.id === 'ginzburg-6'
        ? geoProjection(polishedInverse(referenceRaw)).scale(reference.scale())
        : reference
      for (const longitude of longitudes) {
        for (const latitude of latitudes) {
          const point: [number, number] = [longitude, latitude]
          const message = `${longitude}, ${latitude}`
          const rawPoint = referenceRaw(longitude * RAD, latitude * RAD)
          expect(raw(longitude * RAD, latitude * RAD), message).toEqual(rawPoint)
          expect(raw.invert(...rawPoint), message).toEqual(referenceRaw.invert!(...rawPoint))
          const projected = reference(point)!
          expect(actual(point), message).toEqual(projected)
          expect(actual.invert!(projected), message).toEqual(inverseReference.invert!(projected))
        }
      }
    })
  }

  test('Laskowski preserves the inverse result when Newton iteration does not converge', () => {
    expect(laskowskiRaw.invert(3, 20)).toBe(referenceRaws.geoLaskowskiRaw.invert!(3, 20))
    expect(laskowskiRaw.invert(3, 20)).toBe(0)
  })
})
