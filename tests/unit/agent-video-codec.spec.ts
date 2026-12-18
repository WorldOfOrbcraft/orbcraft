import {expect, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {writeVideo} from '../../src/agent/video'
import {prepare} from '../../src/production/scene'
import {createBuiltins, probeVideoEncoders, type VideoEncoder} from '../../src/production/encoders'
import {probeVideoEncoder, probeVideoEncoders as codecProbe} from '../../src/production/videoCodec'

const input = {seed: 31, segments: 16, width: 64, height: 64, fps: 4, seconds: 0.6}
const ffmpeg = spawnSync('ffmpeg', ['-version'], {windowsHide: true}).status === 0
const ffprobe = spawnSync('ffprobe', ['-version'], {windowsHide: true}).status === 0

test('production retains its encoder API and probe result shape', async () => {
  const missing = join(tmpdir(), 'orbcraft-ffmpeg-missing', 'ffmpeg')
  expect(probeVideoEncoders).toBe(codecProbe)
  const video: VideoEncoder = 'hevc_nvenc'
  expect(createBuiltins({video, gpu: 'cpu'}).mp4.filename).toBe('planet.mp4')
  expect(await probeVideoEncoders(missing)).toEqual({
    libx264: {listed: false, working: false}, h264_nvenc: {listed: false, working: false},
    hevc_nvenc: {listed: false, working: false}, av1_nvenc: {listed: false, working: false},
  })
  expect(await probeVideoEncoder('libvpx-vp9', missing)).toBe(false)
})

test('video reports an unavailable encoder when FFmpeg is missing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orbcraft-no-codec-'))
  try {
    const missing = spawnSync(process.execPath, ['-e', `
      import {writeVideo} from './src/agent/video'
      import {AgentFault} from './src/agent/contracts'
      try { await writeVideo({settings:{}}, 'mp4', 'unused.mp4') }
      catch (error) { if (error instanceof AgentFault) console.log(error.code); else throw error }
    `], {env: {...process.env, PATH: root, Path: root}, encoding: 'utf8', windowsHide: true, timeout: 10000})
    expect(missing.status).toBe(0)
    expect(missing.stdout.trim()).toBe('encoder_unavailable')
  } finally {await rm(root, {recursive: true, force: true})}
})

test.skipIf(!ffmpeg || !ffprobe)('video encodes H.264 and VP9, with effective duration and no overwrite', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orbcraft-codec-'))
  try {
    const scene = prepare(input)
    for (const [format, encoder, codec, threads] of [
      ['mp4', 'libx264', 'h264', 0], ['webm', 'libvpx-vp9', 'vp9', 2],
    ] as const) {
      expect(await probeVideoEncoder(encoder)).toBe(true)
      const path = join(root, 'planet.' + format)
      expect(await writeVideo(scene, format, path, {threads})).toMatchObject({
        encoder, fps: 4, width: 64, height: 64, frames: 2, duration: 0.5,
        threads: threads || 1, requestedThreads: threads, renderWorkers: threads,
      })
      const probe = spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0',
        '-show_entries', 'stream=codec_name,width,height,nb_read_frames:format=duration', '-of', 'json', path],
      {encoding: 'utf8', windowsHide: true, timeout: 10000})
      expect(probe.status).toBe(0)
      expect(JSON.parse(probe.stdout)).toMatchObject({streams: [{codec_name: codec, width: 64, height: 64, nb_read_frames: '2'}],
        format: {duration: '0.500000'}})
      const original = await readFile(path)
      await expect(writeVideo(scene, format, path, {threads})).rejects.toMatchObject({code: 'output_exists'})
      expect(await readFile(path)).toEqual(original)
    }
  } finally {await rm(root, {recursive: true, force: true})}
}, 30000)

test.skipIf(!ffmpeg)('auto selects working H.264 NVENC or falls back to libx264', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orbcraft-codec-auto-'))
  try {
    for (const size of [64, 256]) {
      const scene = prepare({...input, width: size, height: size})
      const nvenc = await probeVideoEncoder('h264_nvenc', 'ffmpeg', scene.settings)
      const auto = await writeVideo(scene, 'mp4', join(root, `auto-${size}.mp4`), {encoder: 'auto', threads: 0})
      expect(auto.encoder).toBe(nvenc ? 'h264_nvenc' : 'libx264')
      const explicit = writeVideo(scene, 'mp4', join(root, `requested-${size}.mp4`), {encoder: 'h264_nvenc', threads: 0})
      if (nvenc) expect(await explicit).toMatchObject({encoder: 'h264_nvenc'})
      else await expect(explicit).rejects.toMatchObject({code: 'encoder_unavailable'})
    }
  } finally {await rm(root, {recursive: true, force: true})}
}, 60000)

test('video entry bundles without the production exporter barrel, browser, GPU or model exporters', async () => {
  const build = await Bun.build({entrypoints: ['./src/agent/video.ts'], target: 'node', sourcemap: 'external'})
  expect(build.success).toBe(true)
  const map = build.outputs.find(output => output.path.endsWith('.map'))!
  const {sources} = await map.json() as {sources: string[]}
  expect(sources.some(source => source.endsWith('/videoCodec.ts'))).toBe(true)
  expect(sources.filter(source => /\/(?:encoders|wgpu|webgpu|webcodecs|gltf|models|modelAssets)\.ts$/.test(source))).toEqual([])
})
