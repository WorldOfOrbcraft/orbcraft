import {mulberry32} from '../core/random'
import {giantModel} from '../simulation/giantClimate'

type RGB = [number, number, number]

/** Resolved gas settings. The color tuples are normalized sRGB. */
export interface GasSurfaceParameters {
  seed: number
  radius: number
  gasBandCount: number
  gasContrast: number
  gasBandWarp: number
  gasWarp: number
  gasScale: number
  gasFlowSpeed: number
  gasPolarHaze: number
  gasLimb: number
  gasTilt: number
  gasStormsEnabled: boolean
  gasGreatSpot: number
  gasStorms: number
  gasStormScale: number
  gasColorZone: RGB
  gasColorBelt: RGB
  gasColorAccent: RGB
  gasColorStorm: RGB
  gasColorPolar: RGB
  gasAtmoColor: RGB
  gasAtmoStrength: number
  gasAtmoHaze: number
  gasRingsEnabled: boolean
  gasRingInner: number
  gasRingOuter: number
  gasRingOpacity: number
  gasRingColor: RGB
}

const TAU = 2 * Math.PI
const WAVE_SIZE = 4096
const WAVE_MASK = WAVE_SIZE - 1
const waveTable = Float32Array.from({length: WAVE_SIZE}, (_, i) => Math.sin(TAU * i / WAVE_SIZE))

// All longitudinal frequencies are integer harmonics. Interpolation keeps the
// table periodic and avoids transcendental calls in the main pixel loop.
function wave(turns: number): number {
  const position = turns * WAVE_SIZE
  const index = Math.floor(position)
  const a = waveTable[index & WAVE_MASK]
  return a + (waveTable[(index + 1) & WAVE_MASK] - a) * (position - index)
}

const wrap = (turns: number) => turns - Math.floor(turns)
const unit = (value: number) => Math.max(0, Math.min(1, value))
const byte = (value: number) => Math.round(unit(value) * 255)

function seededRandom(seed: number): () => number {
  // Mix both words so distinct fractional seeds also produce distinct fields.
  const bits = new DataView(new ArrayBuffer(8))
  bits.setFloat64(0, seed)
  return mulberry32(bits.getUint32(0) ^ Math.imul(bits.getUint32(4), 0x9e3779b1))
}

// Borrow the Jovian jet latitude profile as a shape for the decorative flow.
// Its speeds weight the visual animation in turns per second, with no SI
// correspondence or atmospheric evolution implied by gasFlowSpeed.
let referenceJets: ReturnType<typeof giantModel>['dynamics'] | undefined
function jetRate(latitude: number): number {
  const {jetLatDeg, jetMs} = referenceJets ??= giantModel('jupiter', 4).dynamics
  const degrees = latitude * 90
  let i = 1
  while (degrees > jetLatDeg[i]) i++
  const fraction = (degrees - jetLatDeg[i - 1]) / (jetLatDeg[i] - jetLatDeg[i - 1])
  return (jetMs[i - 1] + (jetMs[i] - jetMs[i - 1]) * fraction) * 0.00007
}

function paintStorm(
  pixels: Uint8Array, width: number, height: number,
  longitude: number, latitude: number, halfWidth: number, halfHeight: number,
  spin: number, phase: number, color: RGB, strength: number,
): void {
  const centerX = wrap(longitude) * width - 0.5
  const centerY = (1 - latitude) * height * 0.5 - 0.5
  const radiusX = halfWidth * width
  const radiusY = halfHeight * height * 0.5
  const red = byte(color[0]), green = byte(color[1]), blue = byte(color[2])
  const lastRow = Math.min(height - 1, Math.floor(centerY + radiusY))
  for (let y = Math.max(0, Math.ceil(centerY - radiusY)); y <= lastRow; y++) {
    const dy = (y - centerY) / radiusY
    const span = radiusX * Math.sqrt(Math.max(0, 1 - dy * dy))
    const lastColumn = Math.floor(centerX + span)
    for (let x = Math.ceil(centerX - span); x <= lastColumn; x++) {
      const dx = (x - centerX) / radiusX
      const r2 = dx * dx + dy * dy
      const radius = Math.sqrt(r2)
      const angle = Math.atan2(dy, dx) / TAU
      const filaments = wave(3.2 * radius + spin * angle + phase) * Math.min(1, radius * 5)
      const edge = unit((1 - r2) * 3.6)
      const opacity = edge * edge * strength * (0.57 + 0.20 * filaments + 0.19 * r2)
      const light = 0.94 + 0.20 * filaments + 0.10 * dy
      const index = (y * width + (x + width) % width) * 4
      pixels[index] = Math.round(pixels[index] + (Math.min(255, red * light) - pixels[index]) * opacity)
      pixels[index + 1] = Math.round(pixels[index + 1] + (Math.min(255, green * light) - pixels[index + 1]) * opacity)
      pixels[index + 2] = Math.round(pixels[index + 2] + (Math.min(255, blue * light) - pixels[index + 2]) * opacity)
    }
  }
}

/**
 * Render body-fixed cloud albedo as north-up equirectangular RGBA8, with
 * pixel centers spanning −180° to +180° east longitude and time in seconds.
 * Axial tilt, view-dependent limb darkening, detached atmosphere and rings
 * belong to the scene renderer. A supplied buffer is reused from byte zero.
 */
export function renderGasSurface(
  params: GasSurfaceParameters, time: number, width: number, height: number, out?: Uint8Array,
): Uint8Array {
  const length = width * height * 4
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0 || !Number.isSafeInteger(length)) {
    throw new RangeError('Gas surface dimensions must be positive integers with a safe RGBA byte length')
  }
  if (!Number.isFinite(time)) throw new RangeError('Gas surface time must be finite')
  const pixels = out ?? new Uint8Array(length)
  if (pixels.length < length) throw new RangeError('Gas surface output buffer is too small')

  const random = seededRandom(params.seed)
  const phaseA = random(), phaseB = random(), phaseC = random()
  const bands = params.gasBandCount * 0.5
  const frequency = Math.max(2, Math.round(2 * params.gasScale))
  const speed = params.gasFlowSpeed
  const churnA = wrap(time * (0.016 * speed))
  const churnB = wrap(time * (-0.023 * speed))
  const longitudeStep = 1 / width
  const zone = params.gasColorZone, belt = params.gasColorBelt
  const accent = params.gasColorAccent, polar = params.gasColorPolar
  const dr = zone[0] - belt[0], dg = zone[1] - belt[1], db = zone[2] - belt[2]
  const contrast = unit(params.gasContrast)
  let index = 0
  for (let y = 0; y < height; y++) {
    const latitude = 1 - (y + 0.5) * 2 / height
    const footprint = Math.cos(latitude * Math.PI * 0.5)
    const position = (1 - latitude) * 0.5
    const bandPosition = position * bands + 0.24 * wave(position * 1.7 + phaseA) + phaseB
    const jet = wrap(time * (jetRate(latitude) * speed))
    const swayPhase = phaseA + 1.3 * latitude - 2 * jet
    const cloudPhase = phaseB + 3.7 * latitude - frequency * jet + churnA
    const filamentPhase = phaseC - 11.3 * latitude - (frequency * 2 + 1) * jet + churnB
    const polarStart = 0.89 - 0.29 * params.gasPolarHaze
    const haze = params.gasPolarHaze * unit((Math.abs(latitude) - polarStart) / (1 - polarStart)) ** 2
    const hazeRed = polar[0] * haze, hazeGreen = polar[1] * haze, hazeBlue = polar[2] * haze
    const clear = 1 - haze
    const swayStrength = footprint * params.gasBandWarp * 0.24
    const eddyStrength = footprint * params.gasWarp
    for (let x = 0; x < width; x++) {
      const longitude = (x + 0.5) * longitudeStep
      const sway = wave(2 * longitude + swayPhase)
      const cloud = wave(frequency * longitude + cloudPhase + 0.34 * sway)
      const filaments = wave((frequency * 2 + 1) * longitude + filamentPhase + cloud * 0.33)
      const band = wave(bandPosition + sway * swayStrength + cloud * eddyStrength * 0.10)
      const mix = 0.5 + 0.5 * contrast * band * (1 - 0.8 * haze)
      const eddies = eddyStrength * (1 - band * band) * (0.09 + 0.07 * cloud)
      const shade = 1 + footprint * (0.032 * cloud + 0.028 * filaments)
      const baseRed = belt[0] + dr * mix, baseGreen = belt[1] + dg * mix, baseBlue = belt[2] + db * mix
      pixels[index++] = byte(hazeRed + (baseRed + (accent[0] - baseRed) * eddies) * shade * clear)
      pixels[index++] = byte(hazeGreen + (baseGreen + (accent[1] - baseGreen) * eddies) * shade * clear)
      pixels[index++] = byte(hazeBlue + (baseBlue + (accent[2] - baseBlue) * eddies) * shade * clear)
      pixels[index++] = 255
    }
  }

  if (!params.gasStormsEnabled) return pixels
  const count = Math.round(unit(params.gasStorms) * 24)
  for (let i = 0; i < count; i++) {
    const latitude = (random() - 0.5) * 1.68
    const longitude = random() + wrap(time * (jetRate(latitude) * speed))
    const size = (0.009 + 0.018 * random()) * params.gasStormScale
    const spin = latitude < 0 ? -2 : 2
    const color = i % 3 === 0 ? belt : zone
    paintStorm(pixels, width, height, longitude, latitude, size * 0.72, size, spin, random() + churnB, color, 0.81)
  }
  const greatSpot = unit(params.gasGreatSpot)
  if (greatSpot > 0) {
    const latitude = -0.25 + (phaseC - 0.5) * 0.08
    const longitude = phaseA + wrap(time * (jetRate(latitude) * speed))
    paintStorm(pixels, width, height, longitude, latitude, greatSpot * 0.093, greatSpot * 0.14, -2, phaseB + churnA, params.gasColorStorm, 0.98)
  }
  return pixels
}
