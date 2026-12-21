// Headless planet backend: Rust/WASM surface, CPU raster, lazy writers. No barrel, React, DOM, GPU or video encoder at load.
import {RAD, wrapLongitude} from '../core/angles'
import {centralAngle} from '../core/sphereMath'
import {geometrySettings} from '../production/geometryKey'
import {prepare, recipe, type Production, type Recipe} from '../production/scene'
import {inspect, vertexAt} from '../production/topology'
import {builtinPlugins} from '../production/plugins'
import {frameCount} from '../production/timeline'
import {planetFiles as formats, isModelAsset, type PlanetFormat, type modelAssetFormats} from './formats'
import {AgentFault, fields, record, type ExportOptions, type AgentData, type AgentPoint, type AgentPreview, type Prepare, type PreparedScene} from './contracts'

import {agentProfile} from './profile'
const editFields = ['longitude','latitude','radiusM','strengthM','mode','targetM']
const keyFields = ['at','longitude','latitude','fill','easing']
const recipeFields = ['path','rig','camera','source','edits','seed','radiusM','seaLevelM','exaggeration','segments','palette',
  'background','turns','width','height','fps','seconds','longitude','latitude','fill']
type BinaryFormat = Exclude<PlanetFormat, 'gif' | 'apng' | 'unity' | 'unreal' | 'webm' | 'mp4' | typeof modelAssetFormats[number]>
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
  fields(scene, [...recipeFields,'profile'], 'planet scene')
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
  const {profile,...settings}=scene
  const defaults=agentProfile(profile).planet
  try { r = recipe({...defaults, ...settings} as unknown as Partial<Recipe>) } catch (error) { invalid(error) }
  // Built-in registry only: JSON names plugins, it never supplies them.
  try {
    builtinPlugins.require('material', r.palette)
    if (r.source !== undefined) builtinPlugins.require('source', r.source)
    if (r.camera !== undefined) builtinPlugins.require('camera', r.camera)
  } catch (error) { invalid(error) }
  const camera = r.camera ?? (r.rig ? 'rig' : r.path ? 'path' : 'turntable')
  if (r.path && camera !== 'path') throw new AgentFault('invalid_input', 'path is unused by camera ' + camera)
  if (r.rig && camera !== 'rig') throw new AgentFault('invalid_input', 'rig is unused by camera ' + camera)
  if (camera === 'rig' && !r.rig) throw new AgentFault('invalid_input', 'camera rig needs a rig')
  if (r.rig && scene.turns !== undefined) throw new AgentFault('invalid_input', 'turns is unused by camera rig')
  if (camera === 'path' && !r.path) throw new AgentFault('invalid_input', 'camera path needs path keyframes')
  if (r.path && scene.turns !== undefined) throw new AgentFault('invalid_input', 'turns is unused by camera path')
  return r
}

/** The normalized recipe as JSON: complete, so it replays without the agent defaults. */
function json(r: Recipe): AgentData {
  const scene: AgentData = {...r}
  if (r.path || r.rig) delete scene.turns // A default turn count would be rejected as an unused field on replay.
  return scene
}

/** Validate a planet scene for a run recipe: the normalized replayable scene and its recipe. */
export function planetRecipe(scene: AgentData): {scene: AgentData; recipe: Recipe} {
  const r = validate(scene)
  return {scene: {...json(r),profile:agentProfile(scene.profile).mode}, recipe: r}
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

async function encode(format: BinaryFormat, scene: Production, options: ExportOptions, profile:ReturnType<typeof agentProfile>): Promise<{bytes: Uint8Array | string, details?: AgentData}> {
  const {width, height} = scene.settings
  switch (format) {
  case 'svg': return (await import('../production/planetSvg')).planetSvg(scene,
    profile.mode==='offline'?{...profile.svg,step:1,maxBytes:Number.MAX_SAFE_INTEGER}:profile.svg)
  case 'png': {
    const [{createRenderer}, {png}] = await raster()
    const pixels = createRenderer(scene).render()
    return {bytes: png(width, height, pixels), details: (await import('./pixels')).pixelDigest(pixels)}
  }
  case 'quad': {
    const [{quad}, {png}] = await raster()
    const tile = Math.min(width, height)/2
    const pixels = quad(scene, tile)
    return {bytes: png(2*tile, 2*tile, pixels), details: {tile, ...(await import('./pixels')).pixelDigest(pixels)}}
  }
  case 'glb': return {bytes: (await import('../production/models')).glb(scene)}
  case 'obj': return {bytes: (await import('../production/models')).obj(scene)}
  case 'stl': return {bytes: (await import('../production/stl')).stl(scene)}
  case 'height': {
    const {png} = await import('../production/png')
    const {pixels, ...details} = (await import('../production/maps')).heightmap(scene)
    return {bytes: png(details.width, details.height, pixels), details: {...details, ...(await import('./pixels')).pixelDigest(pixels)}}
  }
  case 'print': return (await import('./modelScale')).printStl(scene, options.sizeMm ?? 100)
  case 'storyboard': {
    const {storyboard, shotSummary} = await import('./storyboard')
    return {bytes: storyboard(scene), details: shotSummary(scene)}
  }
  case 'animated': return (await import('../production/animatedGlb')).animatedGlb(scene)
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
    profile:agentProfile(scene.profile).mode, segments: n, width: r.width, height: r.height, frames: frameCount(r), reused,
  }
  return {
    kind: 'planet', scene: {...json(r),profile:agentProfile(scene.profile).mode}, summary, files: formats, cache: geometry,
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
    async timeline(frame) { return (await import('./storyboard')).shotSummary(production, frame) },
    async model() { return (await import('./modelScale')).modelSummary(production) },
    async preview(mode: AgentPreview, frame?: number) {
      if (mode === 'quad') {
        const [{quad}, {png}] = await raster()
        return {mimeType: 'image/png', data: base64(png(PREVIEW, PREVIEW, quad(production, PREVIEW/2)))}
      }
      const {framePreview, storyboard} = await import('./storyboard')
      if (mode === 'storyboard') return {mimeType: 'image/png', data: base64(storyboard(production))}
      if (mode !== 'single') throw new AgentFault('invalid_input', 'Unknown preview ' + String(mode))
      return {mimeType: 'image/png', data: base64(framePreview(production, frame ?? 0))}
    },
    async write(key: string, path: string, options: ExportOptions = {}) {
      if (!Object.hasOwn(formats, key)) throw new AgentFault('invalid_input', 'Unknown planet format ' + key)
      if (typeof path !== 'string' || !path) throw new AgentFault('invalid_input', 'Expected a destination path')
      const format = key as PlanetFormat
      const {stat, writeFile} = await import('node:fs/promises')
      let details: AgentData | undefined
      if (format==='gif'||format==='apng') {
        const {background}=production.settings
        if (background==='transparent' && format==='gif')
          throw new AgentFault('invalid_input','Use APNG for transparent animation.')
        details=await (await import('../production/animation')).writePlanetAnimation(production,format,path)
      } else if (format === 'mp4' || format === 'webm')
        details = await (await import('./video')).writeVideo(production, format, path, options)
      else if (format === 'unreal')
        details = await (await import('./unreal')).writeUnreal(production, path, options.diameterM ?? 2)
      else if (format === 'unity')
        details = await (await import('./unity')).writeUnity(production, path, options.diameterM ?? 2)
      else if (isModelAsset(format))
        details = await (await import('./modelAssets')).writeModelAsset(production, format, path)
      else {
        const out = await encode(format, production, options,agentProfile(scene.profile))
        await writeFile(path, out.bytes, {flag: 'wx'})
        details = out.details
      }
      return {format, file: formats[format], bytes: (await stat(path)).size, ...details}
    },
  } satisfies PreparedScene
}
