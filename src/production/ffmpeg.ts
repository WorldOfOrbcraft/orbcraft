import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {renderFrames} from './frames'
import type {Production} from './scene'
import {frameCount} from './timeline'

export const x264Args = ['-c:v','libx264','-crf','17','-pix_fmt','yuv420p']
export const mp4Args = (encoder: string[]) => [...encoder, '-movflags', '+faststart']

/** Supply pooled CPU frames to one encoder. Wait for its handles to close before the host cleans up. */
export async function encodeCpuFrames(scene: Production, args: string[], path: string,
  options: {ffmpeg?: string; threads?: number} = {}, single = false) {
  const {width, height, fps} = scene.settings
  const child = spawn(options.ffmpeg ?? 'ffmpeg', ['-v','error','-n','-f','rawvideo','-pix_fmt','rgba','-s',width+'x'+height,
    '-r',String(fps),'-i','pipe:0','-an',...args,path], {stdio: ['pipe','ignore','inherit'], windowsHide: true})
  const stop = new AbortController(), {signal} = stop
  const fail = (error: Error) => stop.abort(error)
  let ended = false
  // A rejected events.once(child, 'close') can be unhandled while the first frame is still rendering.
  // Observe error immediately and keep close as a completion-only promise.
  child.on('error', fail)
  child.stdin.on('error', fail)
  const closed = new Promise<void>(resolve => child.once('close', code => {
    if (!ended || code !== 0) fail(Error('FFmpeg failed for ' + path))
    resolve()
  }))
  try {
    if (child.pid === undefined) await closed
    signal.throwIfAborted()
    const frames = renderFrames(scene, single ? 1 : frameCount(scene.settings), {
      threads: options.threads, manualRelease: true, signal,
    })
    for await (const frame of frames) {
      signal.throwIfAborted()
      const chunk = Buffer.from(frame.pixels.buffer, frame.pixels.byteOffset, frame.pixels.byteLength)
      if (!child.stdin.write(chunk, () => frame.release())) await once(child.stdin, 'drain', {signal})
    }
    ended = true
    child.stdin.end()
    await closed
    signal.throwIfAborted()
  } catch (error) {
    const reason = signal.aborted ? signal.reason : error
    if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) child.kill()
    await closed
    throw reason
  }
}
