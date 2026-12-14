// Offline video encoding with WebCodecs: every frame is drawn, wrapped in a VideoFrame straight from the canvas (no
// pixel readback) and handed to a hardware VideoEncoder when the platform has one. Frames are produced as fast as the
// encoder takes them, not in real time, so none is dropped. MediaRecorder stays the fallback (`hasWebCodecs`).
import {muxMp4, muxWebm, type MuxSample, type MuxTrack} from './webcodecsMux'

export type {MuxSample, MuxTrack} from './webcodecsMux'
export {muxMp4, muxWebm} from './webcodecsMux'

export type VideoCodecName = 'avc' | 'vp9' | 'av1'

export interface VideoSource {
  /** The canvas the renderer draws into (WebGL2, WebGPU or 2D). */
  canvas: HTMLCanvasElement | OffscreenCanvas
  draw(frame: number): void | Promise<void>
}
export interface EncodeOptions {
  width: number
  height: number
  fps: number
  frames: number
  /** Codecs to try in order; the first the encoder supports is used. Default avc, vp9, av1. */
  codecs?: readonly VideoCodecName[]
  /** Bits per second. Default 0.12 bits per pixel per frame (about 7.5 Mb/s at 1080p30). */
  bitrate?: number
  /** A key frame every so many frames. Default 2 seconds. */
  keyInterval?: number
  hardware?: HardwareAcceleration
  signal?: AbortSignal
  progress?: (fraction: number) => void
}
export interface EncodedVideo {
  blob: Blob
  codec: VideoCodecName
  /** The codec string the encoder was configured with. */
  config: string
  container: 'mp4' | 'webm'
  frames: number
  bytes: number
}

/** Whether VideoEncoder and VideoFrame exist here. A codec may still be unsupported: see `videoCodecSupport`. */
export function hasWebCodecs() {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined'
}

function avcLevel(width: number, height: number, fps: number) {
  const mbs = Math.ceil(width / 16) * Math.ceil(height / 16), rate = mbs * fps
  // [level_idc, max frame size in macroblocks, max macroblocks per second] from H.264 table A-1.
  for (const [level, frame, perSecond] of [[31, 3600, 108000], [40, 8192, 245760], [42, 8704, 522240], [50, 22080, 589824], [51, 36864, 983040], [52, 36864, 2073600]])
    if (mbs <= frame && rate <= perSecond) return level
  return 52
}
function codecStrings(codec: VideoCodecName, width: number, height: number, fps: number) {
  if (codec === 'avc') {
    const level = avcLevel(width, height, fps).toString(16).padStart(2, '0')
    return ['avc1.6400' + level, 'avc1.4d00' + level, 'avc1.4200' + level]
  }
  if (codec === 'vp9') return ['vp09.00.41.08', 'vp09.00.50.08']
  return ['av01.0.08M.08', 'av01.0.12M.08']
}

/** The first configuration of `codecs` the encoder supports for this size, or undefined. */
export async function videoCodecSupport(width: number, height: number, fps: number, codecs: readonly VideoCodecName[] = ['avc', 'vp9', 'av1'],
  hardware: HardwareAcceleration = 'no-preference', bitrate = Math.round(width * height * fps * 0.12)) {
  if (!hasWebCodecs()) return undefined
  for (const codec of codecs) for (const string of codecStrings(codec, width, height, fps)) {
    const config: VideoEncoderConfig = {codec: string, width, height, framerate: fps, bitrate, hardwareAcceleration: hardware, latencyMode: 'quality',
      ...(codec === 'avc' ? {avc: {format: 'avc'}} : {})} as VideoEncoderConfig
    try {
      const {supported} = await VideoEncoder.isConfigSupported(config)
      if (supported) return {codec, config}
    } catch {}
  }
  return undefined
}

/**
 * Draw `frames` frames of `source` and encode them: H.264 to MP4, VP9 or AV1 to WebM. The canvas must be `width` ×
 * `height`. Throws when no codec of `codecs` is supported here.
 */
export async function encodeVideo(source: VideoSource, options: EncodeOptions): Promise<EncodedVideo> {
  const {width, height, fps, frames, signal, progress} = options
  if (![width, height, fps, frames].every(v => Number.isInteger(v) && v > 0)) throw RangeError('Invalid video dimensions')
  if (source.canvas.width !== width || source.canvas.height !== height) throw RangeError('Canvas size differs from the video')
  const bitrate = options.bitrate ?? Math.round(width * height * fps * 0.12)
  const found = await videoCodecSupport(width, height, fps, options.codecs, options.hardware, bitrate)
  if (!found) throw Error('No supported WebCodecs video encoder')
  const samples: MuxSample[] = []
  let description: Uint8Array | undefined, failure: unknown
  const encoder = new VideoEncoder({
    output(chunk, metadata) {
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      samples.push({data, timestamp: chunk.timestamp, key: chunk.type === 'key'})
      const d = metadata?.decoderConfig?.description
      if (d && !description) description = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d).slice()
    },
    error(e) {failure = e},
  })
  try {
    encoder.configure(found.config)
    const key = options.keyInterval ?? fps * 2, step = 1e6 / fps
    for (let i = 0; i < frames; i++) {
      signal?.throwIfAborted()
      if (failure) throw failure
      // Back-pressure: keep a few frames queued so the encoder never starves and memory stays bounded.
      while (encoder.encodeQueueSize > 4) await new Promise(resolve => encoder.addEventListener('dequeue', resolve, {once: true}))
      await source.draw(i)
      const frame = new VideoFrame(source.canvas, {timestamp: Math.round(i * step), duration: Math.round(step), alpha: 'discard'})
      try {encoder.encode(frame, {keyFrame: i % key === 0})} finally {frame.close()}
      progress?.((i + 1) / frames)
    }
    await encoder.flush()
    if (failure) throw failure
  } finally {
    if (encoder.state !== 'closed') encoder.close()
  }
  const track: MuxTrack = {codec: found.codec, width, height, fps, description}
  const mp4 = found.codec === 'avc'
  const bytes = mp4 ? muxMp4(track, samples) : muxWebm(track, samples)
  return {blob: new Blob([bytes as Uint8Array<ArrayBuffer>], {type: mp4 ? 'video/mp4' : 'video/webm'}), codec: found.codec, config: found.config.codec,
    container: mp4 ? 'mp4' : 'webm', frames: samples.length, bytes: bytes.length}
}
