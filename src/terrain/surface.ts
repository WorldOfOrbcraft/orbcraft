import {arena} from '../native/compute'
import binary from '../native/surfaceBinary'
const composite=/* @__PURE__ */ arena(binary)
let compositeUnavailable=false
import type {ImageryGrid, SurfaceLayer} from '../core/scene'
import {createProjection} from '../core/projection'
import {defaultRasterCache, visitProjectedPixels} from './projectedPixels'
import {sampleElevation} from '../core/elevationGrid'
import type {TerrainFrame} from './render'
function color(hex: string): number[] {const value = hex.replace('#', ''); const s = value.length === 3 ? value.split('').map(c => c + c).join('') : value; return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16))}
function compositeImagery(output: Uint8ClampedArray, offset: number, grid: ImageryGrid, longitude: number, latitude: number, opacity: number) {
  const [west, south, east, north] = grid.bounds
  const lon = longitude >= west && longitude <= east ? longitude : longitude + 360 * Math.round(((west + east) / 2 - longitude) / 360)
  if (lon < west || lon > east || latitude < south || latitude > north) return
  const x = (lon - west) / (east - west) * (grid.width - 1), y = (north - latitude) / (north - south) * (grid.height - 1)
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, grid.width - 1), y1 = Math.min(y0 + 1, grid.height - 1)
  const tx = x - x0, ty = y - y0
  const a = (y0 * grid.width + x0) * 4, b = (y0 * grid.width + x1) * 4
  const c = (y1 * grid.width + x0) * 4, d = (y1 * grid.width + x1) * 4
  const rgba = grid.rgba, factor = Math.min(1, opacity) / 255
  const wa = (1 - tx) * (1 - ty) * rgba[a + 3] * factor, wb = tx * (1 - ty) * rgba[b + 3] * factor
  const wc = (1 - tx) * ty * rgba[c + 3] * factor, wd = tx * ty * rgba[d + 3] * factor
  const alpha = wa + wb + wc + wd
  if (!alpha) return
  const background = output[offset + 3] / 255 * (1 - alpha), total = alpha + background
  for (let channel = 0; channel < 3; channel++) {
    output[offset + channel] = (rgba[a + channel] * wa + rgba[b + channel] * wb + rgba[c + channel] * wc + rgba[d + channel] * wd + output[offset + channel] * background) / total
  }
  output[offset + 3] = total * 255
}
export function surfacePainter(layers: readonly SurfaceLayer[]) {
  const prepared = layers.filter(layer => layer.opacity > 0).map(layer => ({
    layer,
    palette: layer.kind === 'scalar' ? layer.palette.map(color) : [],
    colors: layer.kind === 'classes' ? new Map(Object.entries(layer.colors).map(([id, hex]) => [Number(id), color(hex)])) : null,
  }))
  return (result: Uint8ClampedArray, offset: number, p: [number, number]) => {
    for (const {layer, palette, colors} of prepared) {
      if (layer.kind === 'imagery') {
        compositeImagery(result, offset, layer.grid, p[0], p[1], layer.opacity)
        continue
      }
      let value = sampleElevation(layer.grid, p[0], p[1], layer.kind === 'classes' ? 'nearest' : 'bilinear')
      if (value === null) continue
      let a: number[], b: number[], fraction = 0
      if (colors) {
        const rgb = colors.get(Math.round(value))
        if (!rgb) continue
        a = b = rgb
      } else if (layer.kind === 'scalar') {
        if (layer.blend && layer.blend.mix > 0) {
          const next = sampleElevation(layer.blend.grid, p[0], p[1])
          if (next === null) continue
          value += (next - value) * layer.blend.mix
        }
        const t = Math.max(0, Math.min(1, (value - layer.domain[0]) / (layer.domain[1] - layer.domain[0]))) * (palette.length - 1)
        const index = Math.floor(t)
        a = palette[index]; b = palette[Math.min(index + 1, palette.length - 1)]; fraction = t - index
      } else continue
      for (let c = 0; c < 3; c++) result[offset + c] = result[offset + c] * (1 - layer.opacity) + (a[c] + (b[c] - a[c]) * fraction) * layer.opacity
      result[offset + 3] = 255
    }
  }
}

export function paintSurfaceLayers(rgba: Uint8ClampedArray, layers: readonly SurfaceLayer[], frame: TerrainFrame): Uint8ClampedArray {
  const result = rgba.slice(), projection = createProjection(frame.projection, frame.camera, frame.viewport)
  const surface=surfaceBatch(result,layers)
  const paint=surface.paint
  const cache=defaultRasterCache(frame.projection)
  const key=cache && JSON.stringify([frame.camera.latitude,frame.camera.longitude,frame.camera.zoom])
  visitProjectedPixels(projection, frame.projection, frame, (offset,p)=>paint(result,offset,p),cache,key)
  surface.finish()
  return result
}

// Keep arbitrary projection callbacks in the host. Upload each raster only
// once per frame, falling back to streaming for oversized source images.
export function surfaceBatch(result:Uint8ClampedArray,layers:readonly SurfaceLayer[]){
  const size=result.length>>>2
  const fields:ArrayLike<number>[]=[]
  const fallback=()=>({paint:surfacePainter(layers),finish(){}})
  if(new Uint8Array(new Uint32Array([1]).buffer)[0]!==1 || result.byteOffset%4 || size>4000000) return fallback()
  for(const layer of layers){
    if(!(layer.opacity>0)) continue
    const blend=layer.kind==='scalar' && layer.blend && layer.blend.mix>0?layer.blend:undefined
    const palette=layer.kind==='scalar'?layer.palette.flatMap(color):layer.kind==='classes'?
      Object.entries(layer.colors).flatMap(([id,hex])=>[Number(id),...color(hex)]):[]
    if(layer.kind==='scalar'&&!palette.length || palette.length>1024) return fallback()
    fields.push([layer.kind==='scalar'?0:layer.kind==='classes'?1:2,layer.opacity,
      ...(layer.kind==='scalar'?layer.domain:[0,0]),blend?.mix??0,palette.length],palette)
    for(const grid of blend?[layer.grid,blend.grid]:[layer.grid]){
      if('rgba' in grid && grid.rgba.byteOffset%4) return fallback()
      const values='rgba' in grid?new Uint32Array(grid.rgba.buffer,grid.rgba.byteOffset,grid.rgba.length/4):grid.values
      if(!Number.isInteger(grid.width)||!Number.isInteger(grid.height)||grid.width<1||grid.height<1||
        values.length!==grid.width*grid.height||grid.bounds.length!==4) return fallback()
      fields.push([grid.width,grid.height,...grid.bounds,'noData' in grid?grid.noData??NaN:NaN],values)
    }
  }
  const length=fields.reduce((n,f)=>n+f.length,0)
  if(length>Math.min(16000000,Math.max(65536,size*32))) return fallback()
  // The coordinates go straight into the kernel's input arena (room for every pixel), the pixels and layers after
  // them once the count is known, and the result is read in place (0.29): no staging array and no output copy.
  // 0.30: the kernel is built with WebAssembly SIMD (native/build.ts). Where the realm cannot compile it (no
  // WebAssembly, or no SIMD) the streaming TypeScript painter paints, and the compile is not tried again.
  if(compositeUnavailable) return fallback()
  let session:ReturnType<typeof composite>
  try {session=composite(1+3*size+length)} catch {compositeUnavailable=true;return fallback()}
  const data=session.data,offsets=takeOffsets(size)
  let count=0
  return {
    paint(_:Uint8ClampedArray,offset:number,p:[number,number]){
      data[1+2*count]=p[0];data[2+2*count]=p[1];offsets[count++]=offset>>>2
    },
    finish(){
      if(!count||!length){session.release();keepOffsets(offsets);return}
      const pixels=new Uint32Array(result.buffer,result.byteOffset,size)
      data[0]=count
      let at=1+2*count
      for(let i=0;i<count;i++) data[at++]=pixels[offsets[i]]
      for(const f of fields){data.set(f,at);at+=f.length}
      session.run(0,at,values=>{for(let i=0;i<count;i++) pixels[offsets[i]]=values[i]})
      keepOffsets(offsets)
    }
  }
}

// One pixel-offset array kept between frames (4 bytes per pixel of the largest frame); a batch open at the same time
// takes its own.
let spareOffsets:Uint32Array|undefined
function takeOffsets(size:number){
  const spare=spareOffsets
  spareOffsets=undefined
  return spare && spare.length>=size?spare:new Uint32Array(size)
}
function keepOffsets(offsets:Uint32Array){if(!spareOffsets||spareOffsets.length<offsets.length) spareOffsets=offsets}
