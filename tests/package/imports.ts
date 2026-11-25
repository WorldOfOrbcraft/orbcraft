export * as core from '@dajiaohuang/orbcraft'
export * as react from '@dajiaohuang/orbcraft/react'
export * as terrain from '@dajiaohuang/orbcraft/terrain'
export * as three from '@dajiaohuang/orbcraft/three'
export * as data from '@dajiaohuang/orbcraft/data'
export * as editor from '@dajiaohuang/orbcraft/editor'
export * as simulation from '@dajiaohuang/orbcraft/simulation'
export * as worlds from '@dajiaohuang/orbcraft/worlds'
export * as integrations from '@dajiaohuang/orbcraft/integrations'
export * as adapters from '@dajiaohuang/orbcraft/adapters'
export * as procedural from '@dajiaohuang/orbcraft/procedural'

import {bakeGasPlanet, createGasPlanet, createGasRenderer, type GasSettings} from '@dajiaohuang/orbcraft/procedural'
import type {PerspectiveCamera, Scene, WebGLRenderer} from 'three'

export async function useGasPlanet(scene: Scene, renderer: WebGLRenderer, camera: PerspectiveCamera) {
  const settings: GasSettings = {preset: 'ringed', params: {gasColorBelt: [0.2, 0.4, 0.6], gasRingsEnabled: true}}
  const live = createGasPlanet(settings)
  const pass = createGasRenderer(renderer, {scissor: false})
  scene.add(live)
  await pass.prepare(scene, camera, {bake: false})
  pass.render(live, camera, {delta: 0.1})
  pass.release(live)
  live.removeFromParent()
  live.dispose()
  const baked = await bakeGasPlanet(renderer, settings, 'performance', {rings: true})
  scene.add(baked)
  baked.removeFromParent()
  baked.dispose()
  pass.dispose()
}
