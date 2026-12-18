import {expect, test} from 'bun:test'
import type {GeoTIFF} from 'geotiff'
import type {Header, PMTiles} from 'pmtiles'
import * as data from '../../src/data'
import type {CogImage, CogTiff, PmtilesHeader, PmtilesSource} from '../../src/data'
import * as geotiff from '../../src/data/geotiff'
import * as pmtiles from '../../src/data/pmtiles'

// The barrel names structural types; the real peers must stay assignable to them, and the direct entries must keep the peers' own.
type Assert<T extends true> = T
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type _Tiff = Assert<GeoTIFF extends CogTiff ? true : false>
type _Image = Assert<Awaited<ReturnType<GeoTIFF['getImage']>> extends CogImage ? true : false>
type _Header = Assert<Header extends PmtilesHeader ? true : false>
type _Source = Assert<ReturnType<typeof pmtiles.pmtilesSource> extends PmtilesSource ? true : false>
type _KeepsPeerTiff = Assert<Equal<Awaited<ReturnType<typeof geotiff.openCog>>, GeoTIFF>>
type _KeepsPeerArchive = Assert<Equal<Awaited<ReturnType<ReturnType<typeof pmtiles.pmtilesSource>['header']>>, Header>>
export type {_Tiff, _Image, _Header, _Source, _KeepsPeerTiff, _KeepsPeerArchive, PMTiles}

test('the data barrel keeps its runtime names and delegates to the peer-typed entries', async () => {
  expect(Object.keys(data).sort()).toEqual(
    ['areaMean', 'cellOverlap', 'cogSource', 'compactSourceLink', 'decodeElevationPixels', 'decodeGeoTiff', 'expandSourceLink', 'openCog', 'pmtilesSource', 'xyzSource'].sort(),
  )
  const url = 'https://example.test/archive.pmtiles'
  expect(data.pmtilesSource(url).id).toBe(pmtiles.pmtilesSource(url).id)
  expect(data.cogSource('https://example.test/a.tif').id).toBe('https://example.test/a.tif')
  await expect(data.openCog('https://example.test/a.tif', {signal: AbortSignal.abort()})).rejects.toBeDefined()
})
