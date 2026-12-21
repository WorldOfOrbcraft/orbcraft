/**
 * Measure the image quality of the MP4 encoders against the frames they were given.
 *
 *   bun tools/benchmark-video-quality.ts [size=512] [frames=24] [segments=96]
 *
 * Frames come from the CPU renderer and go to FFmpeg as raw RGBA with the arguments of `videoArgs`, the same path as
 * `runProduction`. PSNR is taken in RGB after decoding, against the original frames, with FFmpeg's `psnr` filter.
 * The `yuv420p only` row is the same comparison with no codec at all: 8-bit 4:2:0 conversion and back. It is the ceiling any
 * yuv420p encoder can reach on this content, so a codec's loss is its distance from that row, not from infinity.
 * `runProduction` with `encoder: 'auto'` is measured too and must match the encoder it reports.
 * Encoders FFmpeg lacks, or whose device is missing, are listed as skipped. No input, output file or setting is changed.
 */
import {spawnSync} from 'node:child_process'
import {createWriteStream} from 'node:fs'
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mp4Args} from '../src/production/ffmpeg'
import {renderFrames} from '../src/production/frames'
import {runProduction} from '../src/production/run'
import {prepare} from '../src/production/scene'
import {probeVideoEncoder, videoArgs, type VideoEncoder} from '../src/production/videoCodec'

const [size = 512, count = 24, segments = 96] = process.argv.slice(2).map(Number)
const fps = 12, ffmpeg = 'ffmpeg'
const scene = prepare({seed: 7, segments, width: size, height: size, fps, seconds: count / fps,
  camera: 'rig', rig: {start: {longitude: 0, latitude: 10, fill: .7}, segments: [{kind: 'orbit', seconds: count / fps, degrees: 90}]}})
const frames = Math.round(scene.settings.fps * (count / fps))

interface Row {encoder: string; bytes?: number; encodeMs?: number; psnrAvg?: number; psnrMin?: number; skipped?: string; chose?: string}

const run = (args: string[], cwd?: string) => {
  const t0 = performance.now()
  const result = spawnSync(ffmpeg, ['-hide_banner', '-nostdin', ...args], {encoding: 'utf8', windowsHide: true, cwd, timeout: 300000, maxBuffer: 1 << 26})
  return {ok: result.status === 0, stderr: result.stderr, ms: performance.now() - t0}
}

async function psnr(dir: string, video: string | null, raw: string): Promise<{avg: number; min: number}> {
  const stats = 'psnr.log'
  const rawIn = ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${size}x${size}`, '-r', String(fps), '-i', raw]
  // With no video the reference goes through the 4:2:0 conversion alone.
  const graph = video
    ? '[0:v]format=rgb24[d];[1:v]format=rgb24[r];[d][r]psnr=stats_file=' + stats
    : '[0:v]format=yuv420p,format=rgb24[d];[1:v]format=rgb24[r];[d][r]psnr=stats_file=' + stats
  const result = run([...(video ? ['-i', video] : rawIn), ...rawIn, '-lavfi', graph, '-f', 'null', '-'], dir)
  if (!result.ok) throw Error('psnr failed: ' + result.stderr.slice(-400))
  const avg = Number(/PSNR .*average:(\S+)/.exec(result.stderr)?.[1])
  const per = (await readFile(join(dir, stats), 'utf8')).split('\n').map(l => /psnr_avg:(\S+)/.exec(l)?.[1]).filter(Boolean).map(Number)
  return {avg, min: Math.min(...per.map(v => Number.isFinite(v) ? v : 99))}
}

const dir = await mkdtemp(join(tmpdir(), 'orbcraft-video-quality-'))
const raw = join(dir, 'frames.rgba')
try {
  const sink = createWriteStream(raw)
  for await (const frame of renderFrames(scene, frames, {threads: 1, manualRelease: true})) {
    if (!sink.write(Buffer.from(frame.pixels.buffer, frame.pixels.byteOffset, frame.pixels.byteLength))) await new Promise<void>(r => sink.once('drain', () => r()))
    frame.release()
  }
  await new Promise<void>(r => sink.end(r))

  const rows: Row[] = []
  const baseline = await psnr(dir, null, raw)
  rows.push({encoder: 'yuv420p only (no codec)', psnrAvg: baseline.avg, psnrMin: baseline.min})
  for (const encoder of Object.keys(videoArgs) as VideoEncoder[]) {
    if (!await probeVideoEncoder(encoder, ffmpeg, scene.settings)) { rows.push({encoder, skipped: 'not listed or no working device at this size'}); continue }
    const out = join(dir, encoder + '.mp4')
    const encoded = run(['-v', 'error', '-n', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${size}x${size}`, '-r', String(fps), '-i', raw, '-an',
      ...mp4Args(videoArgs[encoder]), '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1', out])
    if (!encoded.ok) { rows.push({encoder, skipped: encoded.stderr.slice(-200)}); continue }
    const q = await psnr(dir, out, raw)
    rows.push({encoder, bytes: (await stat(out)).size, encodeMs: Math.round(encoded.ms), psnrAvg: q.avg, psnrMin: q.min})
  }
  // The run path itself, with the recipe option that used to be ignored.
  const manifest = await runProduction({format: 'orbcraft-run/1', name: 'auto', scene: {seed: 7, segments, width: size, height: size, fps, seconds: count / fps,
    camera: 'rig', rig: {start: {longitude: 0, latitude: 10, fill: .7}, segments: [{kind: 'orbit', seconds: count / fps, degrees: 90}]}},
  variants: [{id: 'v', patch: {}}], outputs: [{format: 'mp4', encoder: 'auto'}]}, {directory: dir})
  const record = manifest.variants[0].outputs[0], file = join(dir, 'auto', 'v', 'mp4.mp4')
  const q = await psnr(dir, file, raw)
  rows.push({encoder: 'runProduction auto', chose: String(record.details?.encoder), bytes: (await stat(file)).size, encodeMs: record.ms, psnrAvg: q.avg, psnrMin: q.min})

  console.log(JSON.stringify({size, frames, segments, fps, ffmpeg: spawnSync(ffmpeg, ['-version'], {encoding: 'utf8'}).stdout.split('\n')[0]}))
  console.table(rows.map(r => ({encoder: r.encoder, chose: r.chose, KiB: r.bytes && +(r.bytes / 1024).toFixed(1), encodeMs: r.encodeMs,
    'PSNR avg dB': r.psnrAvg && +r.psnrAvg.toFixed(2), 'PSNR min dB': r.psnrMin && +r.psnrMin.toFixed(2), skipped: r.skipped})))
  const auto = rows.at(-1)!, ref = rows.find(r => r.encoder === auto.chose)
  if (ref?.psnrAvg !== undefined && Math.abs(ref.psnrAvg - auto.psnrAvg!) > 1e-9) throw Error('auto differs from the encoder it reports')
} finally {await rm(dir, {recursive: true, force: true})}
