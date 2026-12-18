// Software material response. Read exactly the grids that the GLSL path uploads.
// One weak cache entry per active simulation, no per-pixel arrays or trigonometric animation.
import {DEG, RAD} from '../../core/angles'
import {advectedLonLat} from '../../simulation/forceGrid'
import type {ForceFrame} from '../../simulation/forceFrames'
import type {PlanetDisc} from '../planetDiscs'
import {addHotRock,rockAlbedoFactor} from '../physicalSurface'
import {sampleCubicGrid} from '../cubicGrid'
import {FORCE_SURFACE as S, WATER_SLOPE_SCALE, waterTilt} from '../waterPlane'
import {fieldThermal} from './fieldThermal'
import {clamp, mix, sampleGrid, smooth} from './canvasSample'
import {createForcePack, forcePackActive, updateForcePack, type ForcePack} from './forcePack'
import {FORCE_DISPLAY_GAIN as gain, FORCE_MATERIAL_CODES} from './forceShader'
import {logFieldScale, type LogFieldScale} from '../../overlays/fieldScale'

const packs = new WeakMap<ForceFrame, ForcePack>()
export interface FieldState {
  pack: ForcePack
  mode: number
  dx: number
  dy: number
  invX: number
  invY: number
  hasSlope: boolean
  thermal: ReturnType<typeof fieldThermal>
  cell: Float64Array
  plane: Float64Array
  /** xyz diffuse wave tilt, w converts the tilt to physical slope for reflection. */
  wave: Float64Array
  wind: Float64Array
  origin: Float64Array
  response: Float64Array
  right: Float64Array
  left: Float64Array
  /** Logarithmic shake display (0.29), as the GLSL `ocFieldShake`. */
  shake?: LogFieldScale
  /** Seismic display gain for the linear m/s difference, or for the log display value times the radius. */
  shakeGain: number
}

export function fieldOf({field}: Pick<PlanetDisc,'field'>): FieldState | undefined {
  if (!field?.forces) return
  const f = field.forces
  if (!(f.width > 0 && f.height > 0 && f.radiusM > 0)) return
  let pack = packs.get(f)
  if (!pack) {pack = createForcePack(f, 1024, false); packs.set(f, pack)}
  updateForcePack(pack, f)
  if (!forcePackActive(pack)) return
  const dx = 2 * Math.PI / pack.width, dy = Math.PI / pack.height
  const hasSlope = pack.peak[0] + pack.peak[4] > 0
  return {pack, mode: FORCE_MATERIAL_CODES[field.mode] ?? 1, dx, dy, hasSlope,
    invX: .5 / (f.radiusM * dx), invY: .5 / (f.radiusM * dy),
    thermal: fieldThermal(f, field.mode), plane: new Float64Array(4), wave: new Float64Array(4),
    cell: new Float64Array(4), wind: new Float64Array(4), origin: new Float64Array(2),
    response: new Float64Array(10), right: new Float64Array(4), left: new Float64Array(4), shake: field.shake,
    shakeGain: field.shake ? gain.seismicLog * f.radiusM : gain.seismic}
}

/** Inputs and result in radians. Only gas and stellar matter use this origin for the solid-disc sample. */
export function sampleField(f: FieldState, lon: number, lat: number) {
  const {pack: {a,b,width,height,windChannels,transported}, cell, wind, origin} = f
  const u = lon / (2*Math.PI) + .5, v = .5 - lat / Math.PI
  sampleCubicGrid(a,width,height,4,u,v,cell)
  let moved = false
  if (transported) {
    // The inverse texture flow is linear, exactly as ocFieldCloud. Physical coverage is smoothed separately.
    sampleGrid(b,width,height,windChannels,lon,-lat,wind)
    if (wind[2] || wind[3]) {
      advectedLonLat(lon*DEG, lat*DEG, wind[2], wind[3], origin)
      origin[0] *= RAD
      origin[1] *= RAD
      moved = true
    }
  }
  if (f.mode === 0) sampleCubicGrid(b,width,height,windChannels,u,v,wind)
  return moved
}

function rise(f: FieldState, lon: number, lat: number, dx: number, dy: number) {
  const {pack:{a,width,height},right,left} = f
  sampleGrid(a,width,height,4,lon+dx,-(lat+dy),right)
  sampleGrid(a,width,height,4,lon-dx,-(lat-dy),left)
  const shake = f.shake ? logFieldScale(right[3], f.shake) - logFieldScale(left[3], f.shake) : right[3]-left[3]
  return (right[0]-left[0])*1000*gain.terrain + shake*f.shakeGain
}

/** Writes RGB, the additional slope xyz, specular, roughness, water and retained bed slope to the frame scratch buffer. */
export function fieldSurface(f: FieldState, lon: number, lat: number, nx: number, ny: number, nz: number,
  water: number, r: number, g: number, b: number, spec: number, rough: number) {
  const {mode, cell, response: out} = f
  const change = mode===0 ? clamp(f.wind[1],-1,1) : 0
  out[9] = 1
  if (change > 0) {
    const turbid = 1 - Math.exp(-Math.max(cell[1],0) / S.turbidDepthM)
    water = mix(water,1,change)
    r = mix(r,mix(r*.6,S.turbid[0],turbid),change)
    g = mix(g,mix(g*.6,S.turbid[1],turbid),change)
    b = mix(b,mix(b*.6,S.turbid[2],turbid),change)
    spec = mix(spec,.58,change)
    rough = mix(rough,.21,change)
    out[9] = 1-change
  } else if (change < 0) {
    water *= 1+change
    r = mix(r,S.mud[0],-change); g = mix(g,S.mud[1],-change); b = mix(b,S.mud[2],-change)
    spec *= 1+change
    rough = mix(rough,.6,-change)
  }
  out[8]=water
  const sea = mode === 0 ? water : 0
  const radial = Math.sqrt(nx*nx+nz*nz)
  let east=0, north=0, waveEast=0, waveNorth=0
  f.wave[3]=0
  if (f.hasSlope && sea<1) {
    const x = rise(f,lon,lat,f.dx,0) * f.invX / Math.max(radial, .5*f.dy)
    const y = rise(f,lon,lat,0,f.dy) * f.invY
    const k = (1-sea) / Math.sqrt(1+(x*x+y*y)*gain.limit)
    east = x*k; north = y*k
  }
  if (sea>0 && f.wind[0]>0) {
    const r2 = rough*rough
    rough = Math.sqrt(Math.sqrt(r2*r2+2*S.coxMunk*f.wind[0]*sea))
  }
  if (sea>0 && f.pack.c.length && f.pack.peak[1]>0) {
    const {pack,plane} = f
    sampleCubicGrid(pack.c,pack.width,pack.height,4,lon/(2*Math.PI)+.5,.5-lat/Math.PI,plane)
    const magnitude = Math.sqrt(plane[2]*plane[2] + plane[3]*plane[3])
    if (magnitude>0) {
      const slope = magnitude/WATER_SLOPE_SCALE, tilt = waterTilt(slope)
      const k = tilt * sea * plane[1] / magnitude
      waveEast=plane[2]*k; waveNorth=plane[3]*k
      east += waveEast; north += waveNorth
      f.wave[3]=slope/Math.max(tilt,1e-12)
    }
    const foam = clamp(plane[0],0,1) * sea
    r = mix(r,S.foam[0],foam); g = mix(g,S.foam[1],foam); b = mix(b,S.foam[2],foam)
    rough = mix(rough,.9,foam)
    spec *= 1-foam
  }
  const ex = radial > 1e-5 ? nz/radial : 1, ez = radial > 1e-5 ? -nx/radial : 0
  out[3] = ex*east + ny*ez*north
  out[4] = (nz*ex - nx*ez)*north
  out[5] = ez*east - ny*ex*north
  if (f.wave[3]>0) {
    f.wave[0] = ex*waveEast + ny*ez*waveNorth
    f.wave[1] = (nz*ex - nx*ez)*waveNorth
    f.wave[2] = ez*waveEast - ny*ex*waveNorth
  }
  if (mode === 2) {
    const moved = smooth(.01,1,Math.abs(cell[0]))
    const melt = smooth(.04,.83,cell[2]), diffuse = 1 - .31*melt
    r = mix(r,.78,.36*moved) * diffuse
    g = mix(g,.84,.36*moved) * diffuse
    b = mix(b,.87,.36*moved) * diffuse
    spec += .42*melt
    rough = mix(rough,.17,melt)
  } else {
    const shade = rockAlbedoFactor(cell[0]*1000,cell[2],sea)
    r *= shade; g *= shade; b *= shade
  }
  out[0] = r; out[1] = g; out[2] = b; out[6] = spec; out[7] = rough
  return out
}

/** Self-emission is not sunlight. Only attenuation on the camera ray dims it. */
export function fieldLight({mode,cell,thermal}: FieldState, transmission: number, lit: Float64Array) {
  if (mode === 2 || transmission <= 0) return
  const heat = cell[2]
  if (mode >= 4) {
    const k = 1 + heat * (mode === 5 ? .46 : .12)
    lit[0] *= k; lit[1] *= k; lit[2] *= k
    return
  }
  if (!(heat>0 || thermal.melt>0)) return
  const temperature=thermal.surface+Math.max(heat,0)*thermal.scale
  const exposed=thermal.melt>0 ? smooth(.01,1,Math.abs(cell[0])) : 0
  const excess=mix(temperature,Math.max(temperature,thermal.melt),exposed)-thermal.reference
  if (excess>0) addHotRock(lit,excess,transmission,thermal.reference,1)
}
