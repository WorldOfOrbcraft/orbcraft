import {expect, test} from 'bun:test'
import {DataTexture, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, WebGLRenderTarget, type WebGLRenderer} from 'three'
import {bakeGasPlanet, createGasPlanet, createGasRenderer, type GasPlanet} from '../../src/procedural'
import {resolveGasSettings} from '../../src/procedural/gasSettings'
import {renderGasSurface} from '../../src/procedural/gasSurface'

function rendererFixture(draw: (scene: Scene) => void = () => {}) {
  const original = new WebGLRenderTarget(16, 16)
  let binding = {target: original as WebGLRenderTarget | null, face: 2, mip: 1}
  const renderer = {
    autoClear: true,
    getRenderTarget: () => binding.target,
    getActiveCubeFace: () => binding.face,
    getActiveMipmapLevel: () => binding.mip,
    setRenderTarget(target: WebGLRenderTarget | null, face = 0, mip = 0) { binding = {target, face, mip} },
    render(scene: Scene) {
      expect(this.autoClear).toBe(false)
      draw(scene)
    },
    compileAsync: async (scene: Scene) => scene,
  }
  return {renderer: renderer as unknown as WebGLRenderer, getBinding: () => binding, original}
}

test('live gas pass preserves host transforms and target state', () => {
  const root = new Scene()
  const parent = new Group()
  parent.position.x = 2
  parent.scale.setScalar(2)
  root.add(parent)
  const planet = createGasPlanet({preset: 'ringed', params: {radius: 2}}, 'performance')
  parent.add(planet)
  const {renderer, original, getBinding} = rendererFixture(staging => {
    expect(staging.children[0].matrix.elements[12]).toBe(2)
    expect(staging.children[0].matrix.elements[0]).toBe(2)
    expect(staging.getObjectByName('GasPlanet_Rings')).toBeInstanceOf(Mesh)
    expect(staging.getObjectByName('GasPlanet_Atmosphere')).toBeInstanceOf(Mesh)
    expect(getBinding().target).toBeNull()
  })
  const gas = createGasRenderer(renderer)
  const camera = new PerspectiveCamera(45, 1, 0.1, 100)
  camera.position.z = 20
  gas.render(root, camera, {target: null, delta: 0.125})
  expect(gas.info.planets).toBe(1)
  expect(planet.time).toBe(0.125)
  expect(planet.parent).toBe(parent)
  expect(planet.children).toHaveLength(0)
  expect(getBinding()).toEqual({target: original, face: 2, mip: 1})
  expect(renderer.autoClear).toBe(true)
  parent.visible = false
  gas.render([planet], camera)
  expect(gas.info.planets).toBe(0)
  gas.render(planet, camera)
  expect(gas.info.planets).toBe(0)
  planet.dispose()
  gas.dispose()
  original.dispose()
})

test('live pass limits first paints, drains the queue, and reuses a paused texture', () => {
  const planets: GasPlanet[] = Array.from({length: 3}, () => createGasPlanet({preset: 'gasGiant'}, 'performance'))
  const versions = new Set<number>()
  const {renderer, original} = rendererFixture(scene => {
    scene.traverse(object => {
      if (object instanceof Mesh && object.name === 'GasPlanet_Surface') versions.add(object.material.uniforms.bands.value.version)
    })
  })
  const gas = createGasRenderer(renderer)
  const camera = new PerspectiveCamera()
  camera.position.z = 10
  gas.render(planets, camera)
  expect(gas.info.planets).toBe(2)
  expect(gas.pending).toBe(1)
  gas.render(planets, camera)
  expect(gas.info.planets).toBe(3)
  expect(gas.pending).toBe(0)
  gas.render(planets, camera)
  expect([...versions]).toEqual([1])
  for (const planet of planets) planet.dispose()
  gas.dispose()
  original.dispose()
})

test('CPU bake owns its north-up texture, optional layers, and disposal', async () => {
  const settings = {preset: 'ringed', time: 2, params: {radius: 4, seed: 123}} as const
  const live = createGasPlanet(settings)
  live.transition({gasRingOpacity: 0.4, gasColorZone: [0.2, 0.4, 0.6]}, {duration: 2})
  live.update(1)
  expect(live.get('gasRingOpacity')).toBeCloseTo(0.7)
  expect(live.transitioning).toHaveLength(2)
  live.update(1)
  expect(live.get('gasColorZone')).toEqual([0.2, 0.4, 0.6])
  expect(live.transitioning).toHaveLength(0)

  const {renderer, original} = rendererFixture(() => { throw new Error('CPU bake touched the host renderer') })
  const baked = await bakeGasPlanet(renderer, settings, 'performance', {textureSize: 32, rings: false})
  const sphere = baked.getObjectByName('GasPlanet_Surface') as Mesh
  expect(sphere.material).toBeInstanceOf(MeshStandardMaterial)
  const map = (sphere.material as MeshStandardMaterial).map!
  if (!(map instanceof DataTexture)) throw new Error('Expected CPU-baked data texture')
  const expected = renderGasSurface(resolveGasSettings(settings).params, settings.time, 32, 16)
  expect(map.image.data).toEqual(expected)
  expect(map.repeat.y).toBe(-1)
  expect(sphere.parent?.scale.x).toBe(4)
  expect(baked.getObjectByName('GasPlanet_Rings')).toBeUndefined()
  expect(baked.getObjectByName('GasPlanet_Atmosphere')).toBeDefined()
  let disposals = 0
  map.addEventListener('dispose', () => { disposals++ })
  live.dispose()
  expect(disposals).toBe(0)
  baked.dispose()
  baked.dispose()
  expect(disposals).toBe(1)
  original.dispose()
})
