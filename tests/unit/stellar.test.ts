import {Group, Mesh, MeshBasicMaterial, Raycaster, ShaderMaterial, SphereGeometry, Vector3} from 'three'
import {expect, it} from 'vitest'
import {createStellarObject} from '../../src/three/stellar'
import {stellarisClasses} from '../../src/worlds/stellaris/catalog'

it('builds and disposes each stellar recipe at unit photosphere radius', () => {
  const host = new Group()
  for (const {recipe, seed} of stellarisClasses) {
    if (recipe.kind !== 'stellar') continue
    const body = createStellarObject(recipe, seed, {preset: 'performance'})
    host.add(body)
    const surface = body.getObjectByName('photosphere') as Mesh<SphereGeometry>
    expect(surface.geometry.parameters.radius).toBe(1)
    expect(surface.geometry.parameters.widthSegments).toBe(64)
    expect(surface.material).toBeInstanceOf(recipe.appearance === 'black-hole' ? MeshBasicMaterial : ShaderMaterial)
    expect(body.getObjectByName('corona')).toBeDefined()
    const meshes = body.children as Mesh<SphereGeometry, ShaderMaterial>[]
    const resources = new Set(meshes.flatMap(object => [object.geometry, object.material]))
    let disposed = 0
    for (const resource of resources) resource.addEventListener('dispose', () => disposed++)
    body.dispose()
    body.dispose()
    expect(disposed).toBe(resources.size)
    expect(host.children).toHaveLength(0)
    expect(body.children).toHaveLength(0)
  }
})

it('scales detail with quality and limits raycasting to the photosphere', () => {
  const recipe = {kind: 'stellar', appearance: 'pulsar', color: '#70bfff'} as const
  const low = createStellarObject(recipe, 9, {preset: 'performance'})
  const high = createStellarObject(recipe, 9, {preset: 'quality'})
  const surface = high.getObjectByName('photosphere') as Mesh<SphereGeometry, ShaderMaterial>
  const lowSurface = low.getObjectByName('photosphere') as Mesh<SphereGeometry, ShaderMaterial>
  expect(surface.geometry.parameters.widthSegments).toBe(256)
  expect(surface.material.uniforms.phase.value).toBe(lowSurface.material.uniforms.phase.value)
  expect(high.children.filter(object => object.name === 'polar beam')).toHaveLength(2)
  high.updateMatrixWorld()
  const ray = new Raycaster(new Vector3(.13, .11, 5), new Vector3(0, 0, -1))
  expect(ray.intersectObject(high).map(hit => hit.object)).toEqual([surface])
  low.dispose()
  high.dispose()
})
