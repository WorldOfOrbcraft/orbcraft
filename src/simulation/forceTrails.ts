import {RAD} from '../core/angles'
import {mulberry32} from '../core/random'
import {destinationByAngle} from '../core/sphereMath'

export type TrailStyle = 'meteor' | 'fire' | 'spark' | 'ash' | 'spray' | 'cloud' | 'ice' | 'dust' | 'lightning' | 'lava'

interface ForceTrailEvent {
  kind: string
  lon: number
  lat: number
  radiusDeg: number
  strength: number
  bearingDeg?: number
  spin?: number
}

type EmitTrail = (lon: number, lat: number, altitude: number, size: number, opacity: number, style: TrailStyle) => void

/** Animation seconds between a launch and the instant its impact reaches the surface. */
export const impactDelay = 0.58
const touchdown = impactDelay
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))

const lives: ReadonlyMap<string, number> = new Map([
  ['impact', 3.5], ['volcano', 4.4], ['storm', 5.5], ['tsunami', 3.7],
  ['rift', 2.3], ['quake', 2.1], ['uplift', 2.6], ['erode', 2.5],
  ['cool', 2.7], ['heat', 2.7],
])

/** Analytic visual trajectories in body-fixed degrees. Sample at elapsed seconds; no frame history is required. */
export function createForceTrails(event: ForceTrailEvent, seed: number): {
  life: number
  sample(seconds: number, emit: EmitTrail): void
} {
  const {kind, lon, lat, radiusDeg, strength, bearingDeg, spin} = event
  if (!lives.has(kind) || ![lon, lat, radiusDeg, strength].every(Number.isFinite)
      || Math.abs(lat) > 90 || radiusDeg <= 0 || strength <= 0) {
    return {life: 0, sample() {}}
  }

  const life = lives.get(kind)!
  const center = [lon, lat]
  const radius = clamp(radiusDeg, 0.03, 55) * RAD
  const power = clamp(strength, 0, 1)
  const bearing = Number.isFinite(bearingDeg) ? bearingDeg! : 245
  // Compass bearings increase clockwise, while positive spin is counterclockwise.
  const rotation = (spin ?? (lat < 0 ? -1 : 1)) < 0 ? 1 : -1

  // Each particle index has fixed noise, so intermittent calls and seeking give the same frame.
  const random = mulberry32(seed)
  const particles = Array.from({length: 144}, () => ({
    heading: random() * 360,
    spread: random(),
    height: random(),
    lag: random(),
  }))

  return {life, sample(seconds, emit) {
    if (!Number.isFinite(seconds) || seconds < 0 || seconds >= life) return
    const progress = seconds / life
    const fade = 1 - progress
    const visible = clamp(5 * fade, 0, 1) * (0.3 + 0.7 * power)

    function draw(heading: number, distance: number, altitude: number, size: number, opacity: number, style: TrailStyle) {
      if (opacity <= 0) return
      const [x, y] = destinationByAngle(center, heading, distance)
      emit(x, y, altitude, size * (0.65 + 0.35 * power), clamp(opacity * visible, 0, 1), style)
    }

    function fragments(age: number, duration: number, count: number, style: TrailStyle) {
      for (let i = 0; i < count; i++) {
        const {heading, spread, height, lag} = particles[i]
        const phase = (age - lag * 0.15) / (duration * (0.5 + height * 0.5))
        if (phase < 0 || phase >= 1) continue
        const arc = 4 * phase * (1 - phase)
        draw(heading, radius * phase * (0.25 + spread), arc * (0.012 + 0.075 * height)
          * (0.5 + 0.5 * power), 1.1 + 2.4 * height, (1 - phase) * 0.95, style)
      }
    }

    function plume(age: number, duration: number, count: number, style: TrailStyle) {
      for (let i = 0; i < count; i++) {
        const {heading, spread, height, lag} = particles[144 - count + i]
        const phase = (age - lag * 0.65) / duration
        if (phase <= 0 || phase >= 1) continue
        draw(heading + phase * 65, radius * (0.04 + 0.9 * spread * phase),
          (0.01 + 0.12 * phase) * (0.45 + height * 0.55), 2 + 10 * phase * height,
          Math.min(phase * 6, 1) * (1 - phase) ** 2 * 0.64, style)
      }
    }

    switch (kind) {
      case 'impact': {
        if (seconds <= touchdown) {
          // Emit back along the actual inbound path. The head reaches zero altitude and zero offset.
          const approach = 0.14 + radius * 0.42
          for (let i = 48; i >= 0; i--) {
            const lag = i / 48
            const phase = clamp((seconds - lag * 0.19) / touchdown, 0, 1)
            if (i > 0 && seconds < lag * 0.19) continue
            const remaining = 1 - phase
            const scatter = particles[i].spread - 0.5
            draw(bearing + 180 + 23 * scatter * lag, approach * remaining,
              0.35 * remaining, i === 0 ? 5.6 : 1.8 + 4 * lag,
              i === 0 ? 1 : (1 - lag) * 0.82, i === 0 ? 'meteor' : i % 4 ? 'fire' : 'spark')
          }
        } else {
          const age = seconds - touchdown
          fragments(age, 1.42, 80, 'spark')
          plume(age, life - touchdown, 64, 'dust')
          draw(bearing, 0, 0.005, 14 + age * 18, clamp(1 - age * 5, 0, 1), 'fire')
        }
        return
      }
      case 'volcano': {
        const pulse = seconds >= 0.7 ? (seconds - 0.7) % 0.96 : seconds
        fragments(pulse, 0.96, 64, 'lava')
        plume(seconds, life, 72, 'ash')
        draw(bearing, 0, 0.003, 8, fade * 0.9, 'lava')
        return
      }
      case 'storm': {
        const envelope = (0.3 + 0.7 * Math.min(seconds * 2, 1)) * Math.sqrt(fade)
        for (let i = 0; i < 144; i++) {
          const arm = i % 3
          const along = Math.floor(i / 3) / 47
          const {spread, height, lag} = particles[i]
          const angular = bearing + arm * 120 + rotation * (235 * along + 84 * seconds) + (spread - 0.5) * 24
          const flash = i % 19 === 0 && (seconds + lag) % 0.84 < 0.055
          const style = flash ? 'lightning' : i % 5 === 0 ? 'spray' : 'cloud'
          draw(angular, radius * (0.11 + 1.24 * along + 0.08 * spread),
            flash ? 0.006 : (style === 'spray' ? 0.009 : 0.026) * (0.5 + height),
            flash ? 7 : (2 + (1 - along) * 6) * (0.6 + 0.5 * height),
            flash ? envelope : envelope * (0.62 - 0.39 * along), style)
        }
        return
      }
      case 'tsunami': {
        for (let i = 0; i < 124; i++) {
          const {spread, height, lag} = particles[i]
          const crest = i % 3
          const phase = (seconds - crest * 0.21) / (life - crest * 0.21)
          if (phase < 0) continue
          const heading = bearing + (Math.floor(i / 3) / 41 - 0.5) * 138 + (spread - 0.5) * 6
          const lift = Math.sin((phase * 4.5 + lag * 2) * Math.PI) ** 2
          draw(heading, radius * (0.07 + 1.8 * phase + (spread - 0.5) * 0.07),
            lift * (0.001 + height * 0.009) * fade, 1.3 + 2.7 * height,
            Math.sqrt(fade) * (0.8 - crest * 0.17) * Math.min(phase * 9 + 0.2, 1), 'spray')
        }
        return
      }
      default: {
        const style = kind === 'cool' ? 'ice' : kind === 'heat' ? 'fire' : 'dust'
        for (let i = 0; i < 84; i++) {
          const {heading, spread, height, lag} = particles[i]
          const phase = (seconds - lag * 0.45) / (life - lag * 0.45)
          if (phase < 0) continue
          const pulse = Math.sin(phase * Math.PI)
          const directed = kind === 'rift' || kind === 'erode'
          const course = directed ? bearing + (kind === 'rift' && i % 2 ? 180 : 0) + (spread - 0.5) * 29 : heading
          const expansion = kind === 'quake' ? phase : kind === 'uplift' ? 0.25 : 0.6 * phase + 0.25
          draw(course, radius * (0.05 + expansion * spread), pulse * height
            * (kind === 'uplift' ? 0.055 : kind === 'cool' ? 0.018 : 0.029),
          0.9 + 3.8 * height, pulse * (0.55 + 0.35 * height), style)
        }
      }
    }
  }}
}
