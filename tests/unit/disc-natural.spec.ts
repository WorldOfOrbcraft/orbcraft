import {expect, test} from 'bun:test'
import {naturalFragment} from '../../src/gpu/discs/natural'
import {bakeFragment, discFragment} from '../../src/gpu/discs/shaders'

const digest = (source: string) => new Bun.CryptoHasher('sha256').update(source).digest('hex').slice(0, 16)

test('the default disc and bake shaders are unchanged by the natural material', () => {
  // Shared perspective rays, simulation-timed 3D fracture, analytic image gradients and shoreline response are intentional here,
  // and the fracture's second end and tidal shell point (0.30, docs/render-0300.md §1; one end and a sphere by default).
  expect(digest(discFragment(false))).toBe('c7c8c468f79f5186')
  expect(digest(discFragment(true))).toBe('b7781b694b74baed')
  expect(digest(bakeFragment)).toBe('750cdab5faacdab6')
  for (const source of [discFragment(false), discFragment(true)]) {
    expect(source).not.toContain('uEmissive')
    expect(source).not.toContain('naturalMaterial')
  }
})

test('natural shaders share the stroke composite and declare the emitter switch', () => {
  const plain = naturalFragment(false)
  const strokes = naturalFragment(true)
  expect(plain).toContain('uniform float uEmissive;')
  expect(plain).not.toContain('#define DISC_STROKES')
  expect(strokes).toContain('#define DISC_STROKES 1')
  expect(strokes).toContain('applyStrokes(n, layer, strokeMaterial, slope);')
  // Painted ground shows through clouds.
  expect(strokes).toContain('cloud *= 1.0 - .7 * layer.a;')
  // Same uniforms as the default program, so one upload path serves both.
  for (const name of ['uDisc', 'uState', 'uColor', 'uAccent', 'uShadow', 'uLight', 'uOptions', 'uBiome']) {
    expect(plain).toContain(name)
  }
})
