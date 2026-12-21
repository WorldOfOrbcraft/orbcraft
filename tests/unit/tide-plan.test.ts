import {expect, test} from 'bun:test'
import {compileEquilibriumTideField, prepareEquilibriumTideFrame, type TideDirection} from '../../src/physics/tide'
import {equilibriumTideM} from '../../src/simulation/gravity'

test('reuses spatial normalization across changing source counts, positions, masses and order', () => {
  const radius = 6.371e6, gravity = 9.81
  const normals: TideDirection[] = [[0, -0, 1], [-1, 0, -0], [Number.MIN_VALUE, 0, 0]]
  for (let i = 0; i < 257; i++) normals.push([Math.cos(i), Math.sin(i), Math.sin(i * .17) * .1])
  const plan = compileEquilibriumTideField(radius, gravity, normals)
  const out = new Float64Array(plan.siteCount)
  expect(out.length).toBe(normals.length)
  for (let t = 0; t < 12; t++) {
    const moon = {mu: 4.9e12 + t, positionM: [3.8e8 * Math.cos(t), 3.8e8 * Math.sin(t), t * 1e7] as const}
    const star = {mu: 1.327e20, positionM: [1.5e11, t * 1e9, -1.1e10] as const}
    const sources = t % 3 === 0 ? [moon, star] : t % 3 === 1 ? [star, moon] : [moon]
    expect(plan.evaluate(sources, out)).toBe(out)
    const sample = prepareEquilibriumTideFrame(radius, gravity, sources)
    for (let i = 0; i < normals.length; i++) {
      const expected = equilibriumTideM(radius, gravity, normals[i], sources)
      expect(Object.is(out[i], expected)).toBe(true)
      expect(Object.is(sample(normals[i]), expected)).toBe(true)
    }
  }
  expect(plan.evaluate([], out)).toEqual(new Float64Array(normals.length))
  expect(prepareEquilibriumTideFrame(radius, gravity, [])([1, 0, 0])).toBe(0)
})

test('site plans and source frames snapshot only their respective inputs', () => {
  const normal: [number, number, number] = [1, 0, 0]
  const source = {mu: 1000, positionM: [10, 0, 0] as [number, number, number]}
  const plan = compileEquilibriumTideField(1, 1, [normal])
  const sample = prepareEquilibriumTideFrame(1, 1, [source])
  const first = plan.evaluate([source])
  const originalSiteHeight = equilibriumTideM(1, 1, normal, [source])
  normal[0] = 0
  normal[1] = 1
  const changedSiteHeight = equilibriumTideM(1, 1, normal, [source])
  source.positionM[0] = 20
  expect(first[0]).toBe(originalSiteHeight)
  expect(sample(normal)).toBe(changedSiteHeight)
  expect(plan.evaluate([source])[0]).toBe(equilibriumTideM(1, 1, [1, 0, 0], [source]))
  expect(first[0]).toBe(originalSiteHeight)
})

test('keeps scalar floating-point operation order even when amplitude overflows', () => {
  const radius = .5, gravity = 1e-300
  const sources = [{mu: 1e100, positionM: [1.2, 0, 0] as const}]
  const normals = [[1, 0, 0], [0, 0, 1], [1, 1, 1]] as const
  const field = compileEquilibriumTideField(radius, gravity, normals).evaluate(sources)
  expect(field[0]).toBe(Infinity)
  expect(field[1]).toBe(-Infinity)
  const sample = prepareEquilibriumTideFrame(radius, gravity, sources)
  for (let i = 0; i < normals.length; i++) {
    const expected = equilibriumTideM(radius, gravity, normals[i], sources)
    expect(Object.is(field[i], expected)).toBe(true)
    expect(Object.is(sample(normals[i]), expected)).toBe(true)
  }
})

test('rejects invalid geometry and source frames before writing to an output buffer', () => {
  const validNormal = [1, 0, 0] as const
  expect(() => compileEquilibriumTideField(0, 1, [validNormal])).toThrow(RangeError)
  expect(() => compileEquilibriumTideField(1, 1, [[0, 0, 0]])).toThrow(RangeError)
  expect(() => prepareEquilibriumTideFrame(1, Infinity, [])).toThrow(RangeError)
  expect(() => prepareEquilibriumTideFrame(1, 1, [])([NaN, 1, 0])).toThrow(RangeError)
  const plan = compileEquilibriumTideField(1, 1, [validNormal])
  expect(() => plan.evaluate([], new Float64Array(2))).toThrow(RangeError)
  expect(() => plan.evaluate([], new Float32Array(1) as unknown as Float64Array)).toThrow(RangeError)
  expect(() => prepareEquilibriumTideFrame(1, 1, [{mu: -1, positionM: [2, 0, 0]}])).toThrow(RangeError)
  const out = new Float64Array([42])
  expect(() => plan.evaluate([{mu: 1, positionM: [2, 0, 0]}, {mu: 1, positionM: [1, 0, 0]}], out)).toThrow(RangeError)
  expect(out[0]).toBe(42)
  expect(compileEquilibriumTideField(1, 1, []).evaluate([])).toEqual(new Float64Array())
})
