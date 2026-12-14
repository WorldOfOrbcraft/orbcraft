import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {pipeline} from 'node:stream/promises'
import {writeFileSync} from 'node:fs'
import {albedo, frameCount, glb, heightmap, obj, quad, stl, type Production, type createRenderer} from './index'
import {png} from './png'

export interface ExportContext {
  scene: Production
  renderer: ReturnType<typeof createRenderer>
  /** Absolute destination selected by the producer. */
  path: string
}
export interface Exporter {
  filename: string
  write: (context: ExportContext) => void | Record<string,unknown> | Promise<void | Record<string,unknown>>
}

function file(filename: string, build: (ctx: ExportContext) => string | Uint8Array): Exporter {
  return {filename,write(ctx) {writeFileSync(ctx.path,build(ctx),{flag:'wx'})}}
}
function ffmpeg(filename: string, codec: string[], single = false): Exporter {
  return {filename, async write({scene,renderer,path}) {
    const {width,height,fps} = scene.settings
    const child = spawn('ffmpeg',['-v','error','-n','-f','rawvideo','-pix_fmt','rgba','-s',width+'x'+height,
      '-r',String(fps),'-i','pipe:0','-an',...codec,path],{stdio:['pipe','ignore','inherit'],windowsHide:true})
    function* frames() {
      const count = single ? 1 : frameCount(scene.settings)
      for (let i = 0; i < count; i++) yield renderer.render(i)
    }
    try {
      const [[code]] = await Promise.all([once(child,'close'),pipeline(frames(),child.stdin)])
      if (code !== 0) throw Error('FFmpeg failed for '+path)
    } catch (error) {
      child.kill()
      throw error
    }
  }}
}

export const builtins = {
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
  mp4: ffmpeg('planet.mp4',['-c:v','libx264','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart']),
  webm: ffmpeg('planet.webm',['-c:v','libvpx-vp9','-crf','28','-b:v','0','-pix_fmt','yuv420p','-row-mt','1','-cpu-used','4']),
  webp: ffmpeg('planet.webp',['-frames:v','1','-c:v','libwebp','-lossless','1'],true),
} satisfies Record<string,Exporter>
export type Format = keyof typeof builtins
