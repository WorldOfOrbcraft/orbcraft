import {describe, expect, test} from 'bun:test'
import {inspectTetraExperiment} from '../../src/agent/tetra'

const run = (input: unknown = {}) => (inspectTetraExperiment(input) as any).tetra

describe('agent tetra experiment', () => {
  test('returns deterministic JSON with the offline default and illustrative parameters', () => {
    const result = run()
    expect(result).toEqual(run({profile: 'offline'}))
    expect(result).toEqual(JSON.parse(JSON.stringify(result)))
    expect(result.material.preset).toBe('illustrative-porous-rock')
    expect(result.material.skeleton.density).toBeCloseTo(result.initial.massKg, 8)
    expect(result.material.pores.volume).toBe(1 / result.mesh.elements)
    expect(result.initial.volumeM3).toBeCloseTo(1, 12)
    expect(result.final.timeS).toBeCloseTo(result.durationS, 14)
  })

  test('tensile damage releases faces while preserving mass, kinetic energy and momentum', () => {
    const split = run()
    const joined = run({releaseFaces: false})
    expect(joined.final.failedElements).toBeGreaterThan(0)
    expect(split.final.failedElements).toBe(joined.final.failedElements)
    expect(split.final.maxOpeningM).toBe(joined.final.maxOpeningM)
    expect(split.final.minRetention).toBe(0)
    expect(joined.release.faces).toBe(0)
    expect(split.release.faces).toBeGreaterThan(0)
    expect(split.final.nodes).toBe(joined.final.nodes + split.release.addedNodes)
    expect(split.release.addedNodes).toBeGreaterThan(0)
    expect(split.release.massChangeKg).toBeCloseTo(0, 8)
    expect(split.release.kineticChangeJ).toBeCloseTo(0, 7)
    for (const component of [...split.release.momentumChangeKgMs, ...split.release.angularMomentumChangeKgM2S])
      expect(component).toBeCloseTo(0, 7)
  })

  test('compression changes stress and drives compaction with bounded realtime work', () => {
    const options = {loading: 'compression', speedMs: 60, durationS: 8e-5}
    const offline = run(options)
    const realtime = run({...options, profile: 'realtime'})
    for (const result of [offline, realtime]) {
      expect(result.final.meanAxialStressPa).toBeLessThan(0)
      expect(result.final.minDistension).toBeLessThan(result.initial.minDistension)
      expect(result.final.compactionJ).toBeGreaterThan(0)
      expect(result.energy.compactionWorkJ).toBe(result.final.compactionJ)
      expect(result.release.faces).toBe(0)
      expect(result.integration.steps).toBeLessThanOrEqual(result.integration.maxSteps)
    }
    expect(realtime.integration.steps).toBeLessThan(offline.integration.steps)
    expect(realtime.final.meanAxialStressPa / offline.final.meanAxialStressPa).toBeCloseTo(1, 2)
  })

  test('a zero-speed control stays at rest through the maximum duration', () => {
    for (const profile of ['offline', 'realtime']) {
      const result = run({speedMs: 0, durationS: 2e-4, profile})
      expect(result.final).toEqual({...result.initial, timeS: result.final.timeS})
      expect(result.final.timeS).toBeCloseTo(2e-4, 14)
      expect(result.energy.kineticElasticPlasticChangeJ).toBe(0)
      expect(result.integration.steps).toBeLessThanOrEqual(result.integration.maxSteps)
    }
  })

  test('rejects unknown fields, wrong types and out-of-budget inputs', () => {
    for (const input of [null, [], new Date(), {extra: true}, {profile: 'fast'}, {profile: null},
      {loading: 'bend'}, {loading: null}, {speedMs: -1}, {speedMs: 61}, {speedMs: '50'},
      {speedMs: NaN}, {durationS: Infinity}, {durationS: 0}, {durationS: .001}, {releaseFaces: 1}]) {
      expect(() => run(input)).toThrow(expect.objectContaining({code: 'invalid_input'}))
    }
  })
})
