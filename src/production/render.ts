import {compiler} from '../native/compute'
import binary from '../native/rasterBinary'
import type {Production} from './scene'
import {shotAt} from './timeline'
import {rigConstantFill} from './camera'

interface RasterModule extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  allocate(width: number, height: number, vertices: number, indices: number): void
  positions(): number
  normals(): number
  colors(): number
  indices(): number
  render(a:number,b:number,c:number,d:number,radius:number,scale:number,seed:number,background:number): number
}
const instantiate = compiler<RasterModule>(binary)

/** One renderer per clip. Scratch buffers stay private; render() always returns an owned frame. */
export function createRenderer(scene: Production, width = scene.settings.width, height = scene.settings.height) {
  const keys = scene.settings.path, rig = scene.settings.rig
  return makeRenderer(scene,width,height,rig ? rigConstantFill(rig) : !keys || keys.every(key => key.fill === keys[0].fill))
}

function makeRenderer(scene: Production, width: number, height: number, cacheSky: boolean) {
  const {settings: r, mesh: {positions: p, colors, normals, indices}} = scene
  if (![width,height].every(v => Number.isInteger(v) && v > 0 && v <= 4096)) throw RangeError('Invalid frame dimensions')
  const size = width*height*4
  if (p.length%3 || p.length > 900000 || normals.length !== p.length || colors.length !== p.length ||
      indices.length%3 || indices.length > 1800000) throw RangeError('Invalid surface buffers')
  const wasm = instantiate()
  wasm.allocate(width,height,p.length/3,indices.length)
  const memory = wasm.memory.buffer
  new Float32Array(memory,wasm.positions(),p.length).set(p)
  new Float32Array(memory,wasm.normals(),normals.length).set(normals)
  new Uint8Array(memory,wasm.colors(),colors.length).set(colors)
  new Uint32Array(memory,wasm.indices(),indices.length).set(indices)
  function renderInto(out: Uint8ClampedArray, frame = 0) {
    if (out.length !== size) throw RangeError('Invalid target length')
    const shot = shotAt(r,frame,scene.plugins)
    const lon = shot.longitude*Math.PI/180, lat = shot.latitude*Math.PI/180
    const a = Math.cos(lon), b = Math.sin(lon), c = Math.cos(lat), d = Math.sin(lat)
    const radius = Math.min(width,height)*shot.fill/2, scale = radius/scene.extentM
    const ptr = wasm.render(a,b,c,d,radius,scale,r.seed,r.background === 'transparent' ? 0 : cacheSky ? 2 : 1)
    out.set(new Uint8ClampedArray(wasm.memory.buffer,ptr,size))
    return out
  }
  function render(frame = 0) {
    const pixels = new Uint8ClampedArray(size)
    renderInto(pixels,frame)
    return pixels
  }
  return {render,renderInto,width,height}
}

export function render(scene: Production, frame = 0, width = scene.settings.width, height = scene.settings.height) {
  return makeRenderer(scene,width,height,false).render(frame)
}

export function quad(scene: Production, size = 384) {
  if (!Number.isInteger(size) || size < 16 || size > 2048) throw RangeError('Invalid tile size')
  const shot = shotAt(scene.settings,0,scene.plugins)
  const sheet = new Uint8ClampedArray(size*size*16)
  for (const [index, [heading, latitude]] of [[0,0],[90,0],[180,0],[0,90]].entries()) {
    const settings = {...scene.settings, path: undefined, camera: undefined, fill: shot.fill, longitude: shot.longitude+heading, latitude}
    const tile = render({...scene,settings},0,size,size)
    for (let y = 0; y < size; y++) sheet.set(tile.subarray(y*size*4,(y+1)*size*4), ((index>>1)*size*2+2*y+index%2)*size*4)
  }
  return sheet
}

/** The renderer's star field without a planet halo, for composed scenes. Same hash as every frame. */
export function starfield(width: number, height: number, seed: number) {
  if (![width,height].every(v => Number.isInteger(v) && v > 0 && v <= 4096)) throw RangeError('Invalid frame dimensions')
  const wasm = instantiate()
  wasm.allocate(width,height,0,0)
  const ptr = wasm.render(1,0,1,0,1e-9,0,seed >>> 0,1)
  return new Uint8ClampedArray(wasm.memory.buffer,ptr,width*height*4).slice()
}
