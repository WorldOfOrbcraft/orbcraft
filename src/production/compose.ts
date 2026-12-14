import type {Production} from './scene'
import {createRenderer, starfield} from './render'

export interface Placement {
  scene: Production
  /** Centre as a fraction of the frame width and height, 0..1 from the top-left. */
  x: number
  y: number
  /** Diameter as a fraction of the shorter frame edge. */
  fill: number
  frame?: number
  /** Illustrative atmosphere halo (sRGB 0xRRGGBB); not derived from any atmospheric model. */
  atmosphere?: {color: number, thickness?: number, strength?: number}
  /** Illustrative cloud veil, deterministic per seed; not weather or climate data. */
  clouds?: {seed?: number, cover?: number, opacity?: number}
}
export interface CompositionOptions {width: number, height: number, background?: 'space' | 'transparent', seed?: number}

/**
 * Lay several planets out in one frame, back to front in array order. Each planet renders through the
 * CPU renderer on a transparent square; halos and clouds are screen-space illustrative overlays and are
 * reported as such in `illustrative`.
 */
export function compose(placements: readonly Placement[], {width, height, background = 'space', seed = 0}: CompositionOptions) {
  if (![width,height].every(v => Number.isInteger(v) && v > 0 && v <= 4096)) throw RangeError('Invalid frame dimensions')
  const out = background === 'space' ? starfield(width,height,seed) : new Uint8ClampedArray(width*height*4)
  const illustrative: string[] = []
  for (const [index, p] of placements.entries()) {
    if (![p.x,p.y,p.fill].every(Number.isFinite) || p.fill <= 0 || p.fill > 4) throw RangeError('Invalid placement '+index)
    const diameter = Math.max(2,Math.round(p.fill*Math.min(width,height)/2)*2)
    const halo = p.atmosphere ? Math.ceil(diameter*(p.atmosphere.thickness ?? .06)) : 0
    const size = Math.min(4096,diameter+2*halo+(diameter+2*halo)%2)
    const fill = diameter/size
    const scene = {...p.scene, settings: {...p.scene.settings, background: 'transparent' as const, path: undefined, camera: undefined, fill}}
    const tile = createRenderer(scene,size,size).render(p.frame ?? 0)
    const cx = p.x*width, cy = p.y*height, r = diameter/2
    if (p.clouds) { veil(tile,size,r,p.clouds); illustrative.push(`clouds:${index}`) }
    if (p.atmosphere) { glow(tile,size,r,halo,p.atmosphere); illustrative.push(`atmosphere:${index}`) }
    const left = Math.round(cx-size/2), top = Math.round(cy-size/2)
    for (let y = Math.max(0,-top); y < size && top+y < height; y++) for (let x = Math.max(0,-left); x < size && left+x < width; x++) {
      const s = 4*(y*size+x), a = tile[s+3]
      if (!a) continue
      const d = 4*((top+y)*width+left+x), k = a/255, back = out[d+3]/255, alpha = k+back*(1-k)
      for (let c = 0; c < 3; c++) out[d+c] = Math.round((tile[s+c]*k+out[d+c]*back*(1-k))/alpha)
      out[d+3] = Math.round(alpha*255)
    }
  }
  return {width, height, pixels: out, illustrative}
}

function glow(tile: Uint8ClampedArray, size: number, r: number, halo: number, {color, strength = .8}: NonNullable<Placement['atmosphere']>) {
  const rgb = [color >> 16 & 255, color >> 8 & 255, color & 255], c = size/2
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x+.5-c,y+.5-c), p = 4*(y*size+x)
    let a: number
    if (d <= r) a = strength*.35*(d/r)**6
    else if (d <= r+halo) a = strength*(1-(d-r)/halo)**2
    else continue
    const base = tile[p+3]/255, alpha = a+base*(1-a)
    for (let k = 0; k < 3; k++) tile[p+k] = Math.round((rgb[k]*a+tile[p+k]*base*(1-a))/alpha)
    tile[p+3] = Math.round(alpha*255)
  }
}

function veil(tile: Uint8ClampedArray, size: number, r: number, {seed = 1, cover = .45, opacity = .85}: NonNullable<Placement['clouds']>) {
  const c = size/2, s = (seed >>> 0)%997
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x+.5-c)/r, v = (y+.5-c)/r, q = u*u+v*v
    if (q >= 1) continue
    const w = Math.sqrt(1-q)
    let f = 0, amp = .5, freq = 2.3
    for (let o = 0; o < 5; o++, amp *= .5, freq *= 2.03)
      f += amp*Math.sin(freq*u+s*.37+o)*Math.sin(freq*v*1.3+s*.11)*Math.sin(freq*w*.9+s*.53+2*o)
    const a = opacity*Math.min(1,Math.max(0,(f*.5+.5-(1-cover))*4))*Math.min(1,w*3)
    if (!a) continue
    const p = 4*(y*size+x)
    for (let k = 0; k < 3; k++) tile[p+k] = Math.round(tile[p+k]*(1-a)+246*a)
  }
}
