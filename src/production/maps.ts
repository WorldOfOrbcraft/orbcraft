import type {Production} from './scene'
import {vertexAt} from './topology'

/** Grid nodes include both longitude endpoints. First row is the north pole. */
function grid(scene: Production, visit: (pixel: number, vertex: number) => void) {
  const n = scene.settings.segments
  const width = n+1, height = n/2+1
  for (let row = 0; row < height; row++) for (let col = 0; col < width; col++)
    visit(row*width+col,vertexAt(n,row,col))
  return {width,height}
}

export function albedo(scene: Production) {
  const {segments: n} = scene.settings, {colors} = scene.mesh
  const pixels = new Uint8ClampedArray((n+1)*(n/2+1)*4)
  const dimensions = grid(scene,(pixel,v) => {
    pixels[4*pixel] = colors[3*v]
    pixels[4*pixel+1] = colors[3*v+1]
    pixels[4*pixel+2] = colors[3*v+2]
    pixels[4*pixel+3] = scene.elevations && Number.isNaN(scene.elevations[v]) ? 0 : 255
  })
  return {...dimensions,pixels}
}

/** Unsigned 16-bit samples. Zero is missing; metres = minM + (code - 1) * stepM. */
export function heightmap(scene: Production) {
  const {segments: n} = scene.settings, heights = scene.elevations
  if (!heights) throw Error('Heightmap needs original elevations')
  let minM = Infinity, maxM = -Infinity
  for (const h of heights) if (Number.isFinite(h)) {
    minM = Math.min(minM,h)
    maxM = Math.max(maxM,h)
  }
  if (minM === Infinity) minM = maxM = 0
  const stepM = (maxM-minM)/65534
  const pixels = new Uint16Array((n+1)*(n/2+1))
  const dimensions = grid(scene,(pixel,v) => {
    if (Number.isFinite(heights[v])) pixels[pixel] = stepM ? 1+Math.round((heights[v]-minM)/stepM) : 1
  })
  return {...dimensions,pixels,minM,maxM,stepM,noData:0}
}
