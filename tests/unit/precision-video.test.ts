import {expect, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {runProduction} from '../../src/production/run'
import {pickEncoder, probeVideoEncoder} from '../../src/production/videoCodec'

const ffmpeg = spawnSync('ffmpeg', ['-version'], {windowsHide: true}).status === 0
const ffprobe = spawnSync('ffprobe', ['-version'], {windowsHide: true}).status === 0
const settings = {width: 128, height: 128, fps: 4}
const recipe = (encoder: string | undefined, name: string, size = 128) => ({format: 'orbcraft-run/1', name,
  scene: {segments: 16, seed: 5, width: size, height: size, fps: 4, seconds: 0.5}, variants: [{id: 'v', patch: {}}],
  outputs: [{format: 'mp4', ...encoder && {encoder}}]})
const codecOf = (path: string) => {
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', path], {encoding: 'utf8', windowsHide: true})
  return probe.stdout.trim()
}

test('pickEncoder with frame settings resolves auto and rejects an unavailable explicit codec', async () => {
  const missing = join(tmpdir(), 'orbcraft-ffmpeg-missing', 'ffmpeg')
  expect(await pickEncoder(undefined, missing, settings)).toBe('libx264')
  expect(await pickEncoder('auto', missing, settings)).toBe('libx264')
  await expect(pickEncoder('h264_nvenc', missing, settings)).rejects.toThrow('unavailable')
})

test('run mp4 reports encoder_unavailable when FFmpeg is missing, also for auto', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orbcraft-run-none-'))
  const missing = join(root, 'missing', 'ffmpeg')
  try {
    for (const encoder of ['auto', 'libx264', 'h264_nvenc'])
      await expect(runProduction(recipe(encoder, 'r-' + encoder), {directory: root, ffmpeg: missing})).rejects.toMatchObject({code: 'encoder_unavailable'})
  } finally {await rm(root, {recursive: true, force: true})}
})

test.skipIf(!ffmpeg || !ffprobe)('run mp4 encoder auto takes working H.264 NVENC and otherwise libx264', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orbcraft-run-auto-'))
  try {
    for (const size of [128, 256]) {
      const frame = {width: size, height: size, fps: 4}
      const nvenc = await probeVideoEncoder('h264_nvenc', 'ffmpeg', frame)
      const expected = nvenc ? 'h264_nvenc' : 'libx264'
      const auto = await runProduction(recipe('auto', 'auto-' + size, size), {directory: root})
      const out = auto.variants[0].outputs[0]
      expect(out.details!.encoder).toBe(expected)
      expect(codecOf(join(root, 'auto-' + size, 'v', 'mp4.mp4'))).toBe('h264')
      // The decision is part of the input hash, so a run reused on a machine that decides otherwise re-encodes.
      const plain = await runProduction(recipe('libx264', 'x264-' + size, size), {directory: root})
      expect(plain.variants[0].outputs[0].details!.encoder).toBe('libx264')
      expect(out.input === plain.variants[0].outputs[0].input).toBe(false)
      const again = await runProduction(recipe('auto', 'auto-again-' + size, size), {directory: root, reuse: 'auto-' + size})
      expect(again.variants[0].outputs[0].reused).toBe('all')
      const explicit = runProduction(recipe('h264_nvenc', 'nv-' + size, size), {directory: root})
      if (nvenc) expect((await explicit).variants[0].outputs[0].details!.encoder).toBe('h264_nvenc')
      else await expect(explicit).rejects.toMatchObject({code: 'encoder_unavailable'})
    }
  } finally {await rm(root, {recursive: true, force: true})}
}, 90000)
