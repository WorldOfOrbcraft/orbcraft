import {describe, expect, test} from 'bun:test'
import {CoupledRadiationStage, combineRadiationStages, initializeRadiationCell, readRadiationCell, scaleRadiation} from '../../src/physics/relativity/coupledSpacetimeRadiation'
import {evaluateDynamicKerrRadiation} from '../../src/physics/relativity/dynamicMetricPhysics'
import {createDynamicMetricSample, type DynamicMetricSample} from '../../src/physics/relativity/dynamicMetricTypes'
import type {RadM1Closure, RadM1Conserved} from '../../src/physics/relativity/radM1Types'
import {createSpacetimeGrid} from '../../src/physics/relativity/spacetimeInitialData'

const keys = ['eK', 'fx', 'fy', 'fz'] as const
const axes = [0, 1, 2] as const
const grid = createSpacetimeGrid({nx: 8, ny: 9, nz: 10})

function setMetric(g: DynamicMetricSample, index: number, changed: boolean) {
  const x = (1 + index % 19) / 40 + (changed ? 0.1 : 0)
  Object.assign(g, {
    alpha: 0.94 + x, beta1: x, beta2: -x / 2, beta3: x / 3,
    g11: 1 + x, g12: x / 3, g13: -x / 4, g22: 1.2, g23: x / 5, g33: 0.85,
    dtAlpha: -x / 2, dtBeta1: x / 11, dtBeta2: x / 7, dtBeta3: -x / 5,
    dtG11: x, dtG12: -x / 2, dtG13: x / 3, dtG22: -x / 4, dtG23: x / 5, dtG33: -x / 6,
  })
  for (const derivatives of [g.dAlpha, g.dBeta, g.dGamma]) {
    for (let i = 0; i < derivatives.length; i++) derivatives[i] = x / (i + 10) - 0.025
  }
}

function checkedStage(closure: RadM1Closure, changed: boolean, scratch: DynamicMetricSample) {
  const stage = new CoupledRadiationStage(grid, closure)
  const q: RadM1Conserved[] = []
  const cells = Array.from({length: grid.totalPoints}, (_, p) => {
    setMetric(scratch, p, changed)
    const metric = p < 2 ? createDynamicMetricSample() : scratch
    const E = 0.9 + (p % 23) / 50 + (changed ? 0.2 : 0)
    const momentsIn = p < 2
      ? {E, fx: p === 0 ? E : E * (1 - Number.EPSILON), fy: 0, fz: 0}
      : {E, fx: E * Math.sin(p) / 3, fy: -E / 4, fz: E * Math.cos(p) / 7}
    const state = initializeRadiationCell(momentsIn, metric)
    q.push(state)
    const {volume, conserved, moments} = readRadiationCell(state, metric)
    const evaluation = evaluateDynamicKerrRadiation(conserved, metric, closure)
    expect(stage.sample(p, state, metric)).toStrictEqual(moments)
    expect(stage.rhs[p]).toStrictEqual(scaleRadiation(evaluation.source, volume))
    return {volume, evaluation}
  })
  const rhs = cells.map(({volume, evaluation}) => scaleRadiation(evaluation.source, volume))
  const {nx, ny, nz, dx, dy, dz} = grid
  const widths = [dx, dy, dz] as const
  let rate = 0
  const work = rhs.reduce((sum, point) => sum + point.eK, 0) * dx * dy * dz
  for (const axis of axes) {
    const stride = [1, nx, nx * ny][axis]!
    const count = [nx, ny, nz][axis]!
    const invDx = 1 / widths[axis]
    rate += Math.max(...cells.map(({evaluation}) => evaluation.speeds[axis])) / widths[axis]
    for (let p = 0; p < q.length; p++) {
      const neighbor = Math.floor(p / stride) % count === count - 1 ? p - (count - 1) * stride : p + stride
      const left = cells[p]!, right = cells[neighbor]!
      const speed = Math.max(left.evaluation.speeds[axis], right.evaluation.speeds[axis])
      for (const key of keys) {
        const transfer = 0.5 * (left.volume * left.evaluation.fluxes[axis][key] + right.volume * right.evaluation.fluxes[axis][key]
          - speed * (q[neighbor]![key] - q[p]![key])) * invDx
        rhs[p]![key] -= transfer
        rhs[neighbor]![key] += transfer
      }
    }
  }
  stage.addPeriodicFluxes(q)
  expect(stage.rhs).toStrictEqual(rhs)
  expect(stage.courantRate).toBe(rate)
  expect(stage.metricWork).toBe(work)
  return {stage, q, rhs}
}

describe('coupled grey M1 stage', () => {
  test.each(['levermore', 'minerbo', 'eddington'] as const)('%s matches pointwise evaluation and periodic RK updates', closure => {
    const scratch = createDynamicMetricSample()
    const before = checkedStage(closure, false, scratch)
    const after = checkedStage(closure, true, scratch)
    const dt = 0.01
    const weights = [0.25, 0.75]
    const result = combineRadiationStages(before.q, [before.stage, after.stage], weights, dt)
    const expected = before.q.map((q, p) => {
      const next = {...q}
      for (const key of keys) {
        next[key] += (weights[0]! * dt) * before.rhs[p]![key]
        next[key] += (weights[1]! * dt) * after.rhs[p]![key]
      }
      return next
    })
    expect(result).toStrictEqual(expected)
  })

  test('preserves exact streaming and rejects invalid states without recording work', () => {
    const g = createDynamicMetricSample()
    g.dtG11 = 0.19
    g.dtG12 = 0.11
    const stage = new CoupledRadiationStage(grid, 'levermore')
    const beam = {eK: 1.25, fx: 1.25, fy: 0, fz: 0}
    const invalid = {...beam, fx: beam.eK * (1 + Number.EPSILON)}
    expect(() => stage.sample(0, invalid, g)).toThrow('Coupled radiation requires finite E > 0 and |F| <= E')
    g.dGamma[17] = NaN
    expect(() => stage.sample(0, beam, g)).toThrow(RangeError)
    g.dGamma[17] = 0
    g.dtG33 = Infinity
    expect(() => stage.sample(0, beam, g)).toThrow('Invalid DynamicMetricSample for radiation evaluation')
    expect(stage.rhs[0]).toBeUndefined()
    expect(stage.metricWork).toBe(0)
    expect(stage.courantRate).toBe(0)
    g.dtG33 = 0
    const result = evaluateDynamicKerrRadiation(beam, g)
    expect(stage.sample(0, beam, g)).toStrictEqual({E: beam.eK, fx: beam.fx, fy: 0, fz: 0})
    expect(stage.rhs[0]).toStrictEqual(result.source)
  })
})
