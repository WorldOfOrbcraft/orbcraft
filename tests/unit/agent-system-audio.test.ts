import {expect, test} from 'bun:test'
import {systemAudio} from '../../src/agent/systemAudio'
import type {SystemScene} from '../../src/agent/systemTypes'

const body = {name: 'Planet', x: 0, y: 0, z: 0, radius: 6e6, color: '#ffaabb', vx: 0, vy: 0, vz: 0}
const scene: SystemScene = {
  bodies: [body], duration: 0.125, width: 640, height: 320, fps: 30, span: 1e8, segments: 16, background: '#000000',
}

test('writes deterministic interleaved stereo PCM16 WAV with the requested duration', () => {
  const audio = systemAudio(scene)
  expect(systemAudio(scene)).toEqual(audio)
  const wav = new DataView(audio.buffer)
  expect(wav.getUint32(0)).toBe(0x52494646)
  expect(wav.getUint32(4, true)).toBe(audio.length - 8)
  expect(wav.getUint32(8)).toBe(0x57415645)
  expect(wav.getUint32(12)).toBe(0x666d7420)
  expect(wav.getUint32(16, true)).toBe(16)
  expect(wav.getUint16(20, true)).toBe(1)
  expect(wav.getUint16(22, true)).toBe(2)
  expect(wav.getUint32(24, true)).toBe(24_000)
  expect(wav.getUint32(28, true)).toBe(96_000)
  expect(wav.getUint16(32, true)).toBe(4)
  expect(wav.getUint16(34, true)).toBe(16)
  expect(wav.getUint32(36)).toBe(0x64617461)
  expect(wav.getUint32(40, true)).toBe(3000 * 4)
  expect(audio.length).toBe(44 + 3000 * 4)
  expect(wav.getInt32(44, true)).toBe(0)
  expect(wav.getInt32(audio.length - 4, true)).toBe(0)
  expect(systemAudio({...scene, bodies: []}).slice(44).every(sample => sample === 0)).toBe(true)
})

test('pans according to projected horizontal motion', () => {
  const audio = systemAudio({...scene, bodies: [{...body, x: -scene.span, vx: 2 * scene.span / scene.duration}]})
  const wav = new DataView(audio.buffer)
  const energy = (channel: number, firstFrame: number, endFrame: number) => {
    let total = 0
    for (let frame = firstFrame; frame < endFrame; frame++) {
      total += wav.getInt16(44 + frame * 4 + channel * 2, true) ** 2
    }
    return total
  }
  expect(energy(0, 250, 750)).toBeGreaterThan(5 * energy(1, 250, 750))
  expect(energy(1, 2250, 2750)).toBeGreaterThan(5 * energy(0, 2250, 2750))
  expect(energy(0, 250, 750)).toBeGreaterThan(0)
  expect(energy(1, 2250, 2750)).toBeGreaterThan(0)
})

test('sampled motion pans from the far left to the far right',()=>{
  const audio=systemAudio({...scene,bodies:[{...body,x:-2e8,track:[[0,-2e8,0,0],[.125,2e8,0,0]]}]})
  const pcm=new DataView(audio.buffer)
  for (let i=300;i<440;i++) {
    expect(pcm.getInt16(44+i*4+2,true)).toBe(0)
    expect(pcm.getInt16(44+(3000-i)*4,true)).toBe(0)
  }
})

test('keeps headroom when all 64 voices reinforce for 60 seconds', () => {
  const audio = systemAudio({
    ...scene, duration: 60, bodies: Array.from({length: 64}, () => ({...body, x: scene.span})),
  })
  expect(audio.length).toBe(44 + 60 * 24_000 * 4)
  const wav = new DataView(audio.buffer)
  let peak = 0
  for (let offset = 44; offset < audio.length; offset += 2) {
    peak = Math.max(peak, Math.abs(wav.getInt16(offset, true)))
  }
  expect(peak).toBeGreaterThan(27_000)
  expect(peak).toBeLessThanOrEqual(Math.round(0.85 * 32767))
})
