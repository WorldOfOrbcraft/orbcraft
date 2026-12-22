import {expect, test} from 'bun:test'
import {gasFrame} from '../../src/agent/gasFrame'
import type {GasSurfaceParameters} from '../../src/procedural/gasSurface'

const params: GasSurfaceParameters = {
  seed: 0, radius: 1, gasBandCount: 5, gasContrast: 0, gasBandWarp: 0,
  gasWarp: 0, gasScale: 1, gasFlowSpeed: 0, gasPolarHaze: 0, gasLimb: 0,
  gasTilt: 26, gasStormsEnabled: false, gasGreatSpot: 0, gasStorms: 0, gasStormScale: 1,
  gasColorZone: [1, 1, 1], gasColorBelt: [1, 1, 1], gasColorAccent: [1, 1, 1],
  gasColorStorm: [1, 1, 1], gasColorPolar: [1, 1, 1], gasAtmoColor: [0, 0, 1],
  gasAtmoStrength: 0, gasAtmoHaze: 1, gasRingsEnabled: false, gasRingInner: 1.2,
  gasRingOuter: 2.2, gasRingOpacity: 1, gasRingColor: [1, 0, 0],
}

const texel = (frame: Uint8Array, width: number, x: number, y: number) => {
  const offset = (y * width + x) * 4
  return Array.from(frame.subarray(offset, offset + 4))
}

test('gas frame projects east to the right and north up, and filters across the date line', () => {
  const texture = Uint8Array.of(
    255,0,0,255, 255,0,0,255, 0,0,255,255, 0,0,255,255,
    255,255,0,255, 255,255,0,255, 0,255,255,255, 0,255,255,255,
  )
  const original = texture.slice()
  const frame = gasFrame(params, texture, 4, 65, 65, 0, 0)
  const [westRed, , westBlue] = texel(frame, 65, 18, 32)
  const [eastRed, , eastBlue] = texel(frame, 65, 46, 32)
  expect(westRed!).toBeGreaterThan(westBlue!)
  expect(eastBlue!).toBeGreaterThan(eastRed!)
  expect(texel(frame, 65, 32, 17)[1]!).toBeLessThan(texel(frame, 65, 32, 47)[1]!)

  const polar = gasFrame(params, texture, 4, 65, 65, 0, 90)
  expect(texel(polar, 65, 32, 32)[1]).toBe(0)
  const seam = gasFrame(params, texture, 4, 65, 65, 180, 0)
  expect(seam).toEqual(gasFrame(params, texture, 4, 65, 65, -180, 0))
  const [seamRed, , seamBlue, seamAlpha] = texel(seam, 65, 32, 32)
  expect(seamRed).toBe(seamBlue)
  expect(seamBlue!).toBeGreaterThan(100)
  expect(seamAlpha).toBe(255)
  expect(texture).toEqual(original)
})

test('gas frame preserves transparency and composites a lit atmosphere at the limb', () => {
  const white = Uint8Array.of(255, 255, 255, 255)
  const clear = gasFrame(params, white, 1, 101, 101, 0, 0)
  expect(texel(clear, 101, 0, 0)).toEqual([0, 0, 0, 0])
  expect(texel(clear, 101, 35, 50)[0]!).toBeGreaterThan(texel(clear, 101, 65, 50)[0]!)

  const limb = gasFrame({...params, gasLimb: 1}, white, 1, 101, 101, 0, 0)
  expect(texel(limb, 101, 12, 50)[0]!).toBeLessThan(texel(clear, 101, 12, 50)[0]!)
  const hazy = gasFrame({...params, gasAtmoStrength: 1}, white, 1, 101, 101, 0, 0)
  const [r, g, b, alpha] = texel(hazy, 101, 50, 95)
  expect([r, g, b]).toEqual([0, 0, 255])
  expect(alpha!).toBeGreaterThan(0)
  expect(alpha!).toBeLessThan(255)

  const translucent = Uint8Array.of(255, 0, 0, 0, 0, 0, 255, 128)
  const filtered = gasFrame(params, translucent, 2, 33, 33, 0, 0)
  expect(texel(filtered, 33, 16, 16)).toEqual([0, 0, texel(clear, 101, 50, 50)[0]!, 64])
})

test('gas rings cover the near side, pass behind the globe and retain the annulus hole', () => {
  const green = Uint8Array.of(0, 255, 0, 255)
  const ringed = {...params, gasRingsEnabled: true}
  const frame = gasFrame(ringed, green, 1, 121, 91, 0, 30)
  expect(texel(frame, 121, 60, 63)[0]!).toBeGreaterThan(0)
  expect(texel(frame, 121, 60, 27)[0]).toBe(0)
  expect(texel(frame, 121, 60, 27)[3]).toBe(255)
  expect(texel(frame, 121, 60, 45)[0]).toBe(0)
  expect(texel(frame, 121, 14, 45)[3]!).toBeGreaterThan(0)
  expect(texel(frame, 121, 14, 45)[3]!).toBeLessThan(255)

  const south = gasFrame(ringed, green, 1, 121, 91, 0, -30)
  expect(texel(south, 121, 60, 27)[0]!).toBeGreaterThan(0)
  expect(texel(south, 121, 60, 63)[0]).toBe(0)
  expect(gasFrame(ringed, green, 1, 121, 91, 0, 0)).toEqual(gasFrame(params, green, 1, 121, 91, 0, 0))
})

test('gas frame rejects invalid texture dimensions and viewing coordinates', () => {
  const texture = Uint8Array.of(0, 0, 0, 255)
  expect(() => gasFrame(params, texture, 2, 1, 1, 0, 0)).toThrow(RangeError)
  expect(() => gasFrame(params, texture, 1, 0, 1, 0, 0)).toThrow(RangeError)
  expect(() => gasFrame(params, texture, 1, 1, 1, 0, 91)).toThrow(RangeError)
})
