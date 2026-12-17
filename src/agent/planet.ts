// Headless planet backend: Rust/WASM surface, CPU raster, lazy writers. No barrel, React, DOM, GPU or video encoder at load.
import {RAD, wrapLongitude} from '../core/angles'
import {centralAngle} from '../core/sphereMath'
import {geometrySettings} from '../production/geometryKey'
import {prepare, recipe, type Production, type Recipe} from '../production/scene'
import {inspect, vertexAt} from '../production/topology'
import {builtinPlugins} from '../production/plugins'
import {frameCount} from '../production/timeline'
import {AgentFault, fields, record, type AgentData, type AgentPoint, type AgentPreview, type Prepare, type PreparedScene} from './contracts'

/** Fast agent defaults; explicit recipe values always win. */
const agentDefaults = {segments: 64, width: 512, height: 512} as const
const editFields = ['longitude','latitude','radiusM','strengthM','mode','targetM']
const keyFields = ['at','longitude','latitude','fill','easing']
const recipeFields = ['path','camera','source','edits','seed','radiusM','seaLevelM','exaggeration','segments','palette',
  'background','turns','width','height','fps','seconds','longitude','latitude','fill']
const formats = {png: 'planet.png', quad: 'quad.png', glb: 'planet.glb', obj: 'planet.obj', stl: 'planet.stl',
  height: 'height.png', mp4: 'planet.mp4'} as const
type PlanetFormat = keyof typeof formats
const PREVIEW = 256

type Report = Omit<ReturnType<typeof inspect>, 'frames'>
/** Immutable geometry of one evaluation. Only instances made here are trusted on the next call. */
class PlanetGeometry {
  constructor(readonly key: string, readonly production: Production, readonly report: Report) { Object.freeze(this) }
}

function invalid(error: unknown): never {
  if (error instanceof AgentFault) throw error
  throw new AgentFault('invalid_input', error instanceof Error ? error.message : String(error))
}

function validate(scene: AgentData): Recipe {
  record(scene, 'planet scene')
  fields(scene, recipeFields, 'planet scene')
  if (scene.edits !== undefined) {
    if (!Array.isArray(scene.edits)) throw new AgentFault('invalid_input', 'Expected an array for edits')
    scene.edits.forEach((edit, i) => {
      record(edit, 'edits[' + i + ']')
      fields(edit, editFields, 'edits[' + i + ']')
      if (edit.targetM !== undefined && edit.mode !== 'flatten') throw new AgentFault('invalid_input', 'edits[' + i + '].targetM only applies to flatten')
    })
  }
  if (scene.path !== undefined) {
    if (!Array.isArray(scene.path)) throw new AgentFault('invalid_input', 'Expected an array for path')
    scene.path.forEach((key, i) => { record(key, 'path[' + i + ']'); fields(key, keyFields, 'path[' + i + ']') })
  }
  let r: Recipe
  try { r = recipe({...agentDefaults, ...scene} as unknown as Partial<Recipe>) } catch (error) { invalid(error) }
  // Built-in registry only: JSON names plugins, it never supplies them.
  try {
    builtinPlugins.require('material', r.palette)
    if (r.source !== undefined) builtinPlugins.require('source', r.source)
    if (r.camera !== undefined) builtinPlugins.require('camera', r.camera)
  } catch (error) { invalid(error) }
  const camera = r.camera ?? (r.path ? 'path' : 'turntable')
  if (r.path && camera !== 'path') throw new AgentFault('invalid_input', 'path is unused by camera ' + camera)
  if (camera === 'path' && !r.path) throw new AgentFault('invalid_input', 'camera path needs path keyframes')
  if (r.path && scene.turns !== undefined) throw new AgentFault('invalid_input', 'turns is unused by camera path')
  return r
}

/** The normalized recipe as JSON: complete, so it replays without the agent defaults. */
function json(r: Recipe): AgentData {
  const scene: AgentData = {...r}
  if (r.path) delete scene.turns // A default turn count would be rejected as an unused field on replay.
  return scene
}

function build(r: Recipe, key: string): PlanetGeometry {
  let production: Production
  try { production = prepare(r) } catch (error) { invalid(error) }
  const {frames: _, ...report} = inspect(production)
  if (report.topology !== 'canonical') throw new AgentFault('check_failed', 'Kernel topology differs from visitFaces')
  if (!report.valid) throw new AgentFault('check_failed', 'Mesh failed inspection: ' + report.badEdges + ' bad edges, ' + report.inverted + ' inverted faces, euler ' + report.euler)
  return new PlanetGeometry(key, production, report)
}

const base64 = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
const raster = () => Promise.all([import('../production/render'), import('../production/png')])

async function encode(format: PlanetFormat, scene: Production): Promise<{bytes: Uint8Array | string, details?: AgentData}> {
  const {width, height} = scene.settings
  switch (format) {
  case 'png': {
    const [{createRenderer}, {png}] = await raster()
    return {bytes: png(width, height, createRenderer(scene).render())}
  }
  case 'quad': {
    const [{quad}, {png}] = await raster()
    const tile = Math.min(width, height)/2
    return {bytes: png(2*tile, 2*tile, quad(scene, tile)), details: {tile}}
  }
  case 'glb': return {bytes: (await import('../production/models')).glb(scene)}
  case 'obj': return {bytes: (await import('../production/models')).obj(scene)}
  case 'stl': return {bytes: (await import('../production/stl')).stl(scene)}
  case 'height': {
    const {png} = await import('../production/png')
    const {pixels, ...details} = (await import('../production/maps')).heightmap(scene)
    return {bytes: png(details.width, details.height, pixels), details}
  }
  case 'mp4': throw Error('unreachable')
  }
}

export const preparePlanet: Prepare = (scene, previous) => {
  const r = validate(scene)
  const key = JSON.stringify(geometrySettings(r))
  const prior = previous?.kind === 'planet' && previous.cache instanceof PlanetGeometry ? previous.cache : undefined
  const reused = prior?.key === key
  const geometry = reused ? prior : build(r, key)
  // Shallow copy: the mesh arrays stay shared and are never written after prepare.
  const production: Production = {...geometry.production, settings: r}
  const {report} = geometry
  const n = r.segments, step = 360/n
  const summary: AgentData = {
    data: production.data ?? production.source, source: production.sourceId ?? production.source,
    topology: report.topology, valid: report.valid, vertices: report.vertices, faces: report.faces,
    missingSamples: report.missingSamples, extentM: report.extentM,
    segments: n, width: r.width, height: r.height, frames: frameCount(r), reused,
  }
  return {
    kind: 'planet', scene: json(r), summary, files: formats, cache: geometry,
    probe(at: AgentPoint): AgentData {
      if (!Array.isArray(at) || at.length !== 2 || !at.every(Number.isFinite) || Math.abs(at[1]) > 90)
        throw new AgentFault('invalid_input', 'Expected [longitude, latitude] in degrees with |latitude| ≤ 90')
      const longitude = wrapLongitude(at[0]), latitude = at[1]
      const row = Math.round((90-latitude)/step), column = (Math.round((longitude+180)/step)%n+n)%n
      const nodeLat = 90-row*step, nodeLon = row === 0 || row === n/2 ? longitude : column*step-180
      const vertex = vertexAt(n, row, column), value = production.elevations![vertex]
      return {
        at: [longitude, latitude], method: 'nearest-node', data: summary.data,
        node: {longitude: nodeLon, latitude: nodeLat, row, column: row === 0 || row === n/2 ? null : column, vertex},
        elevationM: Number.isNaN(value) ? null : value,
        aboveSeaM: Number.isNaN(value) ? null : value-r.seaLevelM,
        distanceM: centralAngle([longitude, latitude], [nodeLon, nodeLat])*r.radiusM,
        stepDeg: step,
        stepM: {meridian: step*RAD*r.radiusM, parallel: Math.abs(nodeLat) === 90 ? 0 : step*RAD*r.radiusM*Math.cos(nodeLat*RAD)},
        datum: 'metres above the source datum, before sea level and vertical exaggeration',
      }
    },
    async preview(mode: AgentPreview) {
      const [{createRenderer, quad}, {png}] = await raster()
      if (mode === 'quad') return {mimeType: 'image/png', data: base64(png(PREVIEW, PREVIEW, quad(production, PREVIEW/2)))}
      if (mode !== 'single') throw new AgentFault('invalid_input', 'Unknown preview ' + String(mode))
      const scale = PREVIEW/Math.max(r.width, r.height)
      const w = Math.round(r.width*scale), h = Math.round(r.height*scale)
      return {mimeType: 'image/png', data: base64(png(w, h, createRenderer(production, w, h).render()))}
    },
    async write(format: string, path: string) {
      if (!Object.hasOwn(formats, format)) throw new AgentFault('invalid_input', 'Unknown planet format ' + format)
      if (typeof path !== 'string' || !path) throw new AgentFault('invalid_input', 'Expected a destination path')
      const {stat, writeFile} = await import('node:fs/promises')
      let details: AgentData | undefined
      if (format === 'mp4') {
        const {encodeCpuFrames, mp4Args, x264Args} = await import('../production/ffmpeg')
        try { await encodeCpuFrames(production, mp4Args(x264Args), path) } catch (error) {
          if ((error as NodeJS.ErrnoException)?.code === 'ENOENT')
            throw new AgentFault('encoder_unavailable', 'MP4 requires ffmpeg with libx264 on PATH. Choose a still or model format without it.')
          throw error
        }
        details = {encoder: 'libx264', frames: frameCount(r), fps: r.fps}
      } else {
        const out = await encode(format as PlanetFormat, production)
        await writeFile(path, out.bytes, {flag: 'wx'})
        details = out.details
      }
      return {format, file: formats[format as PlanetFormat], bytes: (await stat(path)).size, ...details}
    },
  } satisfies PreparedScene
}
