import {describe, expect, test} from 'bun:test'
import {renderGasSurface, type GasSurfaceParameters} from '../../src/procedural/gasSurface'

const params: GasSurfaceParameters = {
  seed: 7.25, radius: 1, gasBandCount: 18, gasContrast: 0.6,
  gasBandWarp: 0.5, gasWarp: 0.75, gasScale: 3, gasFlowSpeed: 1,
  gasPolarHaze: 0.55, gasLimb: 0.5, gasTilt: 8, gasStormsEnabled: true,
  gasGreatSpot: 0.65, gasStorms: 0.5, gasStormScale: 1,
  gasColorZone: [0.82, 0.74, 0.6], gasColorBelt: [0.56, 0.4, 0.29],
  gasColorAccent: [0.68, 0.38, 0.23], gasColorStorm: [0.7, 0.33, 0.2],
  gasColorPolar: [0.52, 0.53, 0.56], gasAtmoColor: [0.55, 0.68, 1],
  gasAtmoStrength: 0.15, gasAtmoHaze: 0.5, gasRingsEnabled: false,
  gasRingInner: 1.25, gasRingOuter: 2, gasRingOpacity: 0.7, gasRingColor: [1, 1, 1],
}

describe('native gas surface', () => {
  test('renders deterministic opaque RGBA into caller storage without altering the settings', () => {
    const input = structuredClone(params)
    const expected = renderGasSurface(input, 4, 48, 24)
    const buffer = new Uint8Array(expected.length + 10).fill(61)
    const view = buffer.subarray(5)
    expect(renderGasSurface(input, 4, 48, 24, view) === view).toBe(true)
    expect<Uint8Array>(view.subarray(0, expected.length)).toEqual(expected)
    expect(buffer.subarray(0, 5)).toEqual(new Uint8Array(5).fill(61))
    expect(view.subarray(expected.length)).toEqual(new Uint8Array(5).fill(61))
    expect(expected.every((value, index) => index % 4 !== 3 || value === 255)).toBe(true)
    expect(input).toEqual(params)
    expect(renderGasSurface({...input, seed: 7.5}, 4, 48, 24)).not.toEqual(expected)
  })

  test('animates the field and storms continuously, and supports frozen flow', () => {
    const frame = renderGasSurface(params, 0, 96, 48)
    const nearby = renderGasSurface(params, 0.01, 96, 48)
    expect(frame.every((value, index) => Math.abs(value - nearby[index]) <= 2)).toBe(true)
    expect(renderGasSurface(params, 12, 96, 48)).not.toEqual(frame)
    const frozen = {...params, gasFlowSpeed: 0}
    expect(renderGasSurface(frozen, 12, 96, 48)).toEqual(renderGasSurface(frozen, 0, 96, 48))
  })

  test('wraps texture and a great storm through the date line', () => {
    const width = 1024, height = 128
    // At this time the seeded southern storm intersects the −180°/+180° seam.
    const settings: GasSurfaceParameters = {...params, seed: 7.25, gasStorms: 0, gasGreatSpot: 1, gasColorStorm: [1, 0, 0]}
    const time = -193
    const frame = renderGasSurface(settings, time, width, height)
    const clear = renderGasSurface({...settings, gasStormsEnabled: false}, time, width, height)
    let stormAtSeam = false
    for (let y = 0; y < height; y++) {
      const left = y * width * 4
      const right = left + (width - 1) * 4
      for (let c = 0; c < 3; c++) expect(Math.abs(frame[left + c] - frame[right + c])).toBeLessThan(8)
      if (frame[left + 1] + 30 < clear[left + 1] && frame[right + 1] + 30 < clear[right + 1]) stormAtSeam = true
    }
    expect(stormAtSeam).toBe(true)
    expect(frame.subarray(0, width * height * 2)).toEqual(clear.subarray(0, width * height * 2))
  })

  test('applies polar haze and omits scene transforms from the albedo', () => {
    const settings: GasSurfaceParameters = {...params, gasStormsEnabled: false, gasPolarHaze: 1, gasColorPolar: [0, 0, 1]}
    const width = 40, height = 64
    const frame = renderGasSurface(settings, 0, width, height)
    const equator = width * (height / 2) * 4
    expect(frame[2]).toBeGreaterThan(225)
    expect(frame[frame.length - 2]).toBeGreaterThan(225)
    expect(frame[equator + 2]).toBeLessThan(160)
    expect(renderGasSurface({...settings, radius: 2, gasTilt: 90, gasLimb: 1, gasRingsEnabled: true}, 0, width, height)).toEqual(frame)
  })

  test('rejects invalid image requests and renders a one-pixel texture', () => {
    expect(() => renderGasSurface(params, 0, 0, 3)).toThrow(RangeError)
    expect(() => renderGasSurface(params, 0, 1, 1.5)).toThrow(RangeError)
    expect(() => renderGasSurface(params, NaN, 1, 1)).toThrow(RangeError)
    expect(() => renderGasSurface(params, 0, 1, 1, new Uint8Array(3))).toThrow(RangeError)
    expect(renderGasSurface(params, 0, 1, 1)[3]).toBe(255)
  })
})
