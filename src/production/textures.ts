import type {Production} from './scene'
import {vertexAt} from './topology'
import {builtinPlugins, isBuiltinPalette} from './plugins'
import {RAD} from '../core/angles'

/**
 * Texture bakes on the production grid and resampled to any size. The grid has `segments + 1`
 * columns (seam repeated) and `segments / 2 + 1` rows, north first, like `albedo` and `heightmap`.
 * Normal maps are tangent-space with tangent = east, bitangent = north, normal = outward radial.
 */

export interface Texture {width: number; height: number; pixels: Uint8ClampedArray}

function dims(scene: Production) {
  const n = scene.settings.segments
  return {n, width: n+1, height: n/2+1}
}

/** Tangent-space normals of the displaced mesh against the reference sphere. RGBA8, 128 is zero. */
export function normalMap(scene: Production): Texture {
  const {n, width, height} = dims(scene), {normals} = scene.mesh
  const pixels = new Uint8ClampedArray(width*height*4)
  for (let row = 0; row < height; row++) {
    const lat = (90-row*180/(n/2))*RAD, sl = Math.sin(lat), cl = Math.cos(lat)
    for (let col = 0; col < width; col++) {
      const lon = (col*360/n-180)*RAD, so = Math.sin(lon), co = Math.cos(lon)
      const v = 3*vertexAt(n,row,col), x = normals[v], y = normals[v+1], z = normals[v+2]
      // Body frame: x = cos(lat) sin(lon), y = sin(lat), z = cos(lat) cos(lon).
      const east = x*co - z*so
      const north = -x*sl*so + y*cl - z*sl*co
      const up = x*cl*so + y*sl + z*cl*co
      const p = 4*(row*width+col)
      pixels[p] = Math.round((east*.5+.5)*255)
      pixels[p+1] = Math.round((north*.5+.5)*255)
      pixels[p+2] = Math.round((up*.5+.5)*255)
      pixels[p+3] = 255
    }
  }
  return {width, height, pixels}
}

/**
 * glTF occlusion/roughness/metallic packing: R = ambient occlusion, G = roughness, B = metallic (0).
 * Occlusion is an illustrative concavity estimate from neighbouring grid heights, not a ray-traced bake.
 */
export function ormMap(scene: Production, strength = 1): Texture {
  if (!Number.isFinite(strength) || strength < 0) throw RangeError('Invalid occlusion strength')
  const {n, width, height} = dims(scene), {seaLevelM, radiusM, exaggeration} = scene.settings
  const heights = scene.elevations
  const material = scene.plugins?.get('material',scene.settings.palette) ??
    (isBuiltinPalette(scene.settings.palette) ? builtinPlugins.get('material',scene.settings.palette) : undefined)
  const rough = material?.roughness?.bind(material) ?? ((h: number) => h > 0 ? .84 : .18)
  const pixels = new Uint8ClampedArray(width*height*4)
  const relief = (row: number, col: number) => {
    const h = heights ? heights[vertexAt(n,row,((col%n)+n)%n)] : 0
    return Number.isFinite(h) ? exaggeration*Math.max(0,h-seaLevelM) : 0
  }
  const spacing = 2*Math.PI*radiusM/n
  for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
    const v = vertexAt(n,row,col), h = heights ? heights[v] : 0
    const above = Number.isFinite(h) ? h-seaLevelM : 0
    const centre = relief(row,col)
    const around = (relief(Math.max(0,row-1),col)+relief(Math.min(n/2,row+1),col)+relief(row,col-1)+relief(row,col+1))/4
    const concavity = Math.max(0,around-centre)/spacing
    const p = 4*(row*width+col)
    pixels[p] = Math.round(255*(1-Math.min(.75,strength*4*concavity)))
    pixels[p+1] = Math.round(255*Math.min(1,Math.max(0,rough(above))))
    pixels[p+2] = 0
    pixels[p+3] = 255
  }
  return {width, height, pixels}
}

/** Bilinear lookup on a grid texture at body-fixed degrees. Longitude wraps; latitude clamps. */
export function sampleGrid(texture: Texture, longitude: number, latitude: number, out: Float64Array | number[] = new Float64Array(4)) {
  const {width, height, pixels} = texture
  const n = width-1
  const x = (((longitude+180)%360+360)%360)/360*n
  const y = Math.min(height-1, Math.max(0, (90-latitude)/180*(height-1)))
  const x0 = Math.min(n-1, Math.floor(x)), y0 = Math.min(height-2, Math.floor(y))
  const fx = x-x0, fy = y-y0
  const a = 4*(y0*width+x0), b = a+4, c = a+4*width, d = c+4
  for (let k = 0; k < 4; k++)
    out[k] = (pixels[a+k]*(1-fx)+pixels[b+k]*fx)*(1-fy)+(pixels[c+k]*(1-fx)+pixels[d+k]*fx)*fy
  return out
}

/** Resample a grid texture to an equirectangular image whose pixel centres span the globe. */
export function equirect(texture: Texture, width: number, height: number): Texture {
  if (![width,height].every(v => Number.isInteger(v) && v > 0 && v <= 16384)) throw RangeError('Invalid map size')
  const pixels = new Uint8ClampedArray(width*height*4), sample = new Float64Array(4)
  for (let y = 0; y < height; y++) {
    const lat = 90-(y+.5)*180/height
    for (let x = 0; x < width; x++) {
      sampleGrid(texture,(x+.5)*360/width-180,lat,sample)
      const p = 4*(y*width+x)
      for (let k = 0; k < 4; k++) pixels[p+k] = Math.round(sample[k])
    }
  }
  return {width, height, pixels}
}

/** Face order +X, -X, +Y, -Y, +Z, -Z (KTX2 and glTF); Y is north, +Z is longitude zero. */
export const cubeFaces = ['+x','-x','+y','-y','+z','-z'] as const

/** Six square faces sampled from a grid texture, in {@link cubeFaces} order. */
export function cubemap(texture: Texture, size: number): Texture[] {
  if (!Number.isInteger(size) || size < 1 || size > 8192) throw RangeError('Invalid cube size')
  const sample = new Float64Array(4)
  return cubeFaces.map((_,face) => {
    const pixels = new Uint8ClampedArray(size*size*4)
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const s = 2*(i+.5)/size-1, t = 2*(j+.5)/size-1
      // OpenGL cube conventions: t grows downward on each face.
      const [x,y,z] = face === 0 ? [1,-t,-s] : face === 1 ? [-1,-t,s] : face === 2 ? [s,1,t] :
        face === 3 ? [s,-1,-t] : face === 4 ? [s,-t,1] : [-s,-t,-1]
      const lon = Math.atan2(x,z)/RAD, lat = Math.atan2(y,Math.hypot(x,z))/RAD
      sampleGrid(texture,lon,lat,sample)
      const p = 4*(j*size+i)
      for (let k = 0; k < 4; k++) pixels[p+k] = Math.round(sample[k])
    }
    return {width:size, height:size, pixels}
  })
}

/** Box-filtered mip chain down to 1×1, level 0 first. Inputs are not modified. */
export function mipChain(texture: Texture): Texture[] {
  const levels = [texture]
  while (levels.at(-1)!.width > 1 || levels.at(-1)!.height > 1) {
    const src = levels.at(-1)!, w = Math.max(1,src.width>>1), h = Math.max(1,src.height>>1)
    const pixels = new Uint8ClampedArray(w*h*4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 4; k++) {
      const x0 = Math.min(src.width-1,2*x), x1 = Math.min(src.width-1,2*x+1)
      const y0 = Math.min(src.height-1,2*y), y1 = Math.min(src.height-1,2*y+1)
      const at = (xx: number, yy: number) => src.pixels[4*(yy*src.width+xx)+k]
      pixels[4*(y*w+x)+k] = (at(x0,y0)+at(x1,y0)+at(x0,y1)+at(x1,y1)+2)>>2
    }
    levels.push({width:w, height:h, pixels})
  }
  return levels
}
