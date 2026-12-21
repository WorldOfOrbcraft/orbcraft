import {execFile} from 'node:child_process'
import {x264Args} from './ffmpeg'

export type VideoEncoder = 'libx264' | 'h264_nvenc' | 'hevc_nvenc' | 'av1_nvenc'

export const videoArgs: Record<VideoEncoder,string[]> = {
  libx264: x264Args,
  h264_nvenc: ['-c:v','h264_nvenc','-preset','p5','-tune','hq','-rc','vbr','-cq','19','-b:v','0','-pix_fmt','yuv420p'],
  hevc_nvenc: ['-c:v','hevc_nvenc','-preset','p5','-tune','hq','-rc','vbr','-cq','21','-b:v','0','-pix_fmt','yuv420p','-tag:v','hvc1'],
  av1_nvenc: ['-c:v','av1_nvenc','-preset','p5','-rc','vbr','-cq','28','-b:v','0','-pix_fmt','yuv420p'],
}

const probes = new Map<string,Promise<Record<VideoEncoder,{listed: boolean, working: boolean}>>>()
export const webmArgs = ['-c:v','libvpx-vp9','-crf','28','-b:v','0','-pix_fmt','yuv420p','-row-mt','1','-cpu-used','4']

function run(ffmpeg: string, args: string[]) {
  return new Promise<string | null>(resolve =>
    execFile(ffmpeg,args,{windowsHide:true,timeout:20000},(error,stdout) => resolve(error ? null : stdout)))
}

async function checkEncoder(ffmpeg: string, list: string, name: VideoEncoder | 'libvpx-vp9',
  source = 'color=c=black:s=256x256:d=0.1') {
  const listed = new RegExp('\\s'+name+'\\s').test(list)
  const args = name === 'libvpx-vp9' ? webmArgs : videoArgs[name]
  const working = listed && await run(ffmpeg,['-hide_banner','-v','error','-f','lavfi','-i',source,
    '-frames:v','1',...args,'-f','null','-']) !== null
  return {listed, working}
}

/** Test one codec, without initializing other encoders or their devices. */
export async function probeVideoEncoder(name: VideoEncoder | 'libvpx-vp9', ffmpeg = 'ffmpeg',
  settings?: {width: number; height: number; fps: number}) {
  const list = await run(ffmpeg,['-hide_banner','-encoders']) ?? ''
  // RGBA preserves the requested size before FFmpeg converts to the codec's input format.
  const source = settings && `color=c=black:s=${settings.width}x${settings.height}:r=${settings.fps},format=rgba`
  return (await checkEncoder(ffmpeg,list,name,source)).working
}
/**
 * Which MP4 encoders this FFmpeg lists and which actually encode one frame. An NVENC encoder can be
 * listed without a usable GPU or driver, so only `working` means it can be selected.
 */
export function probeVideoEncoders(ffmpeg = 'ffmpeg') {
  let probe = probes.get(ffmpeg)
  if (!probe) {
    probe = (async () => {
      const list = await run(ffmpeg,['-hide_banner','-encoders']) ?? ''
      const names = Object.keys(videoArgs) as VideoEncoder[]
      const entries = await Promise.all(names.map(async name => [name,await checkEncoder(ffmpeg,list,name)] as const))
      return Object.fromEntries(entries) as Record<VideoEncoder,{listed: boolean, working: boolean}>
    })()
    probes.set(ffmpeg,probe)
  }
  return probe
}

/**
 * Resolve an MP4 encoder choice. `auto` takes h264_nvenc only when it encodes a frame, otherwise libx264.
 * With `settings` the probe uses the real frame size and tests only the requested codec (NVENC has minimum
 * sizes and initializes a device). Without them every codec is probed once on a small frame.
 */
export async function pickEncoder(choice: VideoEncoder | 'auto' | undefined, ffmpeg: string,
  settings?: {width: number; height: number; fps: number}): Promise<VideoEncoder> {
  if (!choice || choice === 'libx264') return 'libx264'
  if (settings) {
    const name = choice === 'auto' ? 'h264_nvenc' : choice
    if (await probeVideoEncoder(name, ffmpeg, settings)) return name
    if (choice === 'auto') return 'libx264'
    throw Error('Video encoder unavailable: '+choice)
  }
  const probe = await probeVideoEncoders(ffmpeg)
  if (choice === 'auto') return probe.h264_nvenc.working ? 'h264_nvenc' : 'libx264'
  if (!probe[choice].working) throw Error('Video encoder unavailable: '+choice)
  return choice
}

