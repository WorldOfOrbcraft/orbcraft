import {mkdirSync, readFileSync, writeFileSync, existsSync, statSync, renameSync, rmSync} from 'node:fs'
import {resolve, dirname, join} from 'node:path'
import {createHash} from 'node:crypto'
import {decodeProject} from '../editor/project'
import {prepare, inspect, fromProject, recipe, createRenderer, type Recipe, type Production} from './index'
import {builtinPlugins, withPreset, type Exporter, type ProductionRegistry} from './plugins'
import {createBuiltins, type EncoderOptions, type Format} from './encoders'
export type {Exporter, ExportContext} from './plugins'
export {probeVideoEncoders, createBuiltins, type Format, type VideoEncoder, type EncoderOptions} from './encoders'
export {renderFrames, canThread, type FrameOptions} from './frames'
export {png} from './png'

export interface ProductionJob<F extends string = Format> {
  name: string
  project?: string
  /** Registered preset id merged under `settings`. */
  preset?: string
  settings?: Partial<Recipe>
  formats?: F[]
}
export interface ProducerOptions {
  /** Registry for sources, materials, cameras, checks, presets and exporters. Default: built-ins. */
  plugins?: ProductionRegistry
  encoders?: EncoderOptions
  /**
   * Continue interrupted runs: a folder whose manifest has the same cache key is reused unchanged, and
   * a folder with matching progress skips assets already completed. Any other existing folder is an error.
   */
  resume?: boolean
}
const jobFields = ['name','project','preset','settings','formats']
function validate(job: ProductionJob<string>) {
  if (!job || typeof job.name !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(job.name)) throw Error('Invalid job name')
  for (const key of Object.keys(job)) if (!jobFields.includes(key)) throw Error('Unknown job field: '+key)
  if (job.project !== undefined && (typeof job.project !== 'string' || !job.project)) throw Error('Invalid project path')
  if (job.preset !== undefined && typeof job.preset !== 'string') throw Error('Invalid preset')
  if (job.settings !== undefined && (!job.settings || typeof job.settings !== 'object' || Array.isArray(job.settings))) throw Error('Invalid settings')
  if (job.formats !== undefined && (!Array.isArray(job.formats) || !job.formats.length)) throw Error('Invalid formats')
}

/**
 * Expand one job over a parameter grid, e.g. `{seed: [1, 2], palette: ['ice', 'basalt']}` → four jobs
 * named `<name>-0` … `<name>-3` in row-major order (last key fastest).
 */
export function expandGrid<F extends string>(job: ProductionJob<F>, grid: Record<string, readonly unknown[]>): ProductionJob<F>[] {
  const keys = Object.keys(grid)
  if (keys.some(k => !Array.isArray(grid[k]) || !grid[k].length)) throw Error('Each grid axis needs values')
  const total = keys.reduce((n,k) => n*grid[k].length,1)
  if (total > 100000) throw RangeError('Grid too large')
  return Array.from({length: total}, (_,index) => {
    const settings: Record<string,unknown> = {...job.settings}
    let rest = index
    for (let k = keys.length-1; k >= 0; k--) {
      const values = grid[keys[k]]
      settings[keys[k]] = values[rest % values.length]
      rest = Math.floor(rest/values.length)
    }
    return {...job, name: `${job.name}-${index}`, settings: settings as Partial<Recipe>}
  })
}

const renderOnly = new Set(['width','height','fps','seconds','turns','path','camera','longitude','latitude','fill','background'])
const hash = (value: unknown) => createHash('sha256').update(typeof value === 'string' || value instanceof Uint8Array ? value : JSON.stringify(value)).digest('hex')

/** Instance-local exporters. Only host code registers writers; JSON selects known names. */
export function createProducer<K extends string = never>(extra?: Record<K,Exporter>, options: ProducerOptions = {}) {
  const plugins = options.plugins ?? builtinPlugins
  const registry = new Map<string,Exporter>(Object.entries(createBuiltins(options.encoders)))
  const add = (key: string, writer: Exporter) => {
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(key) || registry.has(key)) throw Error('Invalid or duplicate format: '+key)
    if (!/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(writer.filename) || writer.filename.toLowerCase() === 'manifest.json' ||
        typeof writer.write !== 'function') throw Error('Invalid exporter: '+key)
    registry.set(key,{filename:writer.filename,write:writer.write.bind(writer)})
  }
  for (const plugin of plugins.list('exporter')) add(plugin.id,plugin)
  for (const [key,writer] of Object.entries<Exporter>(extra ?? {})) add(key,writer)
  let cached: {key: string, scene: Production} | undefined
  return async function produce(jobs: ProductionJob<K | Format>[], directory: string, root = process.cwd(), inspectOnly = false) {
    if (!Array.isArray(jobs) || !jobs.length) throw Error('Expected a non-empty job list')
    const names = new Set<string>()
    const plans = jobs.map(job => {
      validate(job)
      const settings = recipe(withPreset(plugins,job.preset,job.settings))
      plugins.require('material',settings.palette)
      const folder = resolve(directory,job.name)
      if (names.has(job.name.toLowerCase())) throw Error('Output already exists: '+folder)
      names.add(job.name.toLowerCase())
      const formats = [...new Set<string>(job.formats ?? ['png','quad','mp4','glb'])]
      const writers = formats.map(key => {
        const writer = registry.get(key)
        if (!writer) throw Error('Unknown format: '+key)
        return writer
      })
      const outputs = writers.map(w => w.filename)
      if (new Set(outputs.map(s => s.toLowerCase())).size !== outputs.length) throw Error('Duplicate output filename')
      const projectText = job.project ? readFileSync(resolve(root,job.project),'utf8') : undefined
      const key = hash({v: 1, project: projectText && hash(projectText), preset: job.preset, settings: job.settings ?? {}, formats})
      const manifestPath = join(folder,'manifest.json'), progressPath = join(folder,'.progress.json')
      let state: 'new' | 'cached' | 'partial' = 'new'
      if (!inspectOnly && existsSync(folder)) {
        const read = (p: string) => existsSync(p) ? JSON.parse(readFileSync(p,'utf8')) : undefined
        const manifest = options.resume ? read(manifestPath) : undefined
        const progress = options.resume && !manifest ? read(progressPath) : undefined
        if (manifest?.key === key) state = 'cached'
        else if (progress?.key === key) state = 'partial'
        else throw Error('Output already exists: '+folder)
      }
      return {folder,writers,job,outputs,key,projectText,state,manifestPath,progressPath}
    })
    const reports = []
    for (const {folder,writers,job,outputs,key,projectText,state,manifestPath,progressPath} of plans) {
      if (state === 'cached') { reports.push(JSON.parse(readFileSync(manifestPath,'utf8'))); continue }
      const project = projectText ? decodeProject(projectText) : undefined
      const input = {...project && fromProject(project), ...withPreset(plugins,job.preset,job.settings)}
      const settings = recipe(input)
      const geometry = hash({p: projectText && hash(projectText), s: Object.entries(settings).filter(([k]) => !renderOnly.has(k))})
      let scene: Production
      if (cached?.key === geometry) scene = {...cached.scene, settings}
      else {
        scene = prepare(input,project?.terrain,{plugins})
        cached = {key: geometry, scene}
      }
      const report = inspect(scene)
      if (report.topology !== 'canonical') throw Error('Kernel topology differs from visitFaces: '+job.name)
      if (!report.valid) throw Error('Mesh failed inspection: '+job.name)
      const metadata: Record<string,unknown> = {}
      const result = {name: job.name,project: project?.planet.id,key,settings: scene.settings,report,outputs,metadata}
      reports.push(result)
      if (inspectOnly) continue
      mkdirSync(directory,{recursive: true})
      const progress: {key: string, done: Record<string,unknown>} = state === 'partial' ? JSON.parse(readFileSync(progressPath,'utf8')) : {key, done: {}}
      if (state === 'new') mkdirSync(folder)
      writeFileSync(progressPath,JSON.stringify(progress))
      let renderer: ReturnType<typeof createRenderer> | undefined
      for (const writer of writers) {
        const path = join(folder,writer.filename)
        if (Object.hasOwn(progress.done,writer.filename) && existsSync(path)) {
          if (progress.done[writer.filename] != null) metadata[writer.filename] = progress.done[writer.filename]
          continue
        }
        // Write under a temporary name and rename, so an interrupted asset never looks complete.
        const partial = join(folder,'.partial-'+writer.filename)
        rmSync(partial,{force: true})
        const details = await writer.write({scene,path: partial,get renderer() {return renderer ??= createRenderer(scene)}})
        const asset = statSync(partial,{throwIfNoEntry: false})
        if (!asset?.isFile() || !asset.size) throw Error('Empty asset: '+path)
        renameSync(partial,path)
        if (details) metadata[writer.filename] = details
        progress.done[writer.filename] = details ?? null
        writeFileSync(progressPath,JSON.stringify(progress))
      }
      writeFileSync(manifestPath,JSON.stringify(result,null,2)+'\n',{flag:'wx'})
      rmSync(progressPath,{force: true})
    }
    return reports
  }
}
export const produce = createProducer()

export async function main(args: string[]) {
  const resume = args.includes('--resume')
  const rest = args.filter(a => a !== '--resume')
  const [mode,file,output] = rest
  if (!mode || mode === '--help' || mode === '-h') {
    console.log('orbcraft-produce inspect jobs.json | build jobs.json output-directory [--resume]')
    return
  }
  if (!file || !['inspect','build'].includes(mode) || rest.length !== (mode === 'build' ? 3 : 2)) throw Error('Expected inspect jobs.json or build jobs.json output-directory')
  const jobs = JSON.parse(readFileSync(file,'utf8'))
  const run = resume ? createProducer(undefined,{resume}) : produce
  console.log(JSON.stringify(await run(Array.isArray(jobs) ? jobs : [jobs],output ?? '.',dirname(resolve(file)),mode === 'inspect'),null,2))
}
