import {mkdirSync, readFileSync, writeFileSync, existsSync, statSync} from 'node:fs'
import {resolve, dirname, join} from 'node:path'
import {decodeProject} from '../editor/project'
import {prepare, inspect, fromProject, recipe, createRenderer, type Recipe} from './index'
import {builtins, type Exporter, type Format} from './encoders'
export type {Exporter, ExportContext, Format} from './encoders'
export {png} from './png'

export interface ProductionJob<F extends string = Format> {
  name: string
  project?: string
  settings?: Partial<Recipe>
  formats?: F[]
}
function validate(job: ProductionJob<string>) {
  if (!job || typeof job.name !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(job.name)) throw Error('Invalid job name')
  for (const key of Object.keys(job)) if (!['name','project','settings','formats'].includes(key)) throw Error('Unknown job field: '+key)
  if (job.project !== undefined && (typeof job.project !== 'string' || !job.project)) throw Error('Invalid project path')
  if (job.settings !== undefined && (!job.settings || typeof job.settings !== 'object' || Array.isArray(job.settings))) throw Error('Invalid settings')
  if (job.settings) recipe(job.settings)
  if (job.formats !== undefined && (!Array.isArray(job.formats) || !job.formats.length)) throw Error('Invalid formats')
}

/** Instance-local exporters. Only host code registers writers; JSON selects known names. */
export function createProducer<K extends string = never>(extra?: Record<K,Exporter>) {
  const registry = new Map<string,Exporter>(Object.entries(builtins))
  for (const [key,writer] of Object.entries<Exporter>(extra ?? {})) {
    if (!/^[a-z][a-z0-9_-]*$/.test(key) || registry.has(key)) throw Error('Invalid or duplicate format: '+key)
    if (!/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(writer.filename) || writer.filename.toLowerCase() === 'manifest.json' ||
        typeof writer.write !== 'function') throw Error('Invalid exporter: '+key)
    registry.set(key,{filename:writer.filename,write:writer.write.bind(writer)})
  }
  return async function produce(jobs: ProductionJob<K | Format>[], directory: string, root = process.cwd(), inspectOnly = false) {
    if (!Array.isArray(jobs) || !jobs.length) throw Error('Expected a non-empty job list')
    const names = new Set<string>()
    const plans = jobs.map(job => {
      validate(job)
      const folder = resolve(directory,job.name)
      if (names.has(job.name.toLowerCase()) || (!inspectOnly && existsSync(folder))) throw Error('Output already exists: '+folder)
      names.add(job.name.toLowerCase())
      const formats = new Set<string>(job.formats ?? ['png','quad','mp4','glb'])
      const writers = [...formats].map(key => {
        const writer = registry.get(key)
        if (!writer) throw Error('Unknown format: '+key)
        return writer
      })
      const outputs = writers.map(w => w.filename)
      if (new Set(outputs.map(s => s.toLowerCase())).size !== outputs.length) throw Error('Duplicate output filename')
      return {folder,writers,job,outputs}
    })
    const reports = []
    for (const {folder,writers,job,outputs} of plans) {
      const project = job.project ? decodeProject(readFileSync(resolve(root,job.project),'utf8')) : undefined
      const scene = prepare({...project && fromProject(project), ...job.settings},project?.terrain)
      const report = inspect(scene)
      if (!report.valid) throw Error('Mesh failed inspection: '+job.name)
      const metadata: Record<string,unknown> = {}
      const result = {name: job.name,project: project?.planet.id,settings: scene.settings,report,outputs,metadata}
      reports.push(result)
      if (inspectOnly) continue
      mkdirSync(directory,{recursive: true})
      mkdirSync(folder)
      let renderer: ReturnType<typeof createRenderer> | undefined
      for (const writer of writers) {
        const path = join(folder,writer.filename)
        const details = await writer.write({scene,path,get renderer() {return renderer ??= createRenderer(scene)}})
        const asset = statSync(path)
        if (!asset.isFile() || !asset.size) throw Error('Empty asset: '+path)
        if (details) metadata[writer.filename] = details
      }
      writeFileSync(join(folder,'manifest.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'})
    }
    return reports
  }
}
export const produce = createProducer()

export async function main(args: string[]) {
  const [mode,file,output] = args
  if (!mode || mode === '--help' || mode === '-h') {
    console.log('orbcraft-produce inspect jobs.json | build jobs.json output-directory')
    return
  }
  if (!file || !['inspect','build'].includes(mode) || args.length !== (mode === 'build' ? 3 : 2)) throw Error('Expected inspect jobs.json or build jobs.json output-directory')
  const jobs = JSON.parse(readFileSync(file,'utf8'))
  console.log(JSON.stringify(await produce(Array.isArray(jobs) ? jobs : [jobs],output ?? '.',dirname(resolve(file)),mode === 'inspect'),null,2))
}
