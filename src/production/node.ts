import {spawn} from 'node:child_process'
import {mkdirSync, readFileSync, writeFileSync, existsSync} from 'node:fs'
import {resolve, dirname, join} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {once} from 'node:events'
import {decodeProject} from '../editor/project'
import {prepare, inspect, render, quad, glb, obj, fromProject, frameCount, type Recipe} from './index'

type Format = 'png' | 'quad' | 'mp4' | 'glb' | 'obj'
export interface ProductionJob {
  name: string
  project?: string
  settings?: Partial<Recipe>
  formats?: Format[]
}
function validate(job: ProductionJob) {
  if (!job || typeof job.name !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(job.name)) throw Error('Invalid job name')
  for (const key of Object.keys(job)) if (!['name','project','settings','formats'].includes(key)) throw Error('Unknown job field: '+key)
  if (job.project !== undefined && (typeof job.project !== 'string' || !job.project)) throw Error('Invalid project path')
  if (job.settings !== undefined && (!job.settings || typeof job.settings !== 'object' || Array.isArray(job.settings))) throw Error('Invalid settings')
  const formats = job.formats ?? ['png','quad','mp4','glb']
  if (!Array.isArray(formats) || !formats.length || formats.some(f => !['png','quad','mp4','glb','obj'].includes(f))) throw Error('Invalid formats')
  return new Set(formats)
}
async function encode(path: string, width: number, height: number, fps: number, frames: Iterable<Uint8ClampedArray>) {
  const video = path.endsWith('.mp4')
  const child = spawn('ffmpeg',['-v','error','-n','-f','rawvideo','-pix_fmt','rgba','-s',width+'x'+height,
    '-r',String(fps),'-i','pipe:0',...(video ? ['-an','-c:v','libx264','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart'] : ['-frames:v','1','-update','1']),path],
    {stdio: ['pipe','ignore','inherit'],windowsHide: true})
  const exit = once(child,'close')
  try {
    const [[code]] = await Promise.all([exit,pipeline(frames,child.stdin)])
    if (code !== 0) throw Error('FFmpeg failed for '+path)
  } catch (error) {
    child.kill()
    throw error
  }
}

/** Jobs run in order with backpressure. No full movie buffer or implicit overwrites. */
export async function produce(jobs: ProductionJob[], directory: string, root = process.cwd(), inspectOnly = false) {
  if (!Array.isArray(jobs) || !jobs.length) throw Error('Expected a non-empty job list')
  const names = new Set<string>()
  const plans = jobs.map(job => {
    const formats = validate(job)
    const folder = resolve(directory,job.name)
    if (names.has(job.name.toLowerCase()) || (!inspectOnly && existsSync(folder))) throw Error('Output already exists: '+folder)
    names.add(job.name.toLowerCase())
    return {folder,formats,job}
  })
  const reports = []
  for (const {folder,formats,job} of plans) {
    const project = job.project ? decodeProject(readFileSync(resolve(root,job.project),'utf8')) : undefined
    const scene = prepare({...project && fromProject(project), ...job.settings},project?.terrain)
    const report = inspect(scene), r = scene.settings
    if (!report.valid) throw Error('Mesh failed inspection: '+job.name)
    const outputs = [...formats].map(format => format === 'quad' ? 'quad.png' : 'planet.'+format)
    const result = {name: job.name,project: project?.planet.id,settings: r,report,outputs}
    reports.push(result)
    if (inspectOnly) continue
    mkdirSync(directory,{recursive: true})
    mkdirSync(folder)
    const save = (file: string, bytes: Uint8Array | string) => writeFileSync(join(folder,file),bytes,{flag: 'wx'})
    if (formats.has('glb')) save('planet.glb',glb(scene))
    if (formats.has('obj')) save('planet.obj',obj(scene))
    if (formats.has('png')) await encode(join(folder,'planet.png'),r.width,r.height,1,[render(scene)])
    if (formats.has('quad')) await encode(join(folder,'quad.png'),768,768,1,[quad(scene)])
    if (formats.has('mp4')) {
      function* frames() {
        for (let i = 0; i < frameCount(r); i++) yield render(scene,i)
      }
      await encode(join(folder,'planet.mp4'),r.width,r.height,r.fps,frames())
    }
    save('manifest.json',JSON.stringify(result,null,2)+'\n')
  }
  return reports
}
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
