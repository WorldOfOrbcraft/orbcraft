// Turns one impact event into a seeded, analytic effect plan: every particle carries its launch parameters, so the
// picture at a given age is the same whatever the frame rate. Distances are in contact units (the contact radius
// on screen), speeds in contact units per second, times in animation seconds.
import {mulberry32} from '../../core/random'
import {materialStyle, type MaterialStyle} from './material'
import {clamp} from './palette'

/** One contact, in the caller's world units; the fields of the game's former BurstEvent plus optional detail. */
export interface ImpactVisual {
  x: number
  y: number
  z?: number
  /** Relative velocity of A with respect to B; vz only matters with a 3D `view.screen`. */
  vx: number
  vy: number
  vz?: number
  /** Contact scale in world units (usually the smaller radius). */
  radius: number
  /** Relative speed, world units per second. */
  speed: number
  kind: 'bounce' | 'merge' | 'shatter'
  colorA: string
  colorB: string
  seed: number
  /** Speed along the contact normal; with `speed` it sets the incidence (small = grazing). */
  normalSpeed?: number
  /** Kinetic energy in the caller's units, read on a log scale against radius³·speed². */
  energy?: number
  /** Free-form material names, matched by keyword: rock, lava, metal, ice, ocean, gas, star. */
  materialA?: string
  materialB?: string
  /** 0..1 authored weight; `intensity` overrides it, both override the speed and size estimate. */
  strength?: number
  radiusA?: number
  radiusB?: number
  intensity?: number
}

export const SPARK = 11, CHUNK = 18, EMBER = 8, FILAMENT = 15, PUFF = 6
/** Plume columns: angle, length, width, bend, delay, life, side, roll phase, roll rate. */
export const PLUME = 9
export const FIL_POINTS = 10

export interface ImpactPlan {
  x: number; y: number; z: number | undefined
  /** Relative velocity direction, 3D unit vector. */
  ux: number; uy: number; uz: number
  radius: number
  kind: ImpactVisual['kind']
  seed: number
  /** Severity 0..1, obliquity 0 (head-on) .. 1 (grazing), mass ratio 0..1 (small over large). */
  severity: number; oblique: number; ratio: number
  /** Which side of the axis a grazing contact throws to (+1 / -1). */
  hand: number
  mats: readonly [MaterialStyle, MaterialStyle]
  /** Reach of the whole effect in contact units, and its lifetime in seconds. */
  reach: number; life: number; age: number
  /** Contact-plane lobe angle from the axis, and spread. */
  lobe: number; spread: number
  flashLife: number; faceHold: number; seam: number
  shellReach: number; shellLife: number; shellTilt: number; shellGaps: Float32Array
  /** Ejecta streams (fingers of the curtain): angle and share of the sparks, strongest first. */
  streams: Float32Array
  /** Strength of the flash after the overlay's glare governor (set on add). */
  glare: number
  sparks: Float32Array; chunks: Float32Array; embers: Float32Array; filaments: Float32Array; puffs: Float32Array
  /** Billowing vapour and dust columns along the strongest fingers. */
  plumes: Float32Array
}

const finiteOr = (v: number | undefined, fallback: number) => typeof v === 'number' && Number.isFinite(v) ? v : fallback
const gauss = (r: () => number) => (r() + r() + r() - 1.5) / .75

/** A normalised severity: intensity, then strength, then energy, then speed and size. */
export function severityOf(e: ImpactVisual): number {
  if (typeof e.intensity === 'number' && Number.isFinite(e.intensity)) return clamp(e.intensity, 0, 1)
  if (typeof e.strength === 'number' && Number.isFinite(e.strength)) return clamp(e.strength, 0, 1)
  const kindWeight = e.kind === 'shatter' ? .12 : e.kind === 'merge' ? .06 : -.06
  if (typeof e.energy === 'number' && Number.isFinite(e.energy) && e.energy > 0)
    return clamp((Math.log(e.energy) - 15.5) / 12 + kindWeight, .04, 1)
  return clamp((2 * (Math.log(Math.max(e.speed, 1e-6)) + Math.log(Math.max(e.radius, 1e-6))) - 12) / 12 + kindWeight, .04, 1)
}

export function planImpact(e: ImpactVisual): ImpactPlan {
  const random = mulberry32(e.seed)
  const kind = e.kind === 'merge' || e.kind === 'shatter' ? e.kind : 'bounce'
  const mats = [materialStyle(e.materialA, e.colorA), materialStyle(e.materialB, e.colorB)] as const
  const vz = finiteOr(e.vz, 0)
  let len = Math.hypot(e.vx, e.vy, vz), ux = 1, uy = 0, uz = 0
  if (len > 1e-9) { ux = e.vx / len; uy = e.vy / len; uz = vz / len } else { const a = random() * Math.PI * 2; ux = Math.cos(a); uy = Math.sin(a); len = 0 }
  const speed = Math.max(finiteOr(e.speed, len), 1e-9)
  const defaultOblique = kind === 'bounce' ? .72 : kind === 'merge' ? .3 : .42
  const oblique = typeof e.normalSpeed === 'number' && Number.isFinite(e.normalSpeed)
    ? Math.sqrt(1 - clamp(Math.abs(e.normalSpeed) / speed, 0, 1) ** 2) : defaultOblique
  const rA = Math.max(finiteOr(e.radiusA, e.radius), 1e-9), rB = Math.max(finiteOr(e.radiusB, e.radius), 1e-9)
  const ratio = (Math.min(rA, rB) / Math.max(rA, rB)) ** 3
  let severity = severityOf(e)
  if (mats[0].kind === 'star' || mats[1].kind === 'star') severity = Math.min(1, severity * 1.1 + .05)
  const s = severity
  const hand = random() < .5 ? -1 : 1
  const k = kind === 'shatter' ? 1.25 : kind === 'merge' ? .95 : .72

  // Contact-plane jets lean downrange as the hit becomes oblique; equal masses spread wider.
  // A much smaller impactor digs into the larger body instead: the ejecta leave as a cone off the target surface,
  // pointing back toward the impactor's side (A sits uprange, so a larger B throws toward -U, a larger A toward +U).
  const cone = 1 - Math.sqrt(ratio)
  const coneLobe = rA < rB ? Math.PI - .75 - .35 * oblique : .75 + .35 * oblique
  const lobe = Math.PI / 2 * (1 - .6 * oblique) * (1 - cone) + coneLobe * cone
  const spread = (kind === 'shatter' ? .4 : kind === 'merge' ? .3 : .22) * (.6 + .4 * (1 - oblique)) * (.8 + .4 * ratio)
  const reach = (2.2 + 3.6 * s) * k * (1 + .15 * oblique) * (1 + 2.6 * cone * s)
  const seam = clamp(Math.min(rA, rB) / e.radius, .4, 1.6) * (kind === 'merge' ? 1 : .75)
  const hold = Math.max(mats[0].hold, mats[1].hold)
  const faceHold = (kind === 'merge' ? 2.6 : kind === 'shatter' ? 1.3 : .55) * (.6 + .6 * s) * hold
  const flashLife = .08 + .1 * s
  const shellReach = reach * (kind === 'bounce' ? .4 : .62)
  const shellLife = .45 + .5 * s
  const shellGaps = new Float32Array(24)
  for (let i = 0; i < shellGaps.length; i++) shellGaps[i] = random()

  const sideA = (along: number) => {
    // The smaller body is the one torn apart, and downrange ejecta carry more of the impactor (A).
    const pA = clamp(rB * rB / (rA * rA + rB * rB) + .25 * along, .08, .92)
    return random() < pA ? 0 : 1
  }
  // A launch direction: main lobe (biased to `hand` when grazing), the other lobe, downrange plume, uprange spray.
  const direction = (wide: number) => {
    const roll = random()
    const down = (.1 + .28 * oblique + (kind === 'shatter' ? .12 : 0)) * (1 - cone), back = (kind === 'bounce' ? .06 : .14) * (1 - oblique) * (1 - cone)
    if (roll < down) return gauss(random) * (.35 + .2 * wide)
    if (roll < down + back) return Math.PI + gauss(random) * .5 * (1 + wide)
    const main = .5 + .44 * oblique
    const side = random() < main ? hand : -hand
    return side * lobe + gauss(random) * spread * (1 + wide)
  }

  // Most spray travels in a few coherent streams, as the fingered ejecta curtain of a real impact does.
  const nStreams = 6 + Math.round(8 * s)
  const streams = new Float32Array(nStreams * 2)
  for (let i = 0; i < nStreams; i++) { streams[i * 2] = direction(0); streams[i * 2 + 1] = .3 + random() }
  // Strongest first so the volume glows follow the main fingers.
  const order = Array.from({length: nStreams}, (_, i) => i).sort((a, b) => streams[b * 2 + 1] - streams[a * 2 + 1])
  const sorted = new Float32Array(nStreams * 2)
  order.forEach((j, i) => { sorted[i * 2] = streams[j * 2]; sorted[i * 2 + 1] = streams[j * 2 + 1] })
  let weightSum = 0
  for (let i = 0; i < nStreams; i++) weightSum += sorted[i * 2 + 1]
  const pickStream = () => {
    let r = random() * weightSum
    for (let i = 0; i < nStreams; i++) { r -= sorted[i * 2 + 1]; if (r <= 0) return i }
    return nStreams - 1
  }
  const mSparks = (mats[0].sparks + mats[1].sparks) / 2
  const nSparks = Math.round((36 + 84 * s) * k * mSparks)
  const sparks = new Float32Array(nSparks * SPARK)
  for (let i = 0; i < nSparks; i++) {
    const a = random() < .72 ? sorted[pickStream() * 2] + gauss(random) * (.03 + .05 * random()) : direction(.3), fast = random() ** .55
    const o = i * SPARK
    sparks[o] = a
    // Fast launch with drag toward a terminal distance of reach·(.35..1.1): the burst opens within a few frames.
    const drag = 1.5 + 2.5 * random()
    sparks[o + 1] = 3 * drag * reach * (.35 + .75 * fast) * (kind === 'merge' ? .85 : 1)
    sparks[o + 2] = drag
    sparks[o + 3] = gauss(random) * .35
    sparks[o + 4] = (random() * 2 - 1) * seam
    sparks[o + 5] = random() ** 2 * (.05 + .1 * s)
    sparks[o + 6] = (.45 + 1.1 * random()) * (.7 + .5 * s)
    sparks[o + 7] = .45 + .55 * random() ** .7
    sparks[o + 8] = .5 + random() ** 3 * 1.6
    sparks[o + 9] = sideA(Math.cos(a))
    sparks[o + 10] = random()
  }

  const mChunks = (mats[0].chunks + mats[1].chunks) / 2
  const nChunks = Math.round((kind === 'shatter' ? 20 + 26 * s : kind === 'merge' ? 9 + 12 * s : 3 + 6 * s) * mChunks)
  const chunks = new Float32Array(nChunks * CHUNK)
  for (let i = 0; i < nChunks; i++) {
    const o = i * CHUNK, a = direction(.5)
    const side = sideA(Math.cos(a))
    if (mats[side].chunks === 0) { chunks[o + 10] = 2; continue }
    chunks[o] = a
    const drag = .6 + 1.1 * random()
    chunks[o + 1] = 3 * drag * reach * (.18 + .55 * random() ** 1.4)
    chunks[o + 2] = drag
    chunks[o + 3] = (random() * 2 - 1) * (1.5 + 3 * random())
    chunks[o + 4] = random() * Math.PI * 2
    chunks[o + 5] = (.05 + .17 * random() ** 1.8) * (kind === 'shatter' ? 1 : .75) * (.7 + .5 * s)
    chunks[o + 6] = random() * (.04 + .08 * s)
    chunks[o + 7] = (1.6 + 2.2 * random()) * (.6 + .5 * s)
    chunks[o + 8] = .55 + .45 * random()
    chunks[o + 9] = side
    chunks[o + 10] = random()
    for (let v = 0; v < 7; v++) chunks[o + 11 + v] = .55 + .45 * random()
  }

  const nEmbers = Math.round((40 + 90 * s) * (kind === 'bounce' ? .6 : 1))
  const embers = new Float32Array(nEmbers * EMBER)
  for (let i = 0; i < nEmbers; i++) {
    const o = i * EMBER, a = direction(1)
    embers[o] = a
    embers[o + 1] = reach * (.15 + .5 * random()) / 3
    embers[o + 2] = .15 + random() * (.6 + .8 * s)
    embers[o + 3] = 2 + 3.2 * random() * (.6 + .6 * s)
    embers[o + 4] = .6 + 1.3 * random() ** 2
    embers[o + 5] = random() * Math.PI * 2
    embers[o + 6] = random()
    embers[o + 7] = sideA(Math.cos(a))
  }

  const mFil = (mats[0].filaments + mats[1].filaments) / 2
  const nFil = s < .18 ? 0 : Math.round((1 + 7 * s) * mFil * (kind === 'bounce' ? .6 : 1))
  const filaments = new Float32Array(nFil * FILAMENT)
  for (let i = 0; i < nFil; i++) {
    const o = i * FILAMENT
    filaments[o] = direction(.8)
    filaments[o + 1] = reach * (.14 + .22 * random())
    filaments[o + 2] = random() * .12
    filaments[o + 3] = .22 + .45 * random() * (.6 + .6 * s)
    filaments[o + 4] = random()
    let lateral = 0
    for (let p = 0; p < FIL_POINTS; p++) { lateral += gauss(random) * .07; filaments[o + 5 + p] = lateral }
  }

  const nPuffs = Math.round(3 + 5 * s)
  const puffs = new Float32Array(nPuffs * PUFF)
  for (let i = 0; i < nPuffs; i++) {
    const o = i * PUFF, a = direction(.6)
    puffs[o] = a
    puffs[o + 1] = reach * (.12 + .22 * random())
    puffs[o + 2] = (.6 + .9 * random()) * (.8 + .5 * s)
    puffs[o + 3] = .08 + .35 * random()
    puffs[o + 4] = (3 + 3.5 * random()) * (.6 + .6 * s)
    puffs[o + 5] = sideA(Math.cos(a))
  }

  // Drawn last, so adding columns left every earlier particle of a seed where it was.
  const curl = (mats[0].curl + mats[1].curl) / 2
  const nPlumes = Math.min(nStreams, kind === 'bounce' ? 1 + Math.round(2 * s) : 2 + Math.round(4 * s))
  const plumes = new Float32Array(nPlumes * PLUME)
  for (let i = 0; i < nPlumes; i++) {
    const o = i * PLUME, a = sorted[i * 2] + gauss(random) * .06
    plumes[o] = a
    plumes[o + 1] = reach * (.36 + .34 * random()) * (kind === 'merge' ? .8 : 1) * (.75 + .25 * sorted[i * 2 + 1])
    plumes[o + 2] = reach * (.08 + .06 * random()) * (.75 + .45 * s)
    // Columns bend away from the axis they leave along, and the curl of the material adds to it.
    plumes[o + 3] = (random() < .5 ? -1 : 1) * (.25 + .35 * random()) * (.6 + curl) + Math.sign(Math.sin(a) || hand) * .15
    plumes[o + 4] = random() * .05
    plumes[o + 5] = (1.6 + 1.6 * random()) * (.7 + .6 * s) * Math.sqrt(hold)
    plumes[o + 6] = sideA(Math.cos(a))
    plumes[o + 7] = random() * Math.PI * 2
    plumes[o + 8] = (random() < .5 ? -1 : 1) * (.9 + 1.4 * random())
  }

  let life = Math.max(faceHold * 1.6, shellLife, 1.2)
  for (let i = 0; i < nPlumes; i++) life = Math.max(life, plumes[i * PLUME + 4] + plumes[i * PLUME + 5])
  for (let i = 0; i < nEmbers; i++) life = Math.max(life, embers[i * EMBER + 2] + embers[i * EMBER + 3])
  for (let i = 0; i < nPuffs; i++) life = Math.max(life, puffs[i * PUFF + 3] + puffs[i * PUFF + 4])
  for (let i = 0; i < nChunks; i++) life = Math.max(life, chunks[i * CHUNK + 6] + chunks[i * CHUNK + 7])

  return {
    x: e.x, y: e.y, z: typeof e.z === 'number' && Number.isFinite(e.z) ? e.z : undefined,
    ux, uy, uz, radius: e.radius, kind, seed: e.seed >>> 0, severity, oblique, ratio, hand, mats, reach, life, age: 0,
    lobe, spread, flashLife, faceHold, seam, shellReach, shellLife, shellTilt: .2 + .12 * random(), shellGaps, streams: sorted, glare: 1,
    sparks, chunks, embers, filaments, puffs, plumes,
  }
}
