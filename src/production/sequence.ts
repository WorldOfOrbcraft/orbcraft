import {execFile} from 'node:child_process'
import {copyFile, mkdir, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {engineFingerprint, fileDigest, hashJson, meshDigest, sha256} from './digest'
import {renderFrames} from './frames'
import type {Production} from './scene'
import {frameCount, shotAt} from './timeline'
import {mp4Args, x264Args} from './ffmpeg'
import {webmArgs} from './videoCodec'

/**
 * Deterministic PNG frame sequences. Each frame's input hash covers the kernels, the mesh buffers, the frame size,
 * background and the evaluated camera shot, so an edit that moves the camera in one second of the clip re-renders
 * only those frames. The optional FFmpeg step runs only when FFmpeg is on PATH (or given); it is never bundled.
 */
export interface SequenceFrame {
  index: number
  file: string
  /** Hash of everything that determines the frame's pixels. */
  input: string
  sha256: string
  bytes: number
}
export interface SequenceIndex {
  format: 'orbcraft-sequence/1'
  width: number
  height: number
  fps: number
  engine: ReturnType<typeof engineFingerprint>
  frames: SequenceFrame[]
  /** Hash over the frame hashes in order: equal sequences have equal values. */
  sequence: string
  encode?: EncodeRecord
}
export interface EncodeRecord {
  container: 'mp4' | 'webm'
  file: string
  /** argv after the FFmpeg executable, relative to the sequence folder. Rerun it there to rebuild the video. */
  argv: string[]
  ran: boolean
  reason?: string
  sha256?: string
  bytes?: number
}
export interface SequenceOptions {
  threads?: number
  /** A previous index and the folder holding its frames: matching frames are copied, not rendered. */
  reuse?: {index: SequenceIndex; folder: string}
  /** `auto` encodes when FFmpeg works, `never` only records the command, `require` fails without it. Default never. */
  ffmpeg?: 'auto' | 'never' | 'require'
  ffmpegPath?: string
  container?: 'mp4' | 'webm'
  signal?: AbortSignal
}
export interface SequenceResult extends SequenceIndex {
  rendered: number
  reused: number
}

const pad = (i: number) => String(i).padStart(5, '0')

/** Input hash per frame, without rendering. */
export function frameInputs(scene: Production): string[] {
  const r = scene.settings, count = frameCount(r)
  const base = {engine: engineFingerprint(), mesh: meshDigest(scene), extentM: scene.extentM, seed: r.seed,
    width: r.width, height: r.height, background: r.background}
  return Array.from({length: count}, (_, frame) => hashJson({...base, shot: shotAt(r, frame, scene.plugins)}))
}

/** FFmpeg arguments to encode the sequence in `folder` into `file`. Bit-exact flags keep muxer output stable. */
export function sequenceArgs(fps: number, container: 'mp4' | 'webm', file: string) {
  const codec = container === 'mp4' ? mp4Args(x264Args) : webmArgs
  return ['-v', 'error', '-n', '-framerate', String(fps), '-i', 'frames/%05d.png', ...codec,
    '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1', file]
}

function ffmpegRun(ffmpeg: string, argv: string[], cwd: string) {
  return new Promise<string | null>(resolve => execFile(ffmpeg, argv, {cwd, windowsHide: true, timeout: 600_000},
    (error, _stdout, stderr) => resolve(error ? String(stderr || error.message).slice(0, 400) : null)))
}
async function ffmpegWorks(ffmpeg: string) {
  return new Promise<boolean>(resolve => execFile(ffmpeg, ['-hide_banner', '-version'], {windowsHide: true, timeout: 20_000},
    error => resolve(!error)))
}

/** Write `frames/00000.png` … and `sequence.json` into an existing, empty `folder`. */
export async function writeSequence(scene: Production, folder: string, options: SequenceOptions = {}): Promise<SequenceResult> {
  const r = scene.settings, inputs = frameInputs(scene)
  await mkdir(join(folder, 'frames'))
  const previous = new Map<string, SequenceFrame>()
  if (options.reuse) for (const frame of options.reuse.index.frames) previous.set(frame.input, frame)
  const frames: SequenceFrame[] = new Array(inputs.length)
  const todo: number[] = []
  let reused = 0
  for (let i = 0; i < inputs.length; i++) {
    const prior = previous.get(inputs[i])
    if (prior && options.reuse) {
      const source = join(options.reuse.folder, prior.file)
      const check = await fileDigest(source).catch(() => undefined)
      if (check?.sha256 === prior.sha256) {
        const file = 'frames/' + pad(i) + '.png'
        await copyFile(source, join(folder, file))
        frames[i] = {index: i, file, input: inputs[i], sha256: prior.sha256, bytes: check.bytes}
        reused++
        continue
      }
    }
    todo.push(i)
  }
  for await (const frame of renderFrames(scene, inputs.length, {threads: options.threads, encode: 'png', frames: todo, signal: options.signal})) {
    const file = 'frames/' + pad(frame.index) + '.png', bytes = frame.bytes!
    await writeFile(join(folder, file), bytes, {flag: 'wx'})
    frames[frame.index] = {index: frame.index, file, input: inputs[frame.index], sha256: sha256(bytes), bytes: bytes.length}
  }
  const index: SequenceIndex = {format: 'orbcraft-sequence/1', width: r.width, height: r.height, fps: r.fps,
    engine: engineFingerprint(), frames, sequence: sha256(frames.map(f => f.sha256).join('\n'))}
  const mode = options.ffmpeg ?? 'never'
  const container = options.container ?? 'mp4'
  const file = 'sequence.' + container
  const argv = sequenceArgs(r.fps, container, file)
  const ffmpeg = options.ffmpegPath ?? 'ffmpeg'
  const encode: EncodeRecord = {container, file, argv, ran: false}
  if (mode !== 'never') {
    if (!await ffmpegWorks(ffmpeg)) {
      if (mode === 'require') throw Error('FFmpeg is not available: ' + ffmpeg)
      encode.reason = 'ffmpeg unavailable'
    } else {
      const failure = await ffmpegRun(ffmpeg, argv, folder)
      if (failure) {
        if (mode === 'require') throw Error('FFmpeg failed: ' + failure)
        encode.reason = failure
      } else Object.assign(encode, {ran: true}, await fileDigest(join(folder, file)))
    }
  } else encode.reason = 'not requested'
  index.encode = encode
  await writeFile(join(folder, 'sequence.json'), JSON.stringify(index, null, 1) + '\n', {flag: 'wx'})
  return {...index, rendered: todo.length, reused}
}
