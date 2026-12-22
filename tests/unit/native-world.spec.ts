import {expect, test} from 'bun:test'
import * as reference from 'd3-geo-projection'
import type {GeoProjection} from 'd3-geo'

const factories = {
  aitoff: reference.geoAitoff, bonne: reference.geoBonne, loximuthal: reference.geoLoximuthal,
  polyconic: reference.geoPolyconic, 'rectangular-polyconic': reference.geoRectangularPolyconic,
  robinson: reference.geoRobinson, 'winkel-tripel': reference.geoWinkel3,
  'van-der-grinten': reference.geoVanDerGrinten, 'van-der-grinten-2': reference.geoVanDerGrinten2,
  'van-der-grinten-3': reference.geoVanDerGrinten3,
}

for (const [id, create] of Object.entries(factories)) test(id + ' matches reference in both cameras', async () => {
  const {definition} = await import(`../../src/projections/by-id/${id}.ts`)
  const actual: GeoProjection = definition.create(), expected = create()
  const points: [number, number][] = [[0, 0], [-180, 0], [180, 45], [-82, -73], [20, 90], [0, -90], [120, 34]]
  for (const rotate of [false, true]) {
    if (rotate) for (const p of [actual, expected]) p.rotate([43, 12]).scale(231).translate([21, -7])
    for (const point of points) {
      const xy = expected(point)!
      expect(actual(point)).toEqual(xy)
      expect(actual.invert!(xy)).toEqual(expected.invert!(xy))
    }
  }
})
