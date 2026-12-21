import {spawn} from 'node:child_process'
import {lstat, writeFile, unlink} from 'node:fs/promises'
import {mp4Args} from '../production/ffmpeg'
import {probeVideoEncoder, videoArgs, webmArgs} from '../production/videoCodec'
import {AgentFault, type ExportOptions} from './contracts'
import type {SystemScene} from './systemTypes'

export type SystemVideoFormat = 'mp4' | 'webm' | 'gif' | 'apng' | 'soundtrack'
export async function encodeSystemVideo(scene: SystemScene, format: SystemVideoFormat, path: string,
  options: ExportOptions, createRenderer: () => ReturnType<typeof import('./systemRender').createSystemRenderer>) {
  if (format==='gif'||format==='apng') {
    const {width,height,fps,duration}=scene
    const {writeAnimation}=await import('../production/animation')
    const renderer=createRenderer()
    const result=await writeAnimation(format,path,width,height,fps,Math.round(duration*fps),i=>renderer.render(i/fps),renderer.dirty)
      .catch(error=>{
        if (error.code==='EEXIST') throw new AgentFault('output_exists','Choose a new animation destination.')
        throw error
      })
    return {...result,requestedThreads:options.threads??'auto'}
  }
  if (format !== 'soundtrack') return encode(scene,format,path,options,createRenderer)
  // A private intermediate in the new export folder avoids blocking on a second FFmpeg input pipe.
  const wav = path + '.audio.wav'
  const {systemAudio}=await import('./systemAudio')
  await writeFile(wav,systemAudio(scene),{flag:'wx'})
  try {
    return {...await encode(scene,'mp4',path,options,createRenderer,wav), audio:'AAC sonification'}
  } finally { await unlink(wav) }
}

async function encode(scene: SystemScene, format: 'mp4'|'webm', path: string,
  options: ExportOptions, createRenderer: () => ReturnType<typeof import('./systemRender').createSystemRenderer>, wav?:string) {
  const {width, height, fps} = scene
  const frames = Math.round(scene.duration * fps)
  if (format === 'mp4' && (width % 2 || height % 2)) {
    throw new AgentFault('invalid_input', 'MP4 requires even width and height for yuv420p.')
  }
  const exists = await lstat(path).then(() => true, (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return false
  })
  if (exists) throw new AgentFault('output_exists', 'Video output already exists. Choose a new path.')

  const autoNvenc = format === 'mp4' && options.encoder === 'auto' && await probeVideoEncoder('h264_nvenc', 'ffmpeg', scene)
  const encoder = format === 'webm' ? 'libvpx-vp9' : autoNvenc || options.encoder === 'h264_nvenc' ? 'h264_nvenc' : 'libx264'
  if (!autoNvenc && !await probeVideoEncoder(encoder, 'ffmpeg', scene)) {
    throw new AgentFault('encoder_unavailable', `${format.toUpperCase()} requires ffmpeg with working ${encoder} on PATH.`)
  }
  const codec = encoder === 'libvpx-vp9' ? webmArgs : mp4Args(videoArgs[encoder])
  const threads = options.threads === undefined ? [] : ['-threads', String(options.threads)]
  const renderer = createRenderer()
  const child = spawn('ffmpeg', ['-v', 'error', '-n', '-f', 'rawvideo', '-pix_fmt', 'rgba',
    '-s', `${width}x${height}`, '-r', String(fps), '-i', 'pipe:0', ...(wav ? ['-i', wav, '-c:a','aac'] : ['-an']), ...codec, ...threads, '-f', format, path],
  {stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true})
  let failure: Error | undefined
  child.on('error', error => { failure ??= error })
  child.stdin.on('error', error => { failure ??= error })
  const closed = new Promise<number | null>(resolve => child.once('close', resolve))

  try {
    if (child.pid === undefined) await closed
    const {buffer, byteOffset, byteLength} = renderer.pixels
    const bytes = Buffer.from(buffer, byteOffset, byteLength)
    for (let frame = 0; frame < frames; frame++) {
      if (failure) throw failure
      renderer.render(frame / fps)
      // The write callback returns ownership of this buffer for the next frame.
      await new Promise<void>((resolve, reject) => child.stdin.write(bytes, error => error ? reject(error) : resolve()))
    }
    child.stdin.end()
    const code = await closed
    if (failure) throw failure
    if (code !== 0) throw new AgentFault('export_failed', `${format.toUpperCase()} encoding failed.`)
  } catch (error) {
    child.stdin.destroy()
    if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) child.kill()
    await closed
    const reason = failure ?? error
    if ((reason as NodeJS.ErrnoException)?.code === 'ENOENT') {
      throw new AgentFault('encoder_unavailable', 'ffmpeg is unavailable on PATH.')
    }
    throw reason
  }
  return {encoder, width, height, fps, frames, duration: frames / fps, renderWorkers: 0, requestedThreads: options.threads ?? 'auto'}
}
