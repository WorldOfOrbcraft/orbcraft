import {activeAt, position} from './systemMotion'
import type {SystemScene} from './systemTypes'

const sampleRate = 24_000
const blockSize = 256
const headerSize = 44
const frameSize = 4
const tau = 2 * Math.PI

function nameHash(name: string): number {
  let hash = 2166136261
  for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 16777619)
  return hash >>> 0
}

/** Artistic sonification of the scene's motion, synthesized as stereo PCM16 WAV. */
export function systemAudio(scene: SystemScene): Uint8Array {
  const frames = Math.round(scene.duration * sampleRate)
  if (!Number.isFinite(scene.duration) || scene.duration < 0 || scene.duration > 60 || scene.bodies.length > 64) {
    throw new RangeError('System audio requires a duration of 0–60 seconds and at most 64 bodies')
  }

  const dataSize = frames * frameSize
  const bytes = new Uint8Array(headerSize + dataSize)
  const wav = new DataView(bytes.buffer)
  wav.setUint32(0, 0x52494646) // RIFF
  wav.setUint32(4, bytes.length - 8, true)
  wav.setUint32(8, 0x57415645) // WAVE
  wav.setUint32(12, 0x666d7420) // fmt
  wav.setUint32(16, 16, true)
  wav.setUint16(20, 1, true) // PCM
  wav.setUint16(22, 2, true)
  wav.setUint32(24, sampleRate, true)
  wav.setUint32(28, sampleRate * frameSize, true)
  wav.setUint16(32, frameSize, true)
  wav.setUint16(34, 16, true)
  wav.setUint32(36, 0x64617461) // data
  wav.setUint32(40, dataSize, true)

  if (scene.bodies.length === 0) return bytes

  const horizontalSpan = scene.span * (scene.width / scene.height)
  const voices = scene.bodies.map(body => {
    const hash = nameHash(body.name)
    const size = Math.min(1, Math.log10(Math.max(1, body.radius)) / 9)
    const speed = Math.min(1, Math.log10(1 + Math.hypot(body.vx, body.vy, body.vz)) / 6)
    const frequency = 110 * 2 ** (2 * (1 - size) + 0.5 * speed + (hash & 15) / 48)
    const step = tau * frequency / sampleRate
    return {body, step, phase: tau * hash / 2 ** 32, recurrence: 2 * Math.cos(step)}
  })
  const left = new Float64Array(blockSize)
  const right = new Float64Array(blockSize)
  const fadeFrames = Math.max(1, Math.min(sampleRate * 0.01, (frames - 1) / 2))
  const scale = 0.85 * 32767 / voices.length

  for (let start = 0; start < frames; start += blockSize) {
    const count = Math.min(blockSize, frames - start)
    left.fill(0)
    right.fill(0)
    for (const {body, step, phase, recurrence} of voices) {
      const angle = phase + step * start
      // Re-anchor the oscillator every block to bound numerical drift.
      let sample = Math.sin(angle)
      let previous = Math.sin(angle - step)
      const startTime = start / sampleRate
      const endTime = (start + count) / sampleRate
      const [x0,,z0]=position(body,startTime)
      const [x1,,z1]=position(body,endTime)
      const startPan = Math.max(-1, Math.min(1, x0 / horizontalSpan * 2))
      const endPan = Math.max(-1, Math.min(1, x1 / horizontalSpan * 2))
      const startDepth = 1 / (1 + Math.max(0, -z0 / scene.span))
      const endDepth = 1 / (1 + Math.max(0, -z1 / scene.span))
      let leftGain = startDepth * Math.sqrt((1 - startPan) / 2)
      let rightGain = startDepth * Math.sqrt((1 + startPan) / 2)
      const leftDelta = (endDepth * Math.sqrt((1 - endPan) / 2) - leftGain) / count
      const rightDelta = (endDepth * Math.sqrt((1 + endPan) / 2) - rightGain) / count
      for (let i = 0; i < count; i++) {
        if (activeAt(body, (start + i) / sampleRate)) {
          left[i] += sample * leftGain
          right[i] += sample * rightGain
        }
        const next = recurrence * sample - previous
        previous = sample
        sample = next
        leftGain += leftDelta
        rightGain += rightDelta
      }
    }
    for (let i = 0; i < count; i++) {
      const frame = start + i
      const gain = scale * Math.min(1, frame / fadeFrames, (frames - 1 - frame) / fadeFrames)
      const offset = headerSize + frame * frameSize
      wav.setInt16(offset, Math.round(left[i] * gain), true)
      wav.setInt16(offset + 2, Math.round(right[i] * gain), true)
    }
  }
  return bytes
}
