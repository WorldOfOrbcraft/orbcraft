import {Box3, Group, Mesh} from 'three'
import {expect, it} from 'vitest'
import {stellarisClasses} from '../../src/worlds'
import {createStellarisGeometry} from '../../src/three/stellarisGeometry'

it('builds each non-spherical class at physical scale and releases shared geometry once', () => {
  const host = new Group()
  let count = 0
  for (const {recipe, seed} of stellarisClasses) {
    if (recipe.kind !== 'geometry') continue
    count++
    const body = createStellarisGeometry(recipe, seed, {preset: 'performance'})
    host.add(body)
    const bounds = new Box3().setFromObject(body)
    expect(bounds.max.distanceTo(bounds.min)).toBeGreaterThan(1000)
    const geometries = new Set(body.children.map(child => (child as Mesh).geometry))
    let released = 0
    for (const geometry of geometries) geometry.addEventListener('dispose', () => released++)
    body.dispose()
    expect(released).toBe(geometries.size)
    expect(host.children).toHaveLength(0)
  }
  expect(count).toBe(21)
})
