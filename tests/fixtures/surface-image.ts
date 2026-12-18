// Page for tests/browser/surface-image.spec.ts: a PlanetObject with a measured whole-globe image, lighting off.
import * as THREE from 'three'
import {PlanetObject} from '../../src/three/PlanetObject'
import type {SurfaceImageSource} from '../../src/three/surfaceImage'
import type {SurfaceImageKind, SurfaceImagePage, SurfaceImageUploads} from './surface-image-types'

const size = 65, centre = (size - 1) / 2
const canvasOf = (width: number, height: number, paint: (x: number, y: number) => [number, number, number]) => {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height
  const context = canvas.getContext('2d')!, data = context.createImageData(width, height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.data.set([...paint(x, y), 255], (y * width + x) * 4)
  context.putImageData(data, 0, 0)
  return {canvas, data}
}
// Red counts columns from the west edge, green rows from the north edge: any flip or shift shows.
const gradient = canvasOf(256, 128, (x, y) => [x, 2 * y, 255 - x])
// Red within 48 columns of the antimeridian, blue elsewhere: a seam that picks the smallest mip turns blue.
const seam = canvasOf(512, 256, x => x < 48 || x >= 464 ? [255, 0, 0] : [0, 0, 255]).canvas
// Green within 16 rows (22.5°) of the north pole, magenta of the south pole, grey between.
const pole = canvasOf(512, 256, (_, y) => y < 16 ? [0, 255, 0] : y >= 240 ? [255, 0, 255] : [128, 128, 128]).canvas

const renderer = new THREE.WebGLRenderer({preserveDrawingBuffer: true})
renderer.setSize(size, size, false)
document.body.append(renderer.domElement)
const gl = renderer.getContext() as WebGL2RenderingContext
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(10, 1, .1, 10)
camera.position.set(0, 0, 3); camera.lookAt(0, 0, 0)
const planet = new PlanetObject({id: 'probe', name: 'probe', radiusM: 6371008.8, coordinates: 'body-fixed-east-north-degrees'})
planet.setStyle(0, 0, false)
scene.add(planet)

// A control that samples the same texture with plain texture2D (hardware derivatives, no seam handling).
const naive = new THREE.ShaderMaterial({uniforms: {map: {value: null}}, vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `uniform sampler2D map;varying vec3 d;void main(){vec3 n=normalize(d);
  vec2 uv=vec2(atan(n.x,n.z)/6.283185307179586+.5,.5-asin(clamp(n.y,-1.,1.))/3.141592653589793);
  gl_FragColor=texture2D(map,uv);
  #include <colorspace_fragment>
  }`})
const naiveMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 64), naive), naiveScene = new THREE.Scene()
naiveScene.add(naiveMesh)

const counts = {texImage: 0, texSubImage: 0, texStorage: 0, mipmaps: 0}
const wrap = <K extends 'texImage2D' | 'texSubImage2D' | 'texStorage2D' | 'generateMipmap'>(name: K, key: keyof typeof counts) => {
  const original = gl[name] as (...args: unknown[]) => unknown
  ;(gl as unknown as Record<string, unknown>)[name] = function (this: WebGL2RenderingContext, ...args: unknown[]) {counts[key]++; return original.apply(this, args)}
}
wrap('texImage2D', 'texImage'); wrap('texSubImage2D', 'texSubImage'); wrap('texStorage2D', 'texStorage'); wrap('generateMipmap', 'mipmaps')
const snapshot = (): SurfaceImageUploads => ({...counts, textures: renderer.info.memory.textures})
const reset = () => {for (const key of Object.keys(counts) as (keyof typeof counts)[]) counts[key] = 0}

const pixel = new Uint8Array(4)
const face = (object: THREE.Object3D, lon: number, lat: number) => object.rotation.set(lat * Math.PI / 180, -lon * Math.PI / 180, 0)
const read = (x: number, y: number) => {gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); return [...pixel]}
const draw = (lon: number, lat: number) => {face(planet, lon, lat); renderer.render(scene, camera); return read(centre, centre)}

async function source(kind: SurfaceImageKind): Promise<SurfaceImageSource> {
  if (kind === 'canvas') return gradient.canvas
  if (kind === 'bitmap') return createImageBitmap(gradient.canvas, {premultiplyAlpha: 'none', colorSpaceConversion: 'none'})
  const image = new Image(); image.src = gradient.canvas.toDataURL('image/png'); await image.decode(); return image
}

window.surfaceImage = {
  photometry() {
    const white=canvasOf(128,64,()=>[255,255,255]).canvas
    planet.setSurfaceImage(white).setPhotometry('solar')
    planet.setStyle(0,0,true)
    function sun(x:number,z:number) {
      planet.setLightDirection(new THREE.Vector3(x,0,z))
      return draw(0,0)[0]
    }
    const full=sun(0,1),half=sun(Math.sqrt(3),1),night=sun(0,-1)
    sun(1,0)
    const scan=Array.from({length:size},(_,x)=>read(x,centre)[0])
    planet.setStyle(0,0,false)
    const unlit=sun(0,-1)
    // A symmetric synthetic eastward ramp. Directional relief shading must survive an opaque image.
    const width=129,height=65
    const values=Float32Array.from({length:width*height},(_,i)=>Math.min(6,Math.max(-6,i%width-64))*48000)
    planet.setTerrain({width,height,values,bounds:[-180,-90,180,90]})
    planet.setStyle(0,1,true)
    const uphill=sun(1,0),reverse=sun(-1,0)
    planet.setTerrain()
    planet.setPhotometry('map')
    const mapNight=sun(0,-1)
    planet.setStyle(0,0,false)
    return {full,half,night,unlit,mapNight,scan,uphill,reverse}
  },
  async probe(kind, points) {
    planet.setSurfaceImage(await source(kind))
    const {width, height} = gradient.data
    return points.map(([lon, lat]) => {
      // The image byte under the point: pixel centres at −180 + (x + ½)·360/W and 90 − (y + ½)·180/H.
      const x = Math.min(width - 1, Math.floor((lon + 180) / 360 * width)), y = Math.min(height - 1, Math.floor((90 - lat) / 180 * height))
      const at = (y * width + x) * 4
      return {lon, lat, gpu: draw(lon, lat), expected: [...gradient.data.data.slice(at, at + 4)]}
    })
  },
  block(name, lon, lat, radius, useNaive = false) {
    const image = name === 'seam' ? seam : pole
    planet.setSurfaceImage(image)
    if (useNaive) {
      naive.uniforms.map.value = planet.surface.material.uniforms.surfaceImage.value
      face(naiveMesh, lon, lat); renderer.render(naiveScene, camera)
    } else draw(lon, lat)
    const pixels: number[][] = []
    for (let y = -radius; y <= radius; y++) for (let x = -radius; x <= radius; x++) pixels.push(read(centre + x, centre + y))
    return pixels
  },
  uploads(frames) {
    planet.setSurfaceImage(gradient.canvas)
    reset()
    for (let i = 0; i < frames; i++) draw(i * 7, i * 3)
    return snapshot()
  },
  lifecycle() {
    planet.setSurfaceImage(null); draw(0, 0)
    const base = renderer.info.memory.textures
    planet.setSurfaceImage(gradient.canvas); draw(0, 0); const set = renderer.info.memory.textures - base
    planet.setSurfaceImage(seam); draw(0, 0); const replaced = renderer.info.memory.textures - base
    planet.setSurfaceImage(null); draw(0, 0); const cleared = renderer.info.memory.textures - base
    planet.setSurfaceImage(gradient.canvas); draw(0, 0); const reset = renderer.info.memory.textures - base
    // A throwaway planet with an image releases its texture on dispose.
    const other = new PlanetObject(planet.planet).setSurfaceImage(pole)
    other.setStyle(0, 0, false); scene.add(other); renderer.render(scene, camera); scene.remove(other)
    const withOther = renderer.info.memory.textures
    other.dispose()
    return {set, replaced, cleared, reset, disposed: withOther - renderer.info.memory.textures}
  },
  async contextLoss(lon, lat) {
    planet.setSurfaceImage(gradient.canvas)
    const before = draw(lon, lat)
    const lose = gl.getExtension('WEBGL_lose_context')!
    const lost = new Promise(resolve => renderer.domElement.addEventListener('webglcontextlost', resolve, {once: true}))
    const timeout = (stage: string) => new Promise((_, reject) => setTimeout(() => reject(Error(`no ${stage} event`)), 5000))
    lose.loseContext(); await Promise.race([lost, timeout('webglcontextlost')])
    // The browser allows the restore once the event has been dispatched, not in the microtask after its listener.
    await new Promise(resolve => setTimeout(resolve, 0))
    const restored = new Promise(resolve => renderer.domElement.addEventListener('webglcontextrestored', resolve, {once: true}))
    lose.restoreContext(); await Promise.race([restored, timeout('webglcontextrestored')])
    reset()
    const after = draw(lon, lat)
    return {before, after, uploads: snapshot()}
  },
} satisfies SurfaceImagePage
document.getElementById('host')!.textContent = 'ready'
