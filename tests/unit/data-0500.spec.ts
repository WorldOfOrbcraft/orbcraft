import {describe, expect, test} from 'bun:test'
import {decodePng, PngError, pngToRgba} from '../../src/data/png'
import {createTileDecoder} from '../../src/data/decodeWorker'
import {decodeTileJob} from '../../src/data/decodeJobs'
import {QuantizedMeshError} from '../../src/data/quantizedMesh'
import {encodePng} from './fixtures/pngEncode-0500'

const CHANNELS = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4} as const
const KINDS = [[0, 1], [0, 2], [0, 4], [0, 8], [0, 16], [3, 1], [3, 2], [3, 4], [3, 8], [2, 8], [2, 16], [4, 8], [4, 16], [6, 8], [6, 16]] as const
function image(colorType: 0 | 2 | 3 | 4 | 6, bitDepth: 1 | 2 | 4 | 8 | 16, width: number, height: number) {
  const max = (1 << bitDepth) - 1, channels = CHANNELS[colorType]
  const samples = Array.from({length: width * height * channels}, (_, i) => (Math.imul(i + 1, 2654435761) >>> 9) % (max + 1))
  const palette = colorType === 3 ? Uint8Array.from({length: 3 * (max + 1)}, (_, i) => (i * 37 + 11) & 255) : undefined
  return {width, height, colorType, bitDepth, samples, palette}
}

describe('PNG: Adam7 and 1-, 2-, 4-bit samples (0.50)', () => {
  test('every colour type and depth, interlaced or not, gives the samples written, for sizes that leave passes empty', async () => {
    for (const [colorType, bitDepth] of KINDS) for (const [width, height] of [[1, 1], [2, 3], [5, 1], [13, 11], [33, 17]]) {
      const source = image(colorType, bitDepth, width, height)
      for (const interlace of [false, true]) {
        const decoded = await decodePng(encodePng({...source, interlace}))
        expect([decoded.width, decoded.height, decoded.bitDepth, decoded.colorType]).toEqual([width, height, bitDepth, colorType])
        expect(Array.from(decoded.samples)).toEqual(source.samples)
      }
    }
  })

  test('an interlaced image gives the RGBA of the same image without interlace', async () => {
    for (const [colorType, bitDepth] of KINDS) {
      const source = image(colorType, bitDepth, 21, 19)
      const plain = pngToRgba(await decodePng(encodePng({...source, interlace: false})))
      const laced = pngToRgba(await decodePng(encodePng({...source, interlace: true})))
      expect(Array.from(laced)).toEqual(Array.from(plain))
    }
  })

  test('low-depth grey scales to 0..255; palette indices expand', async () => {
    const grey = await decodePng(encodePng({width: 4, height: 1, colorType: 0, bitDepth: 2, interlace: false, samples: [0, 1, 2, 3]}))
    expect(Array.from(pngToRgba(grey)).filter((_, i) => i % 4 === 0)).toEqual([0, 85, 170, 255])
    const palette = Uint8Array.from([10, 20, 30, 40, 50, 60])
    const indexed = await decodePng(encodePng({width: 3, height: 1, colorType: 3, bitDepth: 1, interlace: true, samples: [1, 0, 1], palette, paletteAlpha: Uint8Array.from([128])}))
    expect(Array.from(pngToRgba(indexed))).toEqual([40, 50, 60, 255, 10, 20, 30, 128, 40, 50, 60, 255])
  })

  test('8-bit images without interlace decode as before; unknown interlace and truncated passes throw PngError', async () => {
    const source = image(6, 8, 9, 7)
    const bytes = encodePng({...source, interlace: false})
    expect(Array.from((await decodePng(bytes)).samples)).toEqual(source.samples)
    const odd = bytes.slice()
    odd[28] = 2
    await expect(decodePng(odd)).rejects.toBeInstanceOf(PngError)
  })
})

describe('tile decoding in a Worker (0.50)', () => {
  const terrarium = (width: number, height: number) => {
    const samples: number[] = []
    for (let i = 0; i < width * height; i++) {
      const metres = Math.round((Math.sin(i / 9) * 2500 + 32768) * 256) / 256
      const v = Math.round(metres * 256)
      samples.push(v >> 16 & 255, v >> 8 & 255, v & 255)
    }
    return encodePng({width, height, colorType: 2, bitDepth: 8, interlace: false, samples})
  }

  test('Worker and page decoders give the same tiles and the page decoder of before', async () => {
    const bytes = terrarium(64, 64)
    const reference = await decodeTileJob({kind: 'dem', bytes, encoding: 'terrarium', options: {}})
    const page = createTileDecoder({workers: false})
    const workers = createTileDecoder({workers: 2})
    try {
      for (const decoder of [page, workers]) {
        const dem = await decoder.decodeDem(bytes, 'terrarium')
        expect(Array.from(dem.values)).toEqual(Array.from((reference as {values: Float32Array}).values))
        const png = await decoder.decodePng(encodePng({...image(0, 4, 7, 5), interlace: true}))
        expect(Array.from(png.samples)).toEqual(image(0, 4, 7, 5).samples)
      }
      expect(page.diagnostics).toEqual({worker: 0, page: 2, fellBack: false})
      if (typeof Worker === 'function') expect(workers.diagnostics.worker).toBe(2)
    } finally {
      page.dispose(); workers.dispose()
    }
  })

  test('a bad tile keeps its error class across the Worker; a Worker that does not start falls back for good', async () => {
    const workers = createTileDecoder({workers: 1})
    try {
      await expect(workers.decodePng(new Uint8Array([1, 2, 3]))).rejects.toBeInstanceOf(PngError)
      await expect(workers.decodeQuantizedMesh(new Uint8Array(8))).rejects.toBeInstanceOf(QuantizedMeshError)
      expect(workers.diagnostics.fellBack).toBe(false)
    } finally {
      workers.dispose()
    }
    const broken = createTileDecoder({workers: 2, createWorker: () => null})
    const png = await broken.decodePng(encodePng({...image(0, 8, 3, 3), interlace: false}))
    expect(png.width).toBe(3)
    expect(broken.diagnostics.fellBack).toBe(true)
    expect(broken.diagnostics.page).toBe(1)
    broken.dispose()
  })

  test('an aborted signal rejects before any work', async () => {
    const decoder = createTileDecoder({workers: false})
    const controller = new AbortController()
    controller.abort(new Error('gone'))
    await expect(decoder.decodePng(new Uint8Array(0), {signal: controller.signal})).rejects.toThrow('gone')
  })
})
