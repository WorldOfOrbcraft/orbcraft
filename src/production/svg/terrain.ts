import type {ElevationGridView} from '../../core/types'
import {isBuiltinPalette, paletteStops, paint, type BuiltinPalette} from '../plugins'
import type {Production} from '../scene'
import {vertexAt} from '../topology'
import {light} from '../light'

/**
 * Grids and classes behind the SVG layers. A level k grid takes every k-th node of the production mesh in both
 * directions (exact decimation, as `lodChain` does: values are copied, never resampled), on bounds
 * [-180, -90, 180, 90] with the seam column repeated, so `data/contours` can trace it. The scene is not modified.
 */
export interface Decimated {
  step: number
  width: number
  height: number
  /** Node index in the mesh for each grid node, row-major from the north pole. */
  vertex: Uint32Array
}

/** Steps that divide both the longitude count and the row count of an n-segment mesh. */
export function validSteps(n: number): number[] {
  const out: number[] = []
  for (let k = 1; k <= n/4; k++) if (n % k === 0 && (n/2) % k === 0 && n/k >= 8) out.push(k)
  return out
}

export function decimate(n: number, step: number): Decimated {
  if (n % step || (n/2) % step) throw RangeError('Invalid SVG grid step')
  const width = n/step + 1, height = n/2/step + 1
  const vertex = new Uint32Array(width*height)
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) vertex[j*width+i] = vertexAt(n,j*step,i*step)
  return {step, width, height, vertex}
}

export function gridView(g: Decimated, values: Float64Array): ElevationGridView {
  return {width: g.width, height: g.height, values, bounds: [-180,-90,180,90]}
}

/**
 * Heights in metres relative to sea level for every mesh node (NaN when missing). Uses the scene's original
 * elevations; without them, heights come back from the vertex radii, which only know land above sea level.
 */
export function heights(scene: Production): {values: Float64Array, origin: 'elevations' | 'positions'} {
  const r = scene.settings, count = scene.mesh.positions.length/3
  const values = new Float64Array(count)
  if (scene.elevations) {
    for (let i = 0; i < count; i++) values[i] = scene.elevations[i] - r.seaLevelM
    return {values, origin: 'elevations'}
  }
  const p = scene.mesh.positions, k = r.exaggeration || 1
  for (let i = 0; i < count; i++) values[i] = (Math.hypot(p[3*i],p[3*i+1],p[3*i+2]) - r.radiusM)/k
  return {values, origin: 'positions'}
}

export function sampleGrid(g: Decimated, source: ArrayLike<number>): Float64Array {
  const out = new Float64Array(g.vertex.length)
  for (let i = 0; i < out.length; i++) out[i] = source[g.vertex[i]]
  return out
}

/** Thresholds of the colour classes: built-in palette stops split into `steps`, else height quantiles with sea level. */
export function thresholds(scene: Production, h: Float64Array, bands: number, steps: number): number[] {
  let min = Infinity, max = -Infinity
  for (const v of h) if (Number.isFinite(v)) {if (v < min) min = v; if (v > max) max = v}
  if (min === Infinity) return []
  const out: number[] = []
  if (isBuiltinPalette(scene.settings.palette)) {
    const s = paletteStops
    for (let k = 0; k < s.length; k++) {
      out.push(s[k])
      if (k+1 < s.length) for (let q = 1; q < steps; q++) out.push(s[k] + (s[k+1]-s[k])*q/steps)
    }
    // Above the last stop the palette is constant; nothing more to split.
  } else {
    const sorted = Float64Array.from(Array.from(h).filter(Number.isFinite)).sort()
    for (let q = 1; q < bands; q++) out.push(sorted[Math.floor(q*(sorted.length-1)/bands)])
    if (min < 0 && max >= 0) out.push(0)
  }
  // Keep classes that hold data: a threshold above the highest point draws nothing.
  return [...new Set(out)].filter(t => t > min && t <= max).sort((a, b) => a-b)
}

/**
 * The colour of each class [t_i, t_{i+1}) (index 0 is everything below t_0): the mean mesh colour of its nodes, so
 * custom materials and colour callbacks are honoured; an empty class falls back to the palette at its middle.
 */
export function classColors(scene: Production, h: Float64Array, t: readonly number[]): number[] {
  const k = t.length + 1, sum = new Float64Array(3*k), count = new Uint32Array(k)
  const colors = scene.mesh.colors
  for (let i = 0; i < h.length; i++) {
    const v = h[i]
    if (!Number.isFinite(v)) continue
    let lo = 0, hi = t.length
    while (lo < hi) {const mid = (lo+hi) >> 1; if (t[mid] <= v) lo = mid+1; else hi = mid}
    sum[3*lo] += colors[3*i]; sum[3*lo+1] += colors[3*i+1]; sum[3*lo+2] += colors[3*i+2]
    count[lo]++
  }
  const scratch = new Uint8Array(3), out: number[] = []
  for (let c = 0; c < k; c++) {
    if (count[c]) {
      out.push(Math.round(sum[3*c]/count[c]) << 16 | Math.round(sum[3*c+1]/count[c]) << 8 | Math.round(sum[3*c+2]/count[c]))
      continue
    }
    const mid = c === 0 ? t[0] - 1 : c === k-1 ? t[c-1] + 1 : (t[c-1]+t[c])/2
    if (isBuiltinPalette(scene.settings.palette)) {
      paint(scratch,0,scene.settings.palette as BuiltinPalette,mid)
      out.push(scratch[0] << 16 | scratch[1] << 8 | scratch[2])
    } else out.push(out.length ? out[out.length-1] : 0x808080)
  }
  return out
}

/**
 * The renderer's light factor at each node, ambient + diffuse · √max(0, n · sun), from the mesh normal turned into
 * the view frame: relief shading and the day side of the globe in one field.
 */
export function lightField(scene: Production, g: Decimated, rotate: (x: number, y: number, z: number, out: number[]) => number[]): Float64Array {
  const nrm = scene.mesh.normals, out = new Float64Array(g.vertex.length), v = [0,0,0], s = light.sun
  for (let i = 0; i < out.length; i++) {
    const k = 3*g.vertex[i]
    rotate(nrm[k],nrm[k+1],nrm[k+2],v)
    const sun = Math.max(0, s[0]*v[0] + s[1]*v[1] + s[2]*v[2])
    out[i] = light.ambient + light.diffuse*Math.sqrt(sun)
  }
  return out
}

/** A round contour interval: 1, 2 or 5 times a power of ten, giving about `count` lines over `range` metres. */
export function niceInterval(range: number, count: number) {
  if (!(range > 0)) return 0
  const raw = range/count, p = 10**Math.floor(Math.log10(raw)), m = raw/p
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10)*p
}

export const hex = (rgb: number) => '#' + (rgb & 0xffffff).toString(16).padStart(6,'0')
