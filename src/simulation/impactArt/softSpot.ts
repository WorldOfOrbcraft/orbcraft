import {css, type RGB} from './palette'
import {spriteCanvas,type Surface} from './spriteCanvas'

// Canvas accelerated gradients can dither repeatedly in the same screen-space
// pattern. In low light, 40 additive passes can reveal an 8 px mesh. Bake
// once in the spot's own coordinates. Keep opacity continuous at draw time.
type Stop = readonly [number, RGB, number]
type Stops = readonly Stop[]
export type Spot = CanvasGradient | Surface
const SIDE = 112, BINS = 256, ENTRIES = 80
const cache = new WeakMap<CanvasRenderingContext2D,Map<string, Surface>>()
let radial: Uint8Array | undefined

function radii() {
  if (radial) return radial
  radial = new Uint8Array(SIDE*SIDE)
  for (let i=0;i<radial.length;i++) {
    const x = 2*((i%SIDE)+.5)/SIDE-1, y = 2*(Math.floor(i/SIDE)+.5)/SIDE-1
    radial[i] = Math.round(Math.min(1, Math.hypot(x,y))*(BINS-1))
  }
  return radial
}

function fill(surface:Surface,stops:Stops) {
  const c = surface.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  if (!c?.createImageData || !c.putImageData) return false
  const image = c.createImageData(SIDE,SIDE)
  const ramp = new Uint8ClampedArray(4*BINS)
  for (let i=0,j=1;i<BINS;i++) {
    const f = i/(BINS-1)
    while (j<stops.length-1 && f>stops[j][0]) j++
    const a=stops[j-1], b=stops[j], t=(f-a[0])/(b[0]-a[0])
    for(let k=0;k<3;k++) ramp[4*i+k]=(a[1][k]|0)*(1-t)+(b[1][k]|0)*t
    ramp[4*i+3]=255*((1-t)*a[2]+t*b[2])
  }
  const lut=new Uint32Array(ramp.buffer), pixels=new Uint32Array(image.data.buffer,image.data.byteOffset,SIDE*SIDE)
  const at=radii()
  for(let i=0;i<pixels.length;i++)pixels[i]=lut[at[i]]
  c.putImageData(image,0,0)
  return true
}

// Key only the normalised colour ramp. Reuse the same surface across
// changing sizes and exposure levels. 80 RGBA sprites occupy <4 MiB.
export function softSpot(ctx:CanvasRenderingContext2D, stops:Stops, radius=1, opacity=1):Spot {
  if (typeof ctx.drawImage==='function' && (typeof OffscreenCanvas==='function' || typeof document!=='undefined')) {
    let bank=cache.get(ctx)
    if(!bank){bank=new Map();cache.set(ctx,bank)}
    let key=''
    for(const [d,c,a] of stops)key+=d+':'+(c[0]|0)+','+(c[1]|0)+','+(c[2]|0)+','+a+'/'
    const hit=bank.get(key)
    if(hit){bank.delete(key);bank.set(key,hit);return hit}
    const surface=spriteCanvas(SIDE,SIDE)
    if(surface&&fill(surface,stops)){
      if(bank.size>=ENTRIES)bank.delete(bank.keys().next().value!)
      bank.set(key,surface)
      return surface
    }
  }
  const g=ctx.createRadialGradient(0,0,0,0,0,radius)
  for(const [d,c,a] of stops)g.addColorStop(d,css(c,a*opacity))
  return g
}
export function drawSpot(ctx:CanvasRenderingContext2D,g:Spot,r=1,opacity=1) {
  if ('width' in g) {
    const saved=ctx.globalAlpha
    ctx.globalAlpha=Math.min(1,Math.max(0,saved*opacity))
    ctx.drawImage(g,-r,-r,2*r,2*r)
    ctx.globalAlpha=saved
  } else {
    ctx.fillStyle=g
    ctx.fillRect(-r,-r,2*r,2*r)
  }
}
