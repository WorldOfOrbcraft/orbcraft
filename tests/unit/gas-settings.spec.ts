import {expect, test} from 'bun:test'
import {gasPresetDefaults, gasPresets, parseGasSettings, resolveGasSettings, serializeGasSettings} from '../../src/procedural/gasSettings'

test('resolves all five legacy presets and independent overrides', () => {
  for (const preset of gasPresets) {
    const resolved = resolveGasSettings({preset})
    expect(resolved.preset).toBe(preset)
    expect(resolved.time).toBe(0)
    expect(resolved.params.gasBandCount).toBeGreaterThan(0)
    expect(resolved.params.gasColorZone).toHaveLength(3)
  }
  expect(resolveGasSettings({preset: 'ringed'}).params.gasRingOuter).toBe(2.3)
  const input = {preset: 'toxic' as const, params: {gasColorZone: [0.1, 0.2, 0.3] as [number, number, number]}}
  const result = resolveGasSettings(input)
  result.params.gasColorZone[0] = 0.9
  expect(input.params.gasColorZone[0]).toBe(0.1)
  const patch = gasPresetDefaults('toxic')
  ;(patch.gasColorZone as [number, number, number])[0] = 0
  expect(gasPresetDefaults('toxic').gasColorZone).toEqual([0.78, 0.82, 0.48])
})

test('round trips legacy JSON and normalizes supported color representations', () => {
  const serialized = serializeGasSettings({preset: 'iceGiant', time: 3, params: {
    seed: -2, gasColorZone: '#abc', gasColorBelt: 0x123456,
    gasColorAccent: {r: 0.1, g: 0.2, b: 0.3}, gasColorStorm: [0.4, 0.5, 0.6],
  }})
  const parsed = parseGasSettings(serialized)
  expect(JSON.parse(serialized).version).toBe(1)
  expect(parsed.params).toEqual({seed: 4294967294, gasColorZone: [170 / 255, 187 / 255, 204 / 255],
    gasColorBelt: [18 / 255, 52 / 255, 86 / 255], gasColorAccent: [0.1, 0.2, 0.3], gasColorStorm: [0.4, 0.5, 0.6]})
  expect(parseGasSettings(JSON.stringify({version: 1, preset: 'gasGiant'}))).toEqual({preset: 'gasGiant', params: {}, time: 0})
})

test('rejects malformed settings, nonfinite numbers and colors outside sRGB', () => {
  for (const value of [
    {version: 2, preset: 'gasGiant'}, {version: 1, preset: 'bad'},
    {version: 1, preset: 'toxic', time: -1}, {version: 1, preset: 'toxic', params: {radius: 0}},
    {version: 1, preset: 'toxic', params: {gasColorZone: [1, -1, 0]}},
    {version: 1, preset: 'toxic', params: {unknown: 1}},
  ]) expect(() => parseGasSettings(JSON.stringify(value))).toThrow()
  expect(() => resolveGasSettings({preset: 'toxic', params: {gasWarp: Infinity}})).toThrow()
})
