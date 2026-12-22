import {definition as hammer} from '../../src/projections/by-id/hammer'
import {hammerProjection} from '../../src/projections/hammer'
import {describe, expect, test} from 'bun:test'
import {geoProjection, type GeoProjection, type GeoRawProjection} from 'd3-geo'
import {geoBoggs, geoBoggsRaw, geoHammerRaw, geoHammer} from 'd3-geo-projection'
import {definition as boggs, boggsEumorphicFrame} from '../../src/projections/by-id/boggs-eumorphic'
import {definition as eckert} from '../../src/projections/by-id/eckert-greifendorff'

describe('projection reuse against d3-geo-projection', () => {
  const cases: [string, () => GeoProjection, () => GeoProjection][] = [
    ['Hammer', hammer.create, geoHammer],
    ['Boggs', boggs.create, geoBoggs],
    ['Eckert–Greifendorff', eckert.create, () => geoProjection(geoHammerRaw(4))],
  ]
  for (const [name, create, reference] of cases) test(name, () => {
    for (const configured of [false, true]) {
      const a = create(), b = reference()
      expect(a.scale()).toBe(b.scale())
      expect(a.translate()).toEqual(b.translate())
      expect(a.clipAngle()).toBe(b.clipAngle())
      if (configured) for (const p of [a, b]) p.rotate([37, -21, 13]).center([5, -7]).scale(213).translate([83, 171])
      for (const lon of [-180, -179.999, -120, -45, 0, 45, 120, 179.999, 180]) {
        for (const lat of [-90, -89.999, -60, -1, 0, 1, 60, 89.999, 90]) {
          const x = a([lon, lat])!, y = b([lon, lat])!
          expect(x[0]).toBeCloseTo(y[0], 10)
          expect(x[1]).toBeCloseTo(y[1], 10)
          const ai = a.invert!(x)!, bi = b.invert!(y)!
          for (let i = 0; i < 2; i++) {
            if (Number.isNaN(bi[i])) expect(Number.isNaN(ai[i])).toBe(true)
            else expect(ai[i]).toBeCloseTo(bi[i], 9)
          }
        }
      }
    }
  })

  test('Boggs frame reuses the equivalent raw forward and inverse', () => {
    const raw = boggsEumorphicFrame.raw! as GeoRawProjection
    for (const lambda of [-Math.PI, -1, 0, 1, Math.PI]) for (const phi of [-1.5, -0.5, 0, 0.5, 1.5]) {
      const expected = geoBoggsRaw(lambda, phi), actual = raw(lambda, phi)
      expect(actual).toEqual(expected)
      expect(raw.invert!(...actual)).toEqual(geoBoggsRaw.invert!(...expected))
    }
  })
})

test('changing the Hammer coefficient preserves the camera and projection identity', () => {
  const a = hammerProjection(), b = geoHammer() as typeof a
  for (const p of [a,b]) p.rotate([12,31,7]).center([10,-2]).scale(129).translate([91,87]).clipAngle(133)
  for (const n of [1, 4, 2.5, Infinity, 2]) {
    expect(a.coefficient(n)).toBe(a)
    b.coefficient(n)
    expect(a.coefficient()).toBe(b.coefficient())
    for (const point of [[0,0], [35,80], [-160,-30]] as [number,number][]) {
      expect(a(point)).toEqual(b(point))
      expect(a.invert!(a(point)!)).toEqual(b.invert!(b(point)!))
    }
  }
})
