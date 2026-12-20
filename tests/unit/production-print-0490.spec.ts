import {expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {inflateSync} from 'node:zlib'
import {prepare} from '../../src/production'
import {applyPrintSafe, printSafeRgb, srgbIcc} from '../../src/production/color'
import {createPngWriter, pngWithMetadata} from '../../src/production/pngStream'
import {posterLayout, projectedRaster, writePoster, writePosterTiles} from '../../src/production/poster'

const scene = prepare({segments: 64, seed: 7})

/** Chunks of a PNG as [tag, data]. */
function chunks(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out: [string, Uint8Array][] = []
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at), tag = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    out.push([tag, bytes.subarray(at + 8, at + 8 + length)])
    at += 12 + length
  }
  return out
}
/** Decode an 8-bit RGB(A) PNG written with Sub filters. */
function decode(bytes: Uint8Array) {
  const list = chunks(bytes), head = new DataView(list[0][1].buffer, list[0][1].byteOffset)
  const width = head.getUint32(0), height = head.getUint32(4), channels = list[0][1][9] === 6 ? 4 : 3
  const raw = inflateSync(Buffer.concat(list.filter(([t]) => t === 'IDAT').map(([, d]) => d)))
  const stride = width*channels, out = new Uint8Array(height*stride)
  for (let y = 0; y < height; y++) {
    expect(raw[y*(stride + 1)]).toBe(1)
    for (let i = 0; i < stride; i++) out[y*stride + i] = (raw[y*(stride + 1) + 1 + i] + (i >= channels ? out[y*stride + i - channels] : 0)) & 255
  }
  return {width, height, channels, pixels: out}
}

test('poster layout follows ISO paper at the requested resolution', () => {
  expect(posterLayout({paper: 'a4', dpi: 300})).toMatchObject({width: 2480, height: 3508})
  expect(posterLayout({paper: 'a2', landscape: true, dpi: 300})).toMatchObject({width: 7016, height: 4961})
  expect(posterLayout({widthMm: 100, heightMm: 50, dpi: 254, bleedMm: 3})).toMatchObject({width: 1060, height: 560, bleedPx: 30})
  expect(() => posterLayout({paper: 'a4', dpi: 10})).toThrow('dpi')
})

test('a projected raster is the same painted whole or in bands', () => {
  const raster = projectedRaster(scene, 301, 157, {projection: 'natural-earth'})
  const whole = raster.rows(0, 157)
  const banded = new Uint8Array(whole.length)
  for (let y = 0; y < 157; y += 40) banded.set(raster.rows(y, Math.min(40, 157 - y)), y*301*3)
  expect(Buffer.from(banded).equals(Buffer.from(whole))).toBe(true)
  // Corners lie outside the map and keep the paper colour.
  expect([...whole.subarray(0, 3)]).toEqual([255, 255, 255])
  const ortho = projectedRaster(scene, 64, 64, {projection: 'orthographic', background: 'transparent'})
  const px = ortho.rows(0, 64)
  expect(ortho.channels).toBe(4)
  expect(px[3]).toBe(0)
  expect(px[(32*64 + 32)*4 + 3]).toBe(255)
})

test('streamed and in-memory PNGs hold the same pixels and print metadata', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbcraft-png-'))
  try {
    const width = 97, height = 61, pixels = new Uint8Array(width*height*3)
    for (let i = 0; i < pixels.length; i++) pixels[i] = (i*7919) & 255
    const writer = await createPngWriter(join(dir, 'a.png'), width, height, 3, {dpi: 300, colour: 'print-safe', text: {Software: 'Orbcraft'}})
    for (let y = 0; y < height; y += 10) await writer.write(pixels.subarray(y*width*3, Math.min(height, y + 10)*width*3))
    await writer.end()
    const streamed = new Uint8Array(readFileSync(join(dir, 'a.png')))
    const memory = pngWithMetadata(width, height, pixels, 3, {dpi: 300, colour: 'srgb'})
    expect(Buffer.from(decode(streamed).pixels).equals(Buffer.from(pixels))).toBe(true)
    expect(Buffer.from(decode(memory).pixels).equals(Buffer.from(pixels))).toBe(true)
    const tags = chunks(streamed).map(([t]) => t)
    expect(tags.slice(0, 3)).toEqual(['IHDR', 'iCCP', 'pHYs'])
    const phys = chunks(streamed).find(([t]) => t === 'pHYs')![1]
    expect(new DataView(phys.buffer, phys.byteOffset).getUint32(0)).toBe(11811) // 300 dpi
    expect(chunks(memory).map(([t]) => t)).toContain('sRGB')
    const short = await createPngWriter(join(dir, 'b.png'), 4, 4, 3)
    await short.write(new Uint8Array(4*3))
    await expect(short.end()).rejects.toThrow('1 of 4 rows')
  } finally { rmSync(dir, {recursive: true, force: true}) }
})

test('the sRGB ICC profile is a well-formed v2 display profile', () => {
  const icc = srgbIcc(), view = new DataView(icc.buffer, icc.byteOffset, icc.byteLength)
  expect(view.getUint32(0)).toBe(icc.length)
  expect(String.fromCharCode(...icc.subarray(12, 24))).toBe('mntrRGB XYZ ')
  expect(String.fromCharCode(...icc.subarray(36, 40))).toBe('acsp')
  expect(view.getUint32(68)/65536).toBeCloseTo(.9642, 4)
  const count = view.getUint32(128), tags = new Map<string, [number, number]>()
  for (let i = 0; i < count; i++) {
    const r = 132 + 12*i, offset = view.getUint32(r + 4), size = view.getUint32(r + 8)
    expect(offset % 4).toBe(0)
    expect(offset + size).toBeLessThanOrEqual(icc.length)
    tags.set(String.fromCharCode(...icc.subarray(r, r + 4)), [offset, size])
  }
  expect([...tags.keys()].sort()).toEqual(['bTRC', 'bXYZ', 'cprt', 'desc', 'gTRC', 'gXYZ', 'rTRC', 'rXYZ', 'wtpt'])
  // The tone curve: 1024 entries ending at 65535, mid grey matching the sRGB decode.
  const [trc] = tags.get('rTRC')!
  expect(view.getUint32(trc + 8)).toBe(1024)
  expect(view.getUint16(trc + 12 + 2*1023)).toBe(65535)
  expect(view.getUint16(trc + 12 + 2*511)/65535).toBeCloseTo(((511/1023 + .055)/1.055)**2.4, 4)
})

test('print-safe keeps white, lifts black and caps chroma', () => {
  expect(printSafeRgb(255, 255, 255)).toEqual([255, 255, 255])
  const black = printSafeRgb(0, 0, 0)
  expect(black[0]).toBe(black[1])
  expect(black[0]).toBeGreaterThan(20)
  // Pure sRGB blue has chroma ~ 134 in CIELAB; after the knee it is far less saturated.
  const blue = printSafeRgb(0, 0, 255)
  expect(blue[0] + blue[1]).toBeGreaterThan(40)
  const grey = applyPrintSafe(Uint8Array.of(128, 128, 128, 255), 4)
  expect(grey[0]).toBe(grey[2])
  expect(grey[3]).toBe(255)
  expect(() => applyPrintSafe(new Uint8Array(3), 3, {chromaMax: 10, chromaKnee: 20})).toThrow()
})

test('posters stream at print size and tiles reuse unchanged pieces', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbcraft-poster-'))
  try {
    const result = await writePoster(scene, join(dir, 'p.png'), {widthMm: 120, heightMm: 60, dpi: 200, band: 37, colour: 'print-safe'})
    expect(result).toMatchObject({width: 945, height: 472, dpi: 200, channels: 3})
    const decoded = decode(new Uint8Array(readFileSync(join(dir, 'p.png'))))
    expect(decoded.width).toBe(945)
    const again = await writePoster(scene, join(dir, 'q.png'), {widthMm: 120, heightMm: 60, dpi: 200, band: 256, colour: 'print-safe'})
    expect(again.input).toBe(result.input)
    expect(readFileSync(join(dir, 'q.png')).equals(readFileSync(join(dir, 'p.png')))).toBe(true)
    const options = {widthMm: 200, heightMm: 120, dpi: 130, tile: 512, overlap: 8}
    for (const name of ['t1', 't2', 't3']) mkdirSync(join(dir, name))
    const first = await writePosterTiles(scene, join(dir, 't1'), options)
    // 1024 × 614 pixels: two rows and two columns of 512-pixel tiles sharing 8 pixels on each inner edge.
    expect(first.tiles.length).toBe(4)
    expect(first.rendered).toBe(4)
    expect(first.tiles[1]).toMatchObject({x: 504, y: 0, width: 520, height: 520})
    expect(first.tiles[3]).toMatchObject({x: 504, y: 504, width: 520, height: 110})
    const second = await writePosterTiles(scene, join(dir, 't2'), options, {index: first, folder: join(dir, 't1')})
    expect(second).toMatchObject({rendered: 0, reused: 4})
    for (const name of readdirSync(join(dir, 't1', 'tiles')))
      expect(readFileSync(join(dir, 't2', 'tiles', name)).equals(readFileSync(join(dir, 't1', 'tiles', name)))).toBe(true)
    const moved = await writePosterTiles(scene, join(dir, 't3'), {...options, longitude: 40}, {index: first, folder: join(dir, 't1')})
    expect(moved.reused).toBe(0)
  } finally { rmSync(dir, {recursive: true, force: true}) }
})
