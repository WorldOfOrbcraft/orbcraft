import {describe, expect, test} from 'bun:test'
import {inspectShock} from '../../src/agent/shock'
import {SHOCK_TUBE_BENCHMARKS} from '../../src/physics/impact/shockTube'

describe('agent shock benchmarks', () => {
  test('reports bounded numerical and exact SI profiles', () => {
    const {shock} = inspectShock({benchmark: 'sod', cells: 64, fields: true}) as any
    expect(shock.ok).toBe(true)
    expect(shock.timeS).toBe(shock.targetTimeS)
    expect(shock.fields.x).toHaveLength(64)
    expect(shock.fields.numeric.density).toHaveLength(64)
    expect(shock.fields.exact.density).toHaveLength(64)
    expect(shock.diagnostics.errors.density.relativeL1).toBeLessThan(.1)
    expect(Math.abs(shock.diagnostics.conservationError.mass)).toBeLessThan(1e-10)
    expect(JSON.parse(JSON.stringify(shock)).fields.numeric.density).toEqual(shock.fields.numeric.density)
  })

  test('runs all benchmarks with bounded realtime work', () => {
    for (const {id} of SHOCK_TUBE_BENCHMARKS) {
      const {shock} = inspectShock({benchmark: id, profile: 'realtime'}) as any
      expect(shock.ok).toBe(true)
      expect(shock.steps).toBeLessThanOrEqual(shock.maxSteps)
      expect(shock.cells).toBe(96)
      expect(shock.fields).toBeUndefined()
    }
  })

  test('rejects malformed input and limits', () => {
    for (const input of [null, {}, {benchmark: 'nope'}, {benchmark: 'sod', cells: 15},
      {benchmark: 'sod', cells: 513}, {benchmark: 'sod', cells: 16.5}, {benchmark: 'sod', cells: null},
      {benchmark: 'sod', fields: 1}, {benchmark: 'sod', profile: 'fast'}, {benchmark: 'sod', extra: true}])
      expect(() => inspectShock(input)).toThrow()
  })
})
