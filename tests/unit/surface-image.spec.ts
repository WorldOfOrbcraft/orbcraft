// Measured whole-globe image on the Three surface (docs/surface-image.md): contract without a GPU.
// Pixels, uploads, seams, poles and context loss are checked in tests/browser/surface-image.spec.ts.
import {test} from 'bun:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import {createSurfaceMaterial} from '../../src/three/material.ts'
import {PlanetObject} from '../../src/three/PlanetObject.ts'
import {checkSurfaceImage, surfaceImageTexture, type SurfaceImageSource} from '../../src/three/surfaceImage.ts'

// Stand-ins with the sizes a browser reports: elements by natural size, canvases and bitmaps by width/height.
const canvas = (width: number, height: number) => ({width, height}) as unknown as SurfaceImageSource
const element = (naturalWidth: number, naturalHeight: number) => ({naturalWidth, naturalHeight, width: 1, height: 1}) as unknown as SurfaceImageSource
const body = {id: 'e', name: 'e', radiusM: 6371008.8, coordinates: 'body-fixed-east-north-degrees' as const}

test('only decoded 2:1 sources are accepted, by natural size for elements', () => {
  assert.deepEqual(checkSurfaceImage(canvas(512, 256)), [512, 256])
  assert.deepEqual(checkSurfaceImage(element(4096, 2048)), [4096, 2048])
  assert.throws(() => checkSurfaceImage(element(0, 0)), /decoded/)
  assert.throws(() => checkSurfaceImage(canvas(0, 0)), /decoded/)
  assert.throws(() => checkSurfaceImage(canvas(512, 512)), /2:1/)
  assert.throws(() => checkSurfaceImage(canvas(513, 256)), /2:1/)
})

test('the texture is sRGB, unflipped for every source, repeats in longitude and clamps in latitude', () => {
  const source = canvas(64, 32), texture = surfaceImageTexture(source)
  try {
    assert.equal(texture.image, source)
    assert.equal(texture.flipY, false)
    assert.equal(texture.colorSpace, THREE.SRGBColorSpace)
    assert.equal(texture.wrapS, THREE.RepeatWrapping)
    assert.equal(texture.wrapT, THREE.ClampToEdgeWrapping)
    assert.equal(texture.minFilter, THREE.LinearMipmapLinearFilter)
    assert.equal(texture.generateMipmaps, true)
    assert.equal(texture.premultiplyAlpha, false)
    assert.equal(texture.version, 1)
  } finally {texture.dispose()}
})

test('set, same source, replace, clear and dispose each release exactly the previous texture', () => {
  const surface = createSurfaceMaterial(), uniforms = surface.material.uniforms, placeholder = uniforms.surfaceImage.value
  const disposed: THREE.Texture[] = []
  const watch = () => {const texture = uniforms.surfaceImage.value as THREE.Texture; texture.addEventListener('dispose', () => disposed.push(texture)); return texture}
  assert.equal(uniforms.hasSurfaceImage.value, 0); assert.equal(surface.image, null)
  const a = canvas(8, 4), b = element(16, 8)
  surface.setImage(a)
  const first = watch()
  assert.equal(uniforms.hasSurfaceImage.value, 1); assert.equal(surface.image, a); assert.notEqual(first, placeholder)
  surface.setImage(a)
  assert.equal(uniforms.surfaceImage.value, first, 'the same source keeps its texture (no new upload)')
  assert.deepEqual(disposed, [])
  // A rejected source leaves the current image in place.
  assert.throws(() => surface.setImage(canvas(8, 8)), /2:1/)
  assert.equal(uniforms.surfaceImage.value, first)
  surface.setImage(b)
  const second = watch()
  assert.deepEqual(disposed, [first]); assert.equal(surface.image, b)
  surface.setImage(null)
  assert.deepEqual(disposed, [first, second])
  assert.equal(uniforms.surfaceImage.value, placeholder); assert.equal(uniforms.hasSurfaceImage.value, 0); assert.equal(surface.image, null)
  surface.setImage(a)
  const third = watch()
  surface.dispose()
  assert.deepEqual(disposed, [first, second, third])
})

test('PlanetObject.setSurfaceImage chains, keeps the terrain and lighting uniforms and is released on dispose', () => {
  const planet = new PlanetObject(body), uniforms = planet.surface.material.uniforms, source = canvas(32, 16)
  const grid = {width: 2, height: 2, values: new Float32Array([0, 100, 200, 300]), bounds: [-180, -90, 180, 90] as [number, number, number, number]}
  planet.setTerrain(grid); planet.setStyle(0, 3, true)
  assert.equal(planet.setSurfaceImage(source), planet)
  assert.equal(planet.surfaceImage, source)
  assert.equal(uniforms.hasTerrain.value, 1); assert.equal(uniforms.exaggeration.value, 3); assert.equal(uniforms.lighting.value, 1)
  // The image composes between terrain colours and surface layers, before lighting.
  const shader = planet.surface.material.fragmentShader
  const at = (pattern: string) => {const i = shader.indexOf(pattern); assert.ok(i >= 0, pattern); return i}
  assert.ok(at('color=mix(baseColor,sRGBTransferEOTF') < at('color=mix(color,measured.rgb,measured.a)'))
  assert.ok(at('color=mix(color,measured.rgb,measured.a)') < at('if(hasLayers>0.)'))
  assert.ok(at('if(hasLayers>0.)') < at('if(lighting>0.)'))
  assert.match(shader, /textureGrad\(surfaceImage/)
  const texture = uniforms.surfaceImage.value as THREE.Texture
  let released = false
  texture.addEventListener('dispose', () => {released = true})
  assert.equal(planet.setSurfaceImage(null).surfaceImage, null)
  assert.ok(released)
  planet.setSurfaceImage(source)
  const again = uniforms.surfaceImage.value as THREE.Texture
  let releasedAgain = false
  again.addEventListener('dispose', () => {releasedAgain = true})
  planet.dispose()
  assert.ok(releasedAgain)
})

test('independent cloud map has its own upload, presence flag and disposal',()=>{
  const planet=new PlanetObject(body), u=planet.surface.material.uniforms
  const ground=canvas(32,16), clouds=canvas(64,32)
  planet.setSurfaceImage(ground).setCloudImage(clouds)
  const source=u.surfaceImage.value, overlay=u.cloudImage.value as THREE.Texture
  assert.equal(planet.cloudImage,clouds)
  assert.equal(planet.surfaceImage,ground)
  assert.equal(u.hasCloudImage.value,1)
  assert.notEqual(source,overlay)
  let releases=0
  overlay.addEventListener('dispose',()=>releases++)
  planet.setCloudImage(clouds)
  assert.equal(u.cloudImage.value,overlay)
  assert.throws(()=>planet.setCloudImage(canvas(8,8)))
  assert.equal(releases,0)
  planet.setCloudImage(null)
  assert.equal(u.hasCloudImage.value,0)
  assert.equal(releases,1)
  assert.equal(u.surfaceImage.value,source)
  planet.setCloudImage(clouds)
  ;(u.cloudImage.value as THREE.Texture).addEventListener('dispose',()=>releases++)
  planet.dispose()
  assert.equal(releases,2)
})
