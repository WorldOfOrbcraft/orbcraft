import {describe, expect, test} from 'bun:test'
import {readdirSync} from 'node:fs'
import {glslInverseIds, hasGlslInverse, loadGlslInverse} from '../../src/gpu/index.ts'

// The catalogue of GLSL inverses is one table in src/gpu/index.ts; every module of src/gpu/by-id is in it and nothing else.
describe('GLSL inverse catalogue', () => {
  const files = readdirSync(new URL('../../src/gpu/by-id', import.meta.url)).filter(f => f.endsWith('.ts')).map(f => f.slice(0, -3)).sort()
  test('lists exactly the modules of by-id', () => {
    expect([...glslInverseIds].sort() as string[]).toEqual(files)
  })
  test.each(files)('%s loads its own inverse', async id => {
    expect(hasGlslInverse(id as never)).toBe(true)
    expect((await loadGlslInverse(id as never))?.id).toBe(id as never)
  })
  test('unknown ids have none', async () => {
    expect(hasGlslInverse('toString' as never)).toBe(false)
    expect(await loadGlslInverse('bonne' as never)).toBeUndefined()
  })
})
