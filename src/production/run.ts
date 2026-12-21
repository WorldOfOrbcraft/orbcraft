import {copyFile, mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises'
import {join, resolve} from 'node:path'
import {deflateSync} from 'node:zlib'
import {engineFingerprint, elevationDigest, fileDigest, hashJson, meshDigest, sha256} from './digest'
import {geometrySettings} from './geometryKey'
import {prepare, type Production} from './scene'
import {inspect} from './topology'
import {frameCount, shotAt} from './timeline'
import {isRunName, recipeKey, resolveVariants, runFiles, validateRunRecipe, RecipeError, type RunOutput, type RunRecipe} from './runRecipe'
import type {VideoEncoder} from './videoCodec'
import type {Recipe} from './recipe'
import type {SequenceIndex} from './sequence'
import type {PosterTileIndex} from './poster'
import type {MapLine, MapPoint} from './mapDocument'
import type {VectorLayer} from './vector'

export {validateRunRecipe, resolveVariants, runFormats, runOptions, RecipeError, type RunRecipe, type RunOutput, type RunFormat, type RunVariant} from './runRecipe'
export {canonicalJson} from './canonical'
export {engineFingerprint, meshDigest, PIPELINE_REVISION} from './digest'

/**
 * Batch runner for run recipes. Every output gets an input hash (what decides its bytes) and a SHA-256 per file; the
 * run gets a recipe hash and an output hash over all files. With `reuse`, outputs whose input hash matches an earlier
 * run are copied after their checksum is verified; frame sequences and poster tiles reuse unit by unit, and map pages
 * reuse built layers within the process. `run.json` is written last and marks a complete run.
 */
export interface RunOptions {
  /** Host output root; the run creates one new child folder. */
  directory: string
  name?: string
  /** Name of an earlier run under the same root. */
  reuse?: string
  /** Host-registered fonts for map-pdf, by name → .ttf/.ttc path. JSON names a font, never a path. */
  fonts?: Readonly<Record<string, string>>
  threads?: number
  /** Scene used when the recipe has none (an agent session's current scene). */
  base?: Record<string, unknown>
  /** Scene validator; default `recipe()`. */
  normalize?: (scene: Record<string, unknown>) => {scene: Record<string, unknown>; recipe: Recipe}
  /** Per-process caches the caller keeps between runs. */
  cache?: RunCache
  ffmpeg?: string
}
export interface RunCache {
  layers: Map<string, VectorLayer>
  meshes: Map<string, Production>
}
export const createRunCache = (): RunCache => ({layers: new Map(), meshes: new Map()})

export interface RunFile {path: string; bytes: number; sha256: string}
export interface RunOutputRecord {
  id: string
  format: RunOutput['format']
  input: string
  files: RunFile[]
  reused: 'all' | 'partial' | 'none'
  units?: {rendered: number; reused: number}
  ms: number
  details?: Record<string, unknown>
}
export interface RunManifest {
  format: 'orbcraft-run-manifest/1'
  name: string
  engine: ReturnType<typeof engineFingerprint>
  recipeHash: string
  outputHash: string
  recipe: RunRecipe
  variants: {id: string; scene: Record<string, unknown>; data: string; outputs: RunOutputRecord[]}[]
  totals: {files: number; bytes: number; rendered: number; reused: number; ms: number}
}

const FORMAT_REVISION: Record<RunOutput['format'], number> = {png: 1, gif: 1, apng: 1, frames: 1, mp4: 1, webm: 1, poster: 1, tiles: 1, 'map-svg': 1, 'map-pdf': 1, gltf: 1, glb: 1, snapshot: 1}

class RunFault extends Error { constructor(readonly code: string, message: string) { super(message) } }

function optionsOf(output: RunOutput) {
  const {format: _f, id: _i, ...rest} = output
  return rest as Record<string, unknown>
}

function features(run: RunRecipe) {
  const map = run.map ?? {}
  const pair = (v: unknown, at: string): [number, number] => {
    if (!Array.isArray(v) || v.length !== 2 || !v.every(Number.isFinite) || Math.abs(v[0]) > 180 || Math.abs(v[1]) > 90) throw new RecipeError(at + ' must be [longitude, latitude]')
    return [v[0], v[1]]
  }
  const points = (map.points ?? []).map((p, i): MapPoint => {
    const o = p as Record<string, unknown>
    if (!o || typeof o.id !== 'string' || (o.label !== undefined && (typeof o.label !== 'string' || o.label.length > 256))) throw new RecipeError(`map.points[${i}] needs id, at and an optional label`)
    return {id: o.id, at: pair(o.at, `map.points[${i}].at`), ...o.label !== undefined && {label: o.label as string}}
  })
  let vertices = 0
  const lines = (map.lines ?? []).map((l, i): MapLine => {
    const o = l as Record<string, unknown>
    if (!o || typeof o.id !== 'string' || !Array.isArray(o.points) || o.points.length < 2) throw new RecipeError(`map.lines[${i}] needs id and two or more points`)
    vertices += o.points.length
    return {id: o.id, points: o.points.map((p, j) => pair(p, `map.lines[${i}].points[${j}]`))}
  })
  if (points.length > 512 || lines.length > 256 || vertices > 20000) throw new RecipeError('map allows 512 points, 256 lines and 20000 vertices')
  return {points, lines, title: map.title}
}

/** What decides an output's bytes. Camera edits leave posters, maps and models untouched, and so on. */
function inputHash(output: RunOutput, scene: Production, run: RunRecipe, font?: string, encoder?: string) {
  const r = scene.settings, options = optionsOf(output), engine = engineFingerprint(), revision = FORMAT_REVISION[output.format]
  const surface = {mesh: meshDigest(scene), elevations: elevationDigest(scene), extentM: scene.extentM}
  const frame = (i: number) => ({shot: shotAt(r, i, scene.plugins)})
  switch (output.format) {
    case 'png': return hashJson({engine, revision, format: 'png', ...surface, seed: r.seed, width: r.width, height: r.height, background: r.background, ...frame(0)})
    case 'gif': case 'apng': case 'frames': case 'mp4': case 'webm': {
      const shots = Array.from({length: frameCount(r)}, (_, i) => shotAt(r, i, scene.plugins))
      return hashJson({engine, revision, format: output.format, options: {...options, threads: undefined}, ...encoder && {encoder}, ...surface, seed: r.seed, width: r.width, height: r.height,
        background: r.background, fps: r.fps, shots: sha256(JSON.stringify(shots))})
    }
    case 'poster': case 'tiles': return hashJson({engine, revision, format: output.format, options, ...surface, seaLevelM: r.seaLevelM, exaggeration: r.exaggeration,
      segments: r.segments, source: scene.data ?? scene.source})
    case 'map-svg': case 'map-pdf': return hashJson({engine, revision, format: output.format, options, ...surface, seaLevelM: r.seaLevelM, exaggeration: r.exaggeration,
      segments: r.segments, map: run.map ?? null, font: font ?? null})
    case 'gltf': return hashJson({engine, revision, format: 'gltf', options, ...surface, radiusM: r.radiusM, seaLevelM: r.seaLevelM, exaggeration: r.exaggeration,
      palette: r.palette, segments: r.segments, source: scene.source, data: scene.data ?? null, missing: scene.missing})
    case 'glb': return hashJson({engine, revision, format: 'glb', ...surface, radiusM: r.radiusM, source: scene.source, missing: scene.missing})
    case 'snapshot': return hashJson({engine, revision, format: 'snapshot', options, snapshot: run.snapshot})
  }
}

async function listFiles(root: string, rel: string): Promise<RunFile[]> {
  const path = join(root, rel), info = await stat(path)
  if (info.isFile()) return [{path: rel.replaceAll('\\', '/'), ...await fileDigest(path)}]
  const {readdir} = await import('node:fs/promises')
  const out: RunFile[] = []
  for (const entry of (await readdir(path)).sort()) out.push(...await listFiles(root, rel + '/' + entry))
  return out
}

async function verifyCopy(fromRoot: string, files: readonly RunFile[], toRoot: string) {
  for (const file of files) {
    const check = await fileDigest(join(fromRoot, file.path)).catch(() => undefined)
    if (check?.sha256 !== file.sha256) return false
  }
  for (const file of files) {
    const target = join(toRoot, file.path)
    await mkdir(join(target, '..'), {recursive: true})
    await copyFile(join(fromRoot, file.path), target)
  }
  return true
}

export async function runProduction(input: unknown, options: RunOptions): Promise<RunManifest> {
  const started = performance.now()
  const invalid = (error: unknown) => error instanceof RecipeError || error instanceof RangeError ? new RunFault('invalid_input', (error as Error).message) : error
  let run: RunRecipe
  try { run = validateRunRecipe(input) } catch (error) { throw invalid(error) }
  const name = options.name ?? run.name
  if (!isRunName(name)) throw new RunFault('invalid_input', 'A run needs a new folder name (recipe name or option)')
  const base = run.scene ?? options.base
  if (!base) throw new RunFault('no_scene', 'The recipe has no scene and there is no current scene')
  let variants: ReturnType<typeof resolveVariants>
  try { variants = resolveVariants(run, base, options.normalize) } catch (error) { throw invalid(error) }
  const root = resolve(options.directory), folder = join(root, name)
  const cache = options.cache ?? createRunCache()
  const fontBytes = new Map<string, Uint8Array>()
  for (const output of run.outputs) if (output.format === 'map-pdf' && typeof output.font === 'string') {
    const path = options.fonts?.[output.font]
    if (!path) throw new RunFault('invalid_input', 'Unknown font ' + output.font + '; the host registers fonts by name')
    if (!fontBytes.has(output.font)) fontBytes.set(output.font, new Uint8Array(await readFile(path)))
  }
  let prior: RunManifest | undefined, priorRoot: string | undefined
  if (options.reuse !== undefined) {
    if (!isRunName(options.reuse) || options.reuse === name) throw new RunFault('invalid_input', 'reuse must name an earlier run')
    priorRoot = join(root, options.reuse)
    try { prior = JSON.parse(await readFile(join(priorRoot, 'run.json'), 'utf8')) } catch { throw new RunFault('no_run', 'No complete run named ' + options.reuse) }
    if (prior?.format !== 'orbcraft-run-manifest/1') throw new RunFault('no_run', 'Not a run manifest: ' + options.reuse)
  }
  const map = features(run)
  const probed = new Map<string, Promise<string>>()
  await mkdir(root, {recursive: true})
  try { await mkdir(folder) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new RunFault('output_exists', 'Output already exists. Choose a new name.')
    throw error
  }
  try {
    const manifest: RunManifest = {format: 'orbcraft-run-manifest/1', name, engine: engineFingerprint(),
      recipeHash: sha256(recipeKey(run, base)), outputHash: '', recipe: run, variants: [], totals: {files: 0, bytes: 0, rendered: 0, reused: 0, ms: 0}}
    for (const variant of variants) {
      const key = JSON.stringify(geometrySettings(variant.recipe))
      let mesh = cache.meshes.get(key)
      if (!mesh) {
        mesh = prepare(variant.recipe)
        const report = inspect(mesh)
        if (!report.valid || report.topology !== 'canonical') throw new RunFault('check_failed', 'Mesh failed inspection in variant ' + variant.id)
        if (cache.meshes.size >= 8) cache.meshes.delete(cache.meshes.keys().next().value!)
        cache.meshes.set(key, mesh)
      }
      const scene: Production = {...mesh, settings: variant.recipe}
      const dir = join(folder, variant.id)
      await mkdir(dir)
      const priorVariant = prior?.variants.find(v => v.id === variant.id)
      const records: RunOutputRecord[] = []
      for (const output of run.outputs) {
        const t0 = performance.now(), id = output.id ?? output.format, ext = runFiles[output.format]
        const rel = variant.id + '/' + id + (ext === '/' ? '' : ext)
        const font = typeof output.font === 'string' ? sha256(fontBytes.get(output.font)!) : undefined
        // `auto` is decided by this machine's FFmpeg, so the choice joins the input hash: a run reused elsewhere re-encodes.
        const video = output.format === 'mp4' ? await mp4Encoder(output.encoder, scene.settings, options.ffmpeg ?? 'ffmpeg', probed) : undefined
        const input = inputHash(output, scene, run, font, output.format === 'mp4' && output.encoder === 'auto' ? video : undefined)
        const old = priorVariant?.outputs.find(o => o.id === id && o.format === output.format)
        if (old?.input === input && priorRoot && await verifyCopy(priorRoot, old.files, folder)) {
          records.push({id, format: output.format, input, files: old.files, reused: 'all', ...old.units && {units: {rendered: 0, reused: old.units.rendered + old.units.reused}},
            ms: Math.round(performance.now() - t0), ...old.details && {details: old.details}})
          continue
        }
        const target = join(folder, rel)
        const priorUnits = old && priorRoot ? join(priorRoot, rel) : undefined
        const result = await produce(output, scene, target, {run, map, threads: options.threads, cache, fontBytes, ffmpeg: options.ffmpeg, priorUnits, video})
        const files = await listFiles(folder, rel)
        records.push({id, format: output.format, input, files, reused: result.units?.reused ? 'partial' : 'none', ...result.units && {units: result.units},
          ms: Math.round(performance.now() - t0), ...result.details && {details: result.details}})
      }
      manifest.variants.push({id: variant.id, scene: variant.scene, data: scene.data ?? scene.source, outputs: records})
    }
    const all = manifest.variants.flatMap(v => v.outputs.flatMap(o => o.files)).sort((a, b) => a.path < b.path ? -1 : 1)
    manifest.outputHash = sha256(all.map(f => f.path + ' ' + f.sha256).join('\n'))
    for (const v of manifest.variants) for (const o of v.outputs) {
      const units = o.units ?? {rendered: o.reused === 'all' ? 0 : 1, reused: o.reused === 'all' ? 1 : 0}
      manifest.totals.rendered += units.rendered
      manifest.totals.reused += units.reused
    }
    manifest.totals.files = all.length
    manifest.totals.bytes = all.reduce((s, f) => s + f.bytes, 0)
    manifest.totals.ms = Math.round(performance.now() - started)
    await writeFile(join(folder, 'run.json'), JSON.stringify(manifest, null, 1) + '\n', {flag: 'wx'})
    return manifest
  } catch (error) {
    // The folder was created exclusively by this call, so removing it removes only this run's files.
    await rm(folder, {recursive: true, force: true})
    if (error instanceof RecipeError) throw new RunFault('invalid_input', error.message)
    throw error
  }
}
export {RunFault}

interface ProduceContext {
  run: RunRecipe
  map: ReturnType<typeof features>
  threads?: number
  cache: RunCache
  fontBytes: Map<string, Uint8Array>
  ffmpeg?: string
  /** Folder or file of the same output in the reused run, for unit-level reuse. */
  priorUnits?: string
  /** MP4 encoder resolved before hashing. */
  video?: string
}

/** The encoder an mp4 output uses. `auto` is h264_nvenc only when it encodes a frame of this size; the probe is shared by outputs of one size. */
async function mp4Encoder(choice: unknown, settings: {width: number; height: number; fps: number}, ffmpeg: string, memo: Map<string, Promise<string>>) {
  const {pickEncoder} = await import('./videoCodec')
  const key = `${settings.width}x${settings.height}@${settings.fps}`
  if (choice !== 'auto') return choice === 'h264_nvenc' ? 'h264_nvenc' : 'libx264'
  let found = memo.get(key)
  if (!found) memo.set(key, found = pickEncoder('auto', ffmpeg, settings))
  return await found
}

async function produce(output: RunOutput, scene: Production, target: string, ctx: ProduceContext): Promise<{details?: Record<string, unknown>; units?: {rendered: number; reused: number}}> {
  const o = optionsOf(output) as Record<string, any>
  switch (output.format) {
    case 'gif': case 'apng': {
      if (output.format==='gif' && scene.settings.background==='transparent')
        throw new RunFault('invalid_input','Use APNG for transparent animation.')
      const {writePlanetAnimation}=await import('./animation')
      return {details:await writePlanetAnimation(scene,output.format,target)}
    }
    case 'png': {
      const [{createRenderer}, {png}] = await Promise.all([import('./render'), import('./png')])
      const {width, height} = scene.settings
      await writeFile(target, png(width, height, createRenderer(scene).render(0)), {flag: 'wx'})
      return {details: {width, height, frame: 0}}
    }
    case 'frames': {
      const {writeSequence} = await import('./sequence')
      await mkdir(target)
      let reuse: {index: SequenceIndex; folder: string} | undefined
      if (ctx.priorUnits) try { reuse = {index: JSON.parse(await readFile(join(ctx.priorUnits, 'sequence.json'), 'utf8')), folder: ctx.priorUnits} } catch {}
      const result = await writeSequence(scene, target, {threads: o.threads ?? ctx.threads, reuse, ffmpeg: o.ffmpeg ?? 'never', container: o.container, ffmpegPath: ctx.ffmpeg})
      return {units: {rendered: result.rendered, reused: result.reused}, details: {frames: result.frames.length, sequence: result.sequence, fps: result.fps,
        encode: {ran: result.encode!.ran, file: result.encode!.file, reason: result.encode!.reason, argv: result.encode!.argv}}}
    }
    case 'mp4': case 'webm': {
      const [{encodeCpuFrames, mp4Args}, {probeVideoEncoder, videoArgs, webmArgs}] = await Promise.all([import('./ffmpeg'), import('./videoCodec')])
      const encoder = output.format === 'webm' ? 'libvpx-vp9' : (ctx.video ?? (o.encoder === 'h264_nvenc' ? 'h264_nvenc' : 'libx264')) as VideoEncoder
      const ffmpeg = ctx.ffmpeg ?? 'ffmpeg'
      if (!await probeVideoEncoder(encoder, ffmpeg, scene.settings)) throw new RunFault('encoder_unavailable', output.format.toUpperCase() + ' needs FFmpeg with ' + encoder + ' on PATH')
      const args = encoder === 'libvpx-vp9' ? webmArgs : mp4Args(videoArgs[encoder])
      await encodeCpuFrames(scene, [...args, '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1'], target, {ffmpeg, threads: o.threads ?? ctx.threads})
      return {details: {encoder, frames: frameCount(scene.settings), fps: scene.settings.fps}}
    }
    case 'poster': {
      const {writePoster} = await import('./poster')
      const result = await writePoster(scene, target, o)
      return {details: {width: result.width, height: result.height, dpi: result.dpi, channels: result.channels, view: result.view}}
    }
    case 'tiles': {
      const {writePosterTiles} = await import('./poster')
      await mkdir(target)
      let reuse: {index: PosterTileIndex; folder: string} | undefined
      if (ctx.priorUnits) try { reuse = {index: JSON.parse(await readFile(join(ctx.priorUnits, 'tiles.json'), 'utf8')), folder: ctx.priorUnits} } catch {}
      const result = await writePosterTiles(scene, target, o, reuse)
      return {units: {rendered: result.rendered, reused: result.reused}, details: {width: result.width, height: result.height, dpi: result.dpi, tiles: result.tiles.length}}
    }
    case 'map-svg': case 'map-pdf': {
      const {mapDocument} = await import('./mapDocument')
      const {font, halos, ...page} = o
      // PDF applies the print transform to images and vectors at encoding.
      // Feed that writer original sRGB pixels so relief is mapped exactly once.
      const colour = output.format === 'map-pdf' ? 'srgb' : page.colour
      const built = mapDocument(scene, {...page, colour, points: ctx.map.points, lines: ctx.map.lines, title: page.title ?? ctx.map.title, meshKey: meshDigest(scene) + elevationDigest(scene)}, ctx.cache.layers)
      trimLayers(ctx.cache.layers)
      const layers = {built: built.layers.filter(l => !l.cached).map(l => l.id), cached: built.layers.filter(l => l.cached).map(l => l.id)}
      if (output.format === 'map-svg') {
        const [{vectorSvg}, {pngWithMetadata}] = await Promise.all([import('./vector'), import('./pngStream')])
        await writeFile(target, vectorSvg(built.doc, im => pngWithMetadata(im.width, im.height, im.pixels, im.channels)), {flag: 'wx'})
        return {details: {layers, labels: built.labels, pageMm: [round(built.doc.width*25.4/72), round(built.doc.height*25.4/72)]}}
      }
      const [{vectorPdf}, {parseFont}] = await Promise.all([import('./pdf'), import('./fonts')])
      const parsed = typeof font === 'string' ? parseFont(ctx.fontBytes.get(font)!) : undefined
      const pdf = vectorPdf(built.doc, {deflate: b => deflateSync(b, {level: 9}), font: parsed, colour: o.colour, halos})
      await writeFile(target, pdf.bytes, {flag: 'wx'})
      return {details: {layers, labels: built.labels, font: pdf.font, textRuns: pdf.textRuns, missingGlyphs: pdf.missingGlyphs,
        pageMm: [round(built.doc.width*25.4/72), round(built.doc.height*25.4/72)]}}
    }
    case 'gltf': {
      const [{gltfDisplacement}, {png}] = await Promise.all([import('./gltfDisplacement'), import('./png')])
      await writeFile(target, gltfDisplacement(scene, {encode: png, encodeHeight: png, mode: o.mode}), {flag: 'wx'})
      return {details: {mode: o.mode ?? 'mesh', segments: scene.settings.segments}}
    }
    case 'glb': {
      const {glb} = await import('./models')
      await writeFile(target, glb(scene), {flag: 'wx'})
      return {}
    }
    case 'snapshot': {
      const {snapshotGlb} = await import('./snapshot')
      let bytes: Uint8Array
      try { bytes = snapshotGlb(ctx.run.snapshot as never, o) } catch (error) { throw new RunFault('invalid_input', 'snapshot: ' + (error as Error).message) }
      await writeFile(target, bytes, {flag: 'wx'})
      return {details: {data: (ctx.run.snapshot as {data?: string}).data}}
    }
  }
}

const round = (v: number) => Math.round(v*10)/10
function trimLayers(layers: Map<string, VectorLayer>) {
  while (layers.size > 64) layers.delete(layers.keys().next().value!)
}
