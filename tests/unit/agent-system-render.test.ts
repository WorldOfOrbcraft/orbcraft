import {expect, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createSystemRenderer, systemPixels, writeSystemVideo} from '../../src/agent/systemRender'
import type {SystemBody, SystemScene} from '../../src/agent/systemTypes'

const body = (fields: Partial<SystemBody> = {}): SystemBody => ({
  name: 'Sphere', color: '#ff0000', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, radius: 2, ...fields,
})
const scene = (fields: Partial<SystemScene> = {}): SystemScene => ({
  width: 13, height: 9, duration: 1, fps: 4, span: 9, segments: 16, background: '#112233', bodies: [], ...fields,
})
const pixel = (pixels: Uint8Array, width: number, x: number, y: number) => {
  const offset = 4 * (y * width + x)
  return Array.from(pixels.subarray(offset, offset + 4))
}

test('system pixels project metres, motion and light in the documented camera coordinates', () => {
  const input = scene({bodies: [body({vx: 3, vy: 2})]})
  const initial = systemPixels(input, 0)
  const moved = systemPixels(input, 1)
  expect(initial).toHaveLength(input.width * input.height * 4)
  expect(pixel(initial, 13, 0, 0)).toEqual([17, 34, 51, 255])
  expect(pixel(initial, 13, 5, 3)[0]).toBeGreaterThan(pixel(initial, 13, 7, 5)[0])
  expect(pixel(moved, 13, 9, 2)).toEqual(pixel(initial, 13, 6, 4))
  expect(pixel(moved, 13, 6, 4)).toEqual([17, 34, 51, 255])
  expect(input.bodies[0]).toEqual(body({vx: 3, vy: 2}))
})

test('incremental rendering is byte-exact across reversals, occlusions, depth changes and offscreen travel',()=>{
  const background=body({radius:3.7})
  const transit=body({radius:.54,vx:28,x:-14,z:4,color:'#44c4de'})
  const track=body({radius:1,color:'#8cda68',track:[[0,2,-8,1],[.3,-2,0,5],[1,2,9,0]]})
  for(const bodies of [[background],[background,transit],[track,background,transit],
    [background,body({radius:1,vz:12,z:-6,color:'#ffbb99'})]]) {
    const input=scene({width:173,height:97,bodies})
    const renderer=createSystemRenderer(input)
    for (const t of [0,.1,.3,.5,.51,.52,.75,1,1,.5,.25,0])
      expect(renderer.render(t)).toEqual(systemPixels(input,t))
  }
})

test('overlapping spheres use front surface depth at each pixel', () => {
  const large = body({radius: 5})
  const small = body({x: 4, z: 2, vz: 4, color: '#00ff00'})
  const input = scene({bodies: [large, small]})
  const pixels = systemPixels(input, 0)
  expect(pixel(pixels, 13, 9, 4)[0]).toBeGreaterThan(0)
  expect(pixel(pixels, 13, 10, 4)[1]).toBeGreaterThan(0)
  expect(systemPixels({...input, bodies: [small, large]}, 0)).toEqual(pixels)
  expect(pixel(systemPixels(input, 1), 13, 9, 4)[1]).toBeGreaterThan(0)
})

const hasFfprobe = spawnSync('ffprobe', ['-version'], {stdio: 'ignore'}).status === 0
const encoders = spawnSync('ffmpeg', ['-encoders'], {encoding: 'utf8'}).stdout ?? ''
for (const [format, encoder, codec] of [['mp4', 'libx264', 'h264'], ['webm', 'libvpx-vp9', 'vp9'],
  ['gif','gif','gif'], ['apng','apng','apng'], ['soundtrack','libx264','h264']] as const) {
  test.skipIf(!hasFfprobe || !encoders.includes(encoder) || (format==='soundtrack' && !encoders.includes('aac')))(`system video writes readable ${format} frames`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'orbcraft-system-video-'))
    try {
      const input = scene({width: 64, height: 48, span: 12, duration: 0.75, bodies: [body({vx: 8})]})
      const path = join(root, `clip.${format}`)
      const options = format === 'mp4' ? {threads: 1, encoder: 'libx264' as const} : {threads: 1}
      expect(await writeSystemVideo(input, format, path, options)).toMatchObject({encoder, frames: 3, duration: 0.75, requestedThreads: 1})
      const probe = spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries',
        'stream=codec_name,width,height,nb_read_frames,r_frame_rate', '-of', 'json', path], {encoding: 'utf8', timeout: 10000})
      expect(probe.status).toBe(0)
      if (format==='soundtrack') {
        const audio=spawnSync('ffprobe',['-v','error','-select_streams','a','-show_entries','stream=codec_name,channels','-of','json',path],{encoding:'utf8'})
        expect(JSON.parse(audio.stdout).streams).toEqual([{codec_name:'aac',channels:2}])
      }
      expect(JSON.parse(probe.stdout).streams[0]).toEqual({codec_name: codec, width: 64, height: 48, nb_read_frames: '3', r_frame_rate: '4/1'})
      const decoded = spawnSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], {timeout: 10000})
      expect(decoded.status).toBe(0)
      const frameSize = input.width * input.height
      expect(decoded.stdout).toHaveLength(frameSize * 3)
      expect(decoded.stdout.subarray(0, frameSize).equals(decoded.stdout.subarray(2 * frameSize))).toBe(false)
      const bytes = await readFile(path)
      await expect(writeSystemVideo(input, format, path, options)).rejects.toMatchObject({code: 'output_exists'})
      expect(await readFile(path)).toEqual(bytes)
    } finally {
      await rm(root, {recursive: true, force: true})
    }
  })
}
