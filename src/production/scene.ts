import {defineElevationGrid, sampleElevation, type ElevationGrid} from '../terrain/grid'
import type {WorldProject} from '../editor/project'
import type {TerrainBrush} from '../editor/brush'
import {brushHeight} from '../editor/brushHeight'

export interface ReliefEdit extends TerrainBrush {
  longitude: number
  latitude: number
}

export interface Shot {
  longitude: number
  latitude: number
  /** Diameter as a fraction of the shorter edge. */
  fill: number
}
export interface Recipe extends Shot {
  edits: readonly ReliefEdit[]
  seed: number
  radiusM: number
  seaLevelM: number
  exaggeration: number
  segments: number
  palette: 'archipelago' | 'basalt' | 'ice'
  background: 'space' | 'transparent'
  turns: number
  width: number
  height: number
  fps: number
  seconds: number
}
export const defaults: Readonly<Recipe> = Object.freeze({
  edits: Object.freeze([]),
  seed: 42, radiusM: 3200000, seaLevelM: 0, exaggeration: 14, segments: 256,
  palette: 'archipelago', background: 'space', longitude: 20, latitude: 18, fill: .82,
  turns: 1, width: 1280, height: 720, fps: 30, seconds: 8,
})
export function recipe(input: Partial<Recipe> = {}): Recipe {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Expected a production recipe')
  for (const key of Object.keys(input)) if (!Object.hasOwn(defaults, key)) throw Error('Unknown recipe field: ' + key)
  const r = {...defaults, ...input}
  const range = (key: keyof Recipe, min: number, max: number, integer = false) => {
    const v = r[key]
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) throw RangeError('Invalid ' + key)
  }
  range('seed', 0, 4294967295, true)
  range('radiusM', .001, 1e12)
  range('seaLevelM', -1e12, 1e12)
  range('exaggeration', 0, 10000)
  range('segments', 12, 768, true)
  range('longitude', -3600, 3600)
  range('latitude', -90, 90)
  range('fill', .05, 1)
  range('turns', -100, 100)
  range('width', 32, 4096, true)
  range('height', 32, 4096, true)
  range('fps', 1, 60, true)
  range('seconds', .1, 300)
  if (!Array.isArray(r.edits) || r.edits.length > 1024) throw RangeError('Invalid edits')
  r.edits = r.edits.map((e: ReliefEdit) => {
    if (!e || !['raise','lower','flatten'].includes(e.mode) ||
        ![e.longitude,e.latitude,e.radiusM,e.strengthM,e.targetM ?? 0].every(Number.isFinite) ||
        Math.abs(e.longitude) > 180 || Math.abs(e.latitude) > 90 || e.radiusM <= 0 ||
        e.strengthM < 0 || e.strengthM > 1e12 || Math.abs(e.targetM ?? 0) > 1e12) throw RangeError('Invalid relief edit')
    return {...e}
  })
  if (r.segments % 2 || r.width % 2 || r.height % 2) throw RangeError('Expected even segments, width and height')
  if (!['archipelago','basalt','ice'].includes(r.palette) || !['space','transparent'].includes(r.background)) throw Error('Invalid palette or background')
  return r
}

export interface Surface {
  positions: Float32Array
  normals: Float32Array
  colors: Uint8Array
  indices: Uint32Array
}
export interface Production {
  settings: Recipe
  mesh: Surface
  source: 'illustrative' | 'project'
  missing: number
  extentM: number
}

const palettes = {
  archipelago: [0x071c42, 0x075580, 0x38b0b3, 0xecd79b, 0x72a77e, 0x315f55, 0x997c63, 0xe8eff3],
  basalt: [0x180e22, 0x7e2224, 0xff782c, 0xffc35c, 0x873a2b, 0x48282d, 0x74534b, 0xc7b2a0],
  ice: [0x0b1646, 0x20539f, 0x74cbef, 0xc0fafa, 0x7bb6da, 0x607dba, 0xbac9f1, 0xffffff],
}
function paint(out: Uint8Array, i: number, palette: number[], elevation: number) {
  const stops = [-5000,-1200,-1,0,320,1450,2450,4000]
  let k = 1
  while (k < stops.length - 1 && elevation > stops[k]) k++
  const t = Math.max(0, Math.min(1, (elevation - stops[k-1]) / (stops[k] - stops[k-1])))
  for (let c = 0; c < 3; c++) {
    const shift = 16 - 8*c
    out[i+c] = ((palette[k-1] >> shift) & 255) * (1-t) + ((palette[k] >> shift) & 255) * t
  }
}

// Smooth value noise in body-fixed space, continuous through both poles and the date line.
function noise(x: number, y: number, z: number, seed: number) {
  const a = Math.floor(x), b = Math.floor(y), c = Math.floor(z)
  const smooth = (t: number) => t*t*(3-2*t)
  const u = smooth(x-a), v = smooth(y-b), w = smooth(z-c)
  let value = 0
  for (let i = 0; i < 8; i++) {
    let h = seed ^ Math.imul(a+(i&1), 73856093) ^ Math.imul(b+((i>>1)&1),19349663) ^ Math.imul(c+(i>>2),83492791)
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
    value += ((h ^ (h >>> 16)) / 2147483648) * (i&1 ? u : 1-u) * (i&2 ? v : 1-v) * (i&4 ? w : 1-w)
  }
  return value
}
function relief(x: number, y: number, z: number, seed: number) {
  let h = -200
  for (let j = 0, f = 2.35, a = 5200; j < 7; j++, f *= 2.09, a *= .54)
    h += noise(x*f, y*f, z*f, seed+j) * a
  return h
}
export function fromProject(project: WorldProject): Partial<Recipe> {
  return {radiusM: project.planet.radiusM, longitude: project.camera.longitude, latitude: project.camera.latitude,
    seaLevelM: project.settings?.seaLevelM ?? 0, exaggeration: project.settings?.exaggeration ?? 1}
}

export function prepare(input: Partial<Recipe> = {}, terrain?: ElevationGrid): Production {
  const r = recipe(input)
  const edits = r.edits.map(brush => {
    const lat = brush.latitude*Math.PI/180, lon = brush.longitude*Math.PI/180
    return {brush, x: Math.cos(lat)*Math.sin(lon), y: Math.sin(lat), z: Math.cos(lat)*Math.cos(lon),
      limit: Math.cos(Math.min(Math.PI,brush.radiusM/r.radiusM))}
  })
  if (terrain) defineElevationGrid(terrain)
  const n = r.segments, rows = n/2, count = 2 + n*(rows-1)
  const positions = new Float32Array(count*3), normals = new Float32Array(count*3)
  const colors = new Uint8Array(count*3), indices = new Uint32Array((count-2)*6)
  let missing = 0, extentM = 0, cursor = 0
  const at = (j: number, i: number) => j === 0 ? 0 : j === rows ? count-1 : 1+(j-1)*n+i%n
  for (let j = 0; j <= rows; j++) {
    const lat = 90-j*180/rows, phi = lat*Math.PI/180
    for (let i = 0; i < (j === 0 || j === rows ? 1 : n); i++) {
      const lon = i*360/n-180, theta = lon*Math.PI/180
      const x = Math.cos(phi)*Math.sin(theta), y = Math.sin(phi), z = Math.cos(phi)*Math.cos(theta)
      let h = terrain ? sampleElevation(terrain, lon, lat) : relief(x,y,z,r.seed)
      if (h !== null) for (const e of edits) {
        const dot = x*e.x+y*e.y+z*e.z
        if (dot >= e.limit) h = brushHeight(h,Math.acos(Math.min(1,Math.max(-1,dot)))*r.radiusM,e.brush)
      }
      const p = at(j,i)*3, height = h === null ? 0 : h-r.seaLevelM
      const radius = r.radiusM + r.exaggeration*Math.max(0,height)
      extentM = Math.max(extentM, radius)
      positions[p] = x*radius
      positions[p+1] = y*radius
      positions[p+2] = z*radius
      if (h === null) { missing++; colors.fill(98,p,p+3) }
      else paint(colors,p,palettes[r.palette],height)
    }
  }
  function face(a: number,b: number,c: number) {
    indices[cursor++] = a
    indices[cursor++] = b
    indices[cursor++] = c
    a *= 3; b *= 3; c *= 3
    const u = positions[b]-positions[a], v = positions[b+1]-positions[a+1], w = positions[b+2]-positions[a+2]
    const l = positions[c]-positions[a], m = positions[c+1]-positions[a+1], k = positions[c+2]-positions[a+2]
    const x = v*k-w*m, y = w*l-u*k, z = u*m-v*l
    for (const p of [a,b,c]) { normals[p] += x; normals[p+1] += y; normals[p+2] += z }
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) {
    const a = at(j,i), b = at(j,i+1), c = at(j+1,i), d = at(j+1,i+1)
    if (j > 0) face(a,c,b)
    if (j+1 < rows) face(b,c,d)
  }
  for (let p = 0; p < normals.length; p += 3) {
    const len = Math.hypot(normals[p],normals[p+1],normals[p+2])
    if (!Number.isFinite(len) || !len) throw Error('Invalid mesh normal')
    for (let c = 0; c < 3; c++) normals[p+c] /= len
  }
  return {settings: r, mesh: {positions,normals,colors,indices}, extentM, missing, source: terrain ? 'project' : 'illustrative'}
}
