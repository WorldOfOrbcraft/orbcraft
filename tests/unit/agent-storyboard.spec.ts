import {expect, test} from 'bun:test'
import {inflateSync} from 'node:zlib'
import {framePreview, shotSummary, storyboard} from '../../src/agent/storyboard'
import {prepare} from '../../src/production/scene'
import {render} from '../../src/production/render'

function decode(image: Uint8Array) {
  const png = Buffer.from(image)
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  expect([...png.subarray(24, 26)]).toEqual([8, 6])
  const chunks: Buffer[] = []
  for (let offset = 8; offset < png.length;) {
    const size = png.readUInt32BE(offset)
    if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT')
      chunks.push(png.subarray(offset + 8, offset + 8 + size))
    offset += size + 12
  }
  const rows = inflateSync(Buffer.concat(chunks))
  const stride = width * 4
  const pixels = new Uint8ClampedArray(stride * height)
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1)
    expect(rows[row]).toBe(1)
    for (let x = 0; x < stride; x++) {
      const previous = x >= 4 ? pixels[y * stride + x - 4] : 0
      pixels[y * stride + x] = (rows[row + 1 + x] + previous) & 255
    }
  }
  return {width, height, pixels}
}

test('reports the effective timeline and preserves exact path endpoints', () => {
  const scene = prepare({segments: 12, fps: 10, seconds: 1.24, path: [
    {at: 0, longitude: -90, latitude: 0, fill: 0.4, easing: 'smooth'},
    {at: 1, longitude: 90, latitude: 20, fill: 0.8},
  ]})
  const {samples, ...summary} = shotSummary(scene)
  expect(summary).toEqual({fps: 10, frames: 12, seconds: 1.2, width: 1280, height: 720, camera: 'path'})
  expect((samples as {frame: number}[]).map(sample => sample.frame)).toEqual([0, 2, 4, 7, 9, 11])
  expect(shotSummary(scene, 0).samples).toEqual([{frame: 0, timeSeconds: 0, longitude: -90, latitude: 0, fill: 0.4}])
  expect(shotSummary(scene, 11).samples).toEqual([{frame: 11, timeSeconds: 1.1, longitude: 90, latitude: 20, fill: 0.8}])
  for (const frame of [-1, 12, 0.5, NaN]) {
    expect(() => shotSummary(scene, frame)).toThrow(expect.objectContaining({code: 'invalid_input'}))
    expect(() => framePreview(scene, frame)).toThrow(expect.objectContaining({code: 'invalid_input'}))
  }
})

test('renders portrait tiles in timeline order with export-equivalent phase', () => {
  const scene = prepare({segments: 12, fps: 3, seconds: 1, width: 160, height: 320, background: 'transparent'})
  const sheet = decode(storyboard(scene))
  expect(shotSummary(scene, 2).samples).toEqual([{
    frame: 2, timeSeconds: 2 / 3, longitude: scene.settings.longitude + 240,
    latitude: scene.settings.latitude, fill: scene.settings.fill,
  }])
  expect([sheet.width, sheet.height]).toEqual([599, 394])
  for (let frame = 0; frame < 3; frame++) {
    const tile = new Uint8ClampedArray(197 * 394 * 4)
    for (let y = 0; y < 394; y++) {
      const offset = (y * sheet.width + frame * 201) * 4
      tile.set(sheet.pixels.subarray(offset, offset + 197 * 4), y * 197 * 4)
    }
    expect(Buffer.from(tile).equals(Buffer.from(render(scene, frame, 197, 394)))).toBe(true)
  }
  const preview = decode(framePreview(scene, 2))
  expect([preview.width, preview.height]).toEqual([128, 256])
  expect(Buffer.from(preview.pixels).equals(Buffer.from(render(scene, 2, 128, 256)))).toBe(true)
  expect(Buffer.from(preview.pixels).equals(Buffer.from(render(scene, 0, 128, 256)))).toBe(false)
})

test('renders a single landscape frame at the initial path key', () => {
  const scene = prepare({segments: 12, fps: 1, seconds: 0.1, width: 320, height: 160, path: [
    {at: 0, longitude: 10, latitude: 15, fill: 0.7},
    {at: 1, longitude: 60, latitude: 50, fill: 1},
  ]})
  expect(shotSummary(scene)).toMatchObject({frames: 1, seconds: 1,
    samples: [{frame: 0, longitude: 10, latitude: 15, fill: 0.7}]})
  const sheet = decode(storyboard(scene))
  expect([sheet.width, sheet.height]).toEqual([600, 300])
  expect(Buffer.from(sheet.pixels).equals(Buffer.from(render(scene, 0, 600, 300)))).toBe(true)
  const preview = decode(framePreview(scene, 0))
  expect([preview.width, preview.height]).toEqual([256, 128])
})
