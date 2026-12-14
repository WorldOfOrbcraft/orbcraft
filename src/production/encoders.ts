import {spawn, execFile} from 'node:child_process'
import {once} from 'node:events'
import {mkdirSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {crc32} from 'node:zlib'
import {albedo, frameCount, glb, heightmap, obj, quad, stl, type Production} from './index'
import type {Exporter, ExportContext} from './plugins'
import {renderFrames} from './frames'
import {png} from './png'
import {encodeNative} from './wgpu'
import {gltfPbr} from './gltf'
import {lodChain} from './lod'
import {cubemap, equirect, mipChain, normalMap, ormMap} from './textures'
import {ktx2, threeMF, usdz} from './containers'
import {compose} from './compose'
export type {Exporter, ExportContext} from './plugins'

export type VideoEncoder = 'libx264' | 'h264_nvenc' | 'hevc_nvenc' | 'av1_nvenc'
export interface EncoderOptions {
  /** MP4 encoder. `auto` picks the first working NVENC H.264, else libx264. Default libx264. */
  video?: VideoEncoder | 'auto'
  /** Frame render threads for video and sequences (see `renderFrames`). */
  threads?: number
  ffmpeg?: string
  /**
   * Frame source for video: 'auto' (default) renders on the native GPU (`native/wgpu`, src/production/wgpu.ts) when it
   * is built and finds a hardware adapter, else on CPU threads; 'cpu' always uses the Rust raster.
   */
  gpu?: 'auto' | 'cpu'
}

const videoArgs: Record<VideoEncoder,string[]> = {
  libx264: ['-c:v','libx264','-crf','17','-pix_fmt','yuv420p'],
  h264_nvenc: ['-c:v','h264_nvenc','-preset','p5','-tune','hq','-rc','vbr','-cq','19','-b:v','0','-pix_fmt','yuv420p'],
  hevc_nvenc: ['-c:v','hevc_nvenc','-preset','p5','-tune','hq','-rc','vbr','-cq','21','-b:v','0','-pix_fmt','yuv420p','-tag:v','hvc1'],
  av1_nvenc: ['-c:v','av1_nvenc','-preset','p5','-rc','vbr','-cq','28','-b:v','0','-pix_fmt','yuv420p'],
}

const probes = new Map<string,Promise<Record<VideoEncoder,{listed: boolean, working: boolean}>>>()
/**
 * Which MP4 encoders this FFmpeg lists and which actually encode one frame. An NVENC encoder can be
 * listed without a usable GPU or driver, so only `working` means it can be selected.
 */
export function probeVideoEncoders(ffmpeg = 'ffmpeg') {
  let probe = probes.get(ffmpeg)
  if (!probe) {
    const run = (args: string[]) => new Promise<string | null>(resolve =>
      execFile(ffmpeg,args,{windowsHide:true,timeout:20000},(error,stdout) => resolve(error ? null : stdout)))
    probe = (async () => {
      const list = await run(['-hide_banner','-encoders']) ?? ''
      const names = Object.keys(videoArgs) as VideoEncoder[]
      const entries = await Promise.all(names.map(async name => {
        const listed = new RegExp('\\s'+name+'\\s').test(list)
        const working = listed && await run(['-hide_banner','-v','error','-f','lavfi','-i','color=c=black:s=256x256:d=0.1',
          '-frames:v','1',...videoArgs[name],'-f','null','-']) !== null
        return [name,{listed,working}] as const
      }))
      return Object.fromEntries(entries) as Record<VideoEncoder,{listed: boolean, working: boolean}>
    })()
    probes.set(ffmpeg,probe)
  }
  return probe
}

async function pickEncoder(choice: EncoderOptions['video'], ffmpeg: string): Promise<VideoEncoder> {
  if (!choice || choice === 'libx264') return 'libx264'
  const probe = await probeVideoEncoders(ffmpeg)
  if (choice === 'auto') return probe.h264_nvenc.working ? 'h264_nvenc' : 'libx264'
  if (!probe[choice].working) throw Error('Video encoder unavailable: '+choice)
  return choice
}

function file(filename: string, build: (ctx: ExportContext) => string | Uint8Array): Exporter {
  return {filename,write(ctx) {writeFileSync(ctx.path,build(ctx),{flag:'wx'})}}
}
function transparent(scene: Production): Production {
  return {...scene, settings: {...scene.settings, background: 'transparent'}}
}

/**
 * Pipe raw RGBA frames into FFmpeg with backpressure: a frame buffer returns to the pool only after
 * the pipe has accepted it, and rendering pauses while the pipe is full.
 */
async function pipeFrames(scene: Production, args: string[], path: string, options: EncoderOptions, single = false) {
  // lib-gpu-0230 mount point: the native renderer writes into FFmpeg's stdin itself.
  if (options.gpu !== 'cpu' && await encodeNative(scene,path,args,{single,ffmpeg:options.ffmpeg})) return
  const {width,height,fps} = scene.settings
  const child = spawn(options.ffmpeg ?? 'ffmpeg',['-v','error','-n','-f','rawvideo','-pix_fmt','rgba','-s',width+'x'+height,
    '-r',String(fps),'-i','pipe:0','-an',...args,path],{stdio:['pipe','ignore','inherit'],windowsHide:true})
  const closed = once(child,'close')
  let broken: Error | undefined
  child.stdin.on('error',error => { broken = error })
  const frames = renderFrames(scene,single ? 1 : frameCount(scene.settings),{threads: options.threads, manualRelease: true})
  try {
    for await (const frame of frames) {
      if (broken) throw broken
      const chunk = Buffer.from(frame.pixels.buffer,frame.pixels.byteOffset,frame.pixels.byteLength)
      if (!child.stdin.write(chunk,() => frame.release())) await Promise.race([once(child.stdin,'drain'),closed])
    }
    child.stdin.end()
    const [code] = await closed
    if (code !== 0) throw Error('FFmpeg failed for '+path)
  } catch (error) {
    child.kill()
    await frames.return(undefined)
    throw error
  }
}

function ffmpeg(filename: string, codec: (o: EncoderOptions) => string[] | Promise<string[]>, options: EncoderOptions,
  {single = false, alpha = false, details}: {single?: boolean, alpha?: boolean, details?: (o: EncoderOptions) => Promise<Record<string,unknown>>} = {}): Exporter {
  return {filename, async write({scene,path}) {
    await pipeFrames(alpha ? transparent(scene) : scene,await codec(options),path,options,single)
    return details ? await details(options) : undefined
  }}
}

/** PNG sequence under `frames/`, indexed by `frames.json`. Frames render on worker threads. */
function sequence(options: EncoderOptions): Exporter {
  return {filename: 'frames.json', async write({scene,path}) {
    const folder = join(dirname(path),'frames')
    rmSync(folder,{recursive:true,force:true})
    mkdirSync(folder)
    const {width,height} = scene.settings, files: string[] = []
    for await (const frame of renderFrames(scene,frameCount(scene.settings),{threads: options.threads, encode: 'png'})) {
      const name = String(frame.index).padStart(5,'0')+'.png'
      writeFileSync(join(folder,name),frame.bytes!)
      files.push('frames/'+name)
    }
    writeFileSync(path,JSON.stringify({width,height,fps:scene.settings.fps,frames:files})+'\n',{flag:'wx'})
    return {frames: files.length, directory: 'frames'}
  }}
}

const portableCrc = (bytes: Uint8Array) => crc32(bytes)

/** Built-in exporters. `options` select the video encoder and thread count. */
export function createBuiltins(options: EncoderOptions = {}) {
  const ff = options.ffmpeg ?? 'ffmpeg'
  return {
    png: file('planet.png',({renderer}) => png(renderer.width,renderer.height,renderer.render())),
    quad: file('quad.png',({scene}) => png(768,768,quad(scene))),
    glb: file('planet.glb',({scene}) => glb(scene)),
    obj: file('planet.obj',({scene}) => obj(scene)),
    stl: file('planet.stl',({scene}) => stl(scene)),
    albedo: file('albedo.png',({scene}) => {
      const {width,height,pixels} = albedo(scene)
      return png(width,height,pixels)
    }),
    heightmap: {
      filename:'height.png',
      write({scene,path}) {
        const {pixels,...metadata} = heightmap(scene)
        writeFileSync(path,png(metadata.width,metadata.height,pixels),{flag:'wx'})
        return metadata
      },
    },
    mp4: ffmpeg('planet.mp4',async o => [...videoArgs[await pickEncoder(o.video,ff)],'-movflags','+faststart'],options,
      {details: async o => ({encoder: await pickEncoder(o.video,ff)})}),
    webm: ffmpeg('planet.webm',() => ['-c:v','libvpx-vp9','-crf','28','-b:v','0','-pix_fmt','yuv420p','-row-mt','1','-cpu-used','4'],options),
    webp: ffmpeg('planet.webp',() => ['-frames:v','1','-c:v','libwebp','-lossless','1'],options,{single:true}),
    // 0.23.0 additions
    pbr: {filename: 'planet-pbr.glb', write({scene,path}) {
      const lods = lodChain(scene,4).slice(1)
      writeFileSync(path,gltfPbr(scene,{encode: png, lods}),{flag:'wx'})
      return {levels: [scene,...lods].map(l => l.settings.segments), occlusion: 'illustrative'}
    }},
    normal: file('normal.png',({scene}) => { const t = normalMap(scene); return png(t.width,t.height,t.pixels) }),
    orm: {filename: 'orm.png', write({scene,path}) {
      const t = ormMap(scene)
      writeFileSync(path,png(t.width,t.height,t.pixels),{flag:'wx'})
      return {channels: {r: 'occlusion (illustrative)', g: 'roughness', b: 'metallic'}}
    }},
    equirect: {filename: 'color-equirect.png', write({scene,path}) {
      const width = Math.min(4096,4*scene.settings.segments), t = equirect(albedo(scene),width,width/2)
      writeFileSync(path,png(t.width,t.height,t.pixels),{flag:'wx'})
      return {width: t.width, height: t.height}
    }},
    'albedo-ktx2': {filename: 'albedo.ktx2', write({scene,path}) {
      const size = Math.min(4096,2**Math.ceil(Math.log2(2*scene.settings.segments)))
      writeFileSync(path,ktx2(mipChain(equirect(albedo(scene),size,size/2)).map(t => [t])),{flag:'wx'})
      return {width: size, height: size/2, vkFormat: 'R8G8B8A8_SRGB', mips: true, supercompression: 'none'}
    }},
    cubemap: {filename: 'cubemap.ktx2', write({scene,path}) {
      const size = Math.min(2048,2**Math.round(Math.log2(scene.settings.segments)))
      const faces = cubemap(albedo(scene),size).map(mipChain)
      writeFileSync(path,ktx2(faces[0].map((_,level) => faces.map(f => f[level]))),{flag:'wx'})
      return {size, faces: ['+x','-x','+y','-y','+z','-z'], vkFormat: 'R8G8B8A8_SRGB'}
    }},
    '3mf': file('planet.3mf',({scene}) => threeMF(scene,{crc: portableCrc})),
    usdz: file('planet.usdz',({scene}) => usdz(scene,{crc: portableCrc})),
    atmosphere: {filename: 'planet-atmosphere.png', write({scene,path}) {
      const {width,height} = scene.settings, shot = {fill: scene.settings.path?.[0]?.fill ?? scene.settings.fill}
      const image = compose([{scene, x: .5, y: .5, fill: shot.fill, atmosphere: {color: 0x78b4ff}, clouds: {seed: scene.settings.seed}}],
        {width, height, background: scene.settings.background, seed: scene.settings.seed})
      writeFileSync(path,png(width,height,image.pixels),{flag:'wx'})
      return {illustrative: image.illustrative}
    }},
    frames: sequence(options),
    prores: ffmpeg('planet.mov',() => ['-c:v','prores_ks','-profile:v','4444','-pix_fmt','yuva444p10le','-alpha_bits','16','-vendor','apl0'],options,{alpha:true}),
    'webm-alpha': ffmpeg('planet-alpha.webm',() => ['-c:v','libvpx-vp9','-crf','28','-b:v','0','-pix_fmt','yuva420p','-row-mt','1','-cpu-used','4','-auto-alt-ref','0'],options,{alpha:true}),
  } satisfies Record<string,Exporter>
}
export const builtins = createBuiltins()
export type Format = keyof typeof builtins
