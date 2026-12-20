import {validatePath, type CameraKey} from './timeline'
import {rigSeconds, validateRig, type CameraRig} from './camera'
import type {WorldProject} from '../editor/project'
import type {TerrainBrush} from '../editor/brush'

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
  path?: readonly CameraKey[]
  /**
   * Camera rig: orbit, fly-to, follow and hold segments with easing (see `camera.ts`). Without explicit `seconds`
   * the clip lasts as long as the rig; a longer clip holds the last shot, a shorter one ends early.
   */
  rig?: CameraRig
  /** Registered camera id; defaults to `rig` with a rig, `path` with keyframes, else `turntable`. */
  camera?: string
  /** Registered terrain source id; omitted means the kernel's illustrative value noise. */
  source?: string
  edits: readonly ReliefEdit[]
  seed: number
  radiusM: number
  seaLevelM: number
  exaggeration: number
  segments: number
  /** Built-in palette or a registered material id. */
  palette: 'archipelago' | 'basalt' | 'ice' | (string & {})
  background: 'space' | 'transparent'
  turns: number
  width: number
  height: number
  fps: number
  seconds: number
}
export const defaults: Readonly<Recipe> = /* @__PURE__ */ Object.freeze({
  edits: /* @__PURE__ */ Object.freeze([]),
  seed: 42, radiusM: 3200000, seaLevelM: 0, exaggeration: 14, segments: 256,
  palette: 'archipelago', background: 'space', longitude: 20, latitude: 18, fill: .82,
  turns: 1, width: 1280, height: 720, fps: 30, seconds: 8,
})
const optional = ['path','camera','source','rig']
const id = /^[a-z][a-z0-9_-]{0,63}$/
export function recipe(input: Partial<Recipe> = {}): Recipe {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Expected a production recipe')
  for (const key of Object.keys(input)) if (!optional.includes(key) && !Object.hasOwn(defaults, key)) throw Error('Unknown recipe field: ' + key)
  const r = {...defaults, ...input}
  if (r.path !== undefined) r.path = validatePath(r.path)
  if (r.rig !== undefined) {
    if (r.path !== undefined) throw Error('Choose path keyframes or a camera rig')
    r.rig = validateRig(r.rig)
    if (input.seconds === undefined) r.seconds = Math.min(300, rigSeconds(r.rig))
  }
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
  if (typeof r.palette !== 'string' || !id.test(r.palette) || !['space','transparent'].includes(r.background)) throw Error('Invalid palette or background')
  for (const key of ['camera','source'] as const) if (r[key] !== undefined && (typeof r[key] !== 'string' || !id.test(r[key]))) throw Error('Invalid '+key)
  return r
}

export function fromProject(project: WorldProject): Partial<Recipe> {
  return {radiusM: project.planet.radiusM, longitude: project.camera.longitude, latitude: project.camera.latitude,
    seaLevelM: project.settings?.seaLevelM ?? 0, exaggeration: project.settings?.exaggeration ?? 1}
}
