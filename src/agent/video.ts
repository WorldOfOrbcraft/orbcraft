import {lstat} from 'node:fs/promises'
import {availableParallelism} from 'node:os'
import {encodeCpuFrames, mp4Args} from '../production/ffmpeg'
import {canThread} from '../production/frames'
import type {Production} from '../production/scene'
import {frameCount} from '../production/timeline'
import {pickEncoder, probeVideoEncoder, videoArgs, webmArgs} from '../production/videoCodec'
import {AgentFault} from './contracts'

export async function writeVideo(scene: Production, format: 'mp4' | 'webm', path: string,
  options: {encoder?: 'libx264' | 'auto' | 'h264_nvenc'; threads?: number} = {}): Promise<Record<string, unknown>> {
  const exists = await lstat(path).then(() => true, (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return false
  })
  if (exists) throw new AgentFault('output_exists', 'Video output already exists. Choose a new path.')
  const autoNvenc = format === 'mp4' && options.encoder === 'auto' && await pickEncoder('auto', 'ffmpeg', scene.settings) === 'h264_nvenc'
  const encoder = format === 'webm' ? 'libvpx-vp9' : autoNvenc || options.encoder === 'h264_nvenc' ? 'h264_nvenc' : 'libx264'
  if (!autoNvenc && !await probeVideoEncoder(encoder, 'ffmpeg', scene.settings)) {
    throw new AgentFault('encoder_unavailable', `${format.toUpperCase()} requires ffmpeg with working ${encoder} on PATH.`)
  }

  const {fps, width, height} = scene.settings
  const frames = frameCount(scene.settings)
  const requested = options.threads ?? Math.min(8, Math.max(1, availableParallelism() - 1))
  const workerLimit = canThread(scene) ? Math.min(requested, frames) : 0
  const renderWorkers = workerLimit > 1 ? workerLimit : 0
  const args = encoder === 'libvpx-vp9' ? webmArgs : mp4Args(videoArgs[encoder])
  try {
    await encodeCpuFrames(scene, args, path, {threads: workerLimit})
  } catch (error) {
    if (error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new AgentFault('encoder_unavailable', 'ffmpeg is unavailable on PATH.')
    }
    throw error
  }
  return {encoder, fps, frames, width, height, duration: frames / fps,
    threads: renderWorkers || 1, renderWorkers, requestedThreads: options.threads ?? 'auto'}
}
