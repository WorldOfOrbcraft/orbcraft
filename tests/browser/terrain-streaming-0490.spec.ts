import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {test, expect} from '@playwright/test'

test.beforeEach(async ({page}) => {
  await page.route('http://orbcraft.test/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({contentType: 'text/html', body: '<!doctype html><title>t</title>'})
    return route.fulfill({contentType: 'text/javascript', body: await readFile(join('dist', path.slice(1)))})
  })
  await page.goto('http://orbcraft.test/')
})

// Specifiers inside page.evaluate are template literals: types come from the source modules, the page loads dist.

// The IndexedDB tier of streamed tiles in a real browser: bytes survive the persistence object, namespaces keep
// releases apart, and a second streamer is served from IndexedDB without fetching.
test('tile persistence uses IndexedDB and feeds a second streamer without network', async ({page}) => {
  const result = await page.evaluate(async () => {
    const {createTilePersistence}: typeof import('../../src/data/tileStore') = await import(`${'/data-tile-store.js'}`)
    const {TerrainStreamer, geographicTiling, streamingViewAt, tileKey}: typeof import('../../src/terrain/streaming') = await import(`${'/terrain-streaming.js'}`)
    const first = createTilePersistence({database: 'orbcraft-tiles-test', namespace: 'r1'})
    first.put('a', Uint8Array.of(1, 2, 3))
    await first.flush()
    const again = createTilePersistence({database: 'orbcraft-tiles-test', namespace: 'r1'})
    const read = [...(await again.get('a')) ?? []]
    const otherRelease = await createTilePersistence({database: 'orbcraft-tiles-test', namespace: 'r2'}).get('a')
    // Other namespaces are kept unless pruning is asked for.
    const kept = [...(await createTilePersistence({database: 'orbcraft-tiles-test', namespace: 'r1'}).get('a')) ?? []]

    const radiusM = 6_371_000, view = streamingViewAt(radiusM, 8, 46, 30_000, 720)
    const run = async (fetched: string[]) => {
      const persistence = createTilePersistence({database: 'orbcraft-tiles-test', namespace: 'stream'})
      const streamer = new TerrainStreamer({
        radiusM, sizeOf: () => 1, persistence, lod: {maxLevel: 9},
        source: {id: 'fake', tiling: geographicTiling(), async fetch(tile: {level: number; x: number; y: number}) {
          fetched.push(tileKey(tile))
          return new TextEncoder().encode(tileKey(tile))
        }, decode: (bytes: Uint8Array) => new TextDecoder().decode(bytes)},
      })
      let frame = streamer.update(view)
      for (let i = 0; i < 400 && !frame.complete; i++) {await new Promise(resolve => setTimeout(resolve, 2)); frame = streamer.update(view)}
      await persistence.flush()
      return {complete: frame.complete, wanted: frame.wanted, diagnostics: streamer.diagnostics}
    }
    const firstFetched: string[] = [], secondFetched: string[] = []
    const one = await run(firstFetched)
    const two = await run(secondFetched)
    return {kind: first.kind, read, otherRelease, kept, one, two, firstFetched: firstFetched.length, secondFetched: secondFetched.length}
  })
  expect(result.kind).toBe('indexeddb')
  expect(result.read).toEqual([1, 2, 3])
  expect(result.otherRelease).toBeNull()
  expect(result.kept).toEqual([1, 2, 3])
  expect(result.one.complete).toBe(true)
  expect(result.firstFetched).toBeGreaterThan(0)
  expect(result.two.complete).toBe(true)
  expect(result.secondFetched).toBe(0)
  expect(result.two.diagnostics.loadedFromPersistence).toBeGreaterThan(0)
  expect(result.one.diagnostics.persistence?.skippedWrites).toBe(0)
})

// The canvas-free PNG decoder gives the same heights as the browser's own decoder with colour management off.
test('RGB DEM PNGs decode the same without and with a canvas', async ({page}) => {
  for (const [name, encoding] of [['terrarium-6x5.png', 'terrarium'], ['terrain-rgb-3x3.png', 'terrain-rgb']] as const) {
    const png = [...await readFile(`tests/fixtures/terrain-formats/${name}`)]
    const result = await page.evaluate(async ([bytes, encoding]) => {
      const {decodeDemTile}: typeof import('../../src/data/rgbDem') = await import(`${'/data-rgb-dem.js'}`)
      const {decodeTerrainRgba}: typeof import('../../src/data/terrainTiles') = await import(`${'/data-terrain-tiles.js'}`)
      const data = Uint8Array.from(bytes)
      const ours = await decodeDemTile(data, encoding)
      const bitmap = await createImageBitmap(new Blob([data]), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'})
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), context = canvas.getContext('2d')!
      context.drawImage(bitmap, 0, 0)
      const canvasValues = decodeTerrainRgba(context.getImageData(0, 0, bitmap.width, bitmap.height).data, encoding)
      // NaN does not survive JSON: compare as strings.
      return {ours: [...ours.values].map(String), canvas: [...canvasValues].map(String)}
    }, [png, encoding] as const)
    expect(result.ours.length).toBeGreaterThan(0)
    expect(result.ours).toEqual(result.canvas)
  }
})

test('navigation signal aborts on pagehide in a real window', async ({page}) => {
  const aborted = await page.evaluate(async () => {
    const {navigationSignal}: typeof import('../../src/data/network') = await import(`${'/data-network.js'}`)
    const navigation = navigationSignal()
    window.dispatchEvent(new PageTransitionEvent('pagehide'))
    return navigation.signal.aborted
  })
  expect(aborted).toBe(true)
})
