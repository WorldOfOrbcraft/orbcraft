import type {GasSurfaceParameters} from './gasSurface'

export const gasPresets = ['gasGiant', 'ringed', 'iceGiant', 'toxic', 'nebular'] as const
export type GasPresetName = (typeof gasPresets)[number]
export type GasColor = readonly [number, number, number] | number | string | {r: number; g: number; b: number}

// Native copies of the legacy procedural-planets gas defaults and preset patches.
const defaults = {
  "gasBandCount": 18,
  "gasContrast": 0.6,
  "gasBandWarp": 0.5,
  "gasWarp": 0.75,
  "gasScale": 3,
  "gasFlowSpeed": 1,
  "gasPolarHaze": 0.55,
  "gasLimb": 0.5,
  "gasTilt": 8,
  "gasStormsEnabled": true,
  "gasGreatSpot": 0.65,
  "gasStorms": 0.5,
  "gasStormScale": 1,
  "gasColorZone": [
    0.82,
    0.74,
    0.6
  ],
  "gasColorBelt": [
    0.56,
    0.4,
    0.29
  ],
  "gasColorAccent": [
    0.68,
    0.38,
    0.23
  ],
  "gasColorStorm": [
    0.7,
    0.33,
    0.2
  ],
  "gasColorPolar": [
    0.52,
    0.53,
    0.56
  ],
  "gasAtmoColor": [
    0.55,
    0.68,
    1
  ],
  "gasAtmoStrength": 0.15,
  "gasAtmoHaze": 0.5,
  "gasRingsEnabled": false,
  "gasRingInner": 1.25,
  "gasRingOuter": 2.25,
  "gasRingOpacity": 1,
  "gasRingColor": [
    0.86,
    0.8,
    0.69
  ],
  "seed": 1337,
  "radius": 1
} as const

type GasKey = keyof typeof defaults
type ColorKey = 'gasColorZone' | 'gasColorBelt' | 'gasColorAccent' | 'gasColorStorm' | 'gasColorPolar' | 'gasAtmoColor' | 'gasRingColor'
export type GasParameters = {[K in GasKey]?: K extends ColorKey ? GasColor : typeof defaults[K] extends boolean ? boolean : number}
export interface GasSettings {
  preset: GasPresetName
  params?: GasParameters
  time?: number
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function color(value: unknown): [number, number, number] | undefined {
  if (typeof value === 'string') {
    const match = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(value)
    if (!match) return undefined
    const hex = match[1].length === 3 ? [...match[1]].map(c => c + c).join('') : match[1]
    value = Number.parseInt(hex, 16)
  }
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffff) return undefined
    return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255]
  }
  const rgb = Array.isArray(value) ? value : record(value) ? [value.r, value.g, value.b] : []
  if (rgb.length !== 3 || rgb.some(v => typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1)) return undefined
  return [rgb[0], rgb[1], rgb[2]] as [number, number, number]
}

function normalizeSettings(value: unknown): Required<GasSettings> {
  if (!record(value) || !gasPresets.some(name => name === value.preset)) throw Error('Unknown gas preset')
  const time = value.time === undefined ? 0 : value.time
  if (typeof time !== 'number' || !Number.isFinite(time) || time < 0) throw Error('Invalid gas time')
  const input = value.params === undefined ? {} : value.params
  if (!record(input)) throw Error('Invalid gas parameters')
  const params: Record<string, unknown> = {}
  for (const [key, raw] of Object.entries(input)) {
    if (raw === undefined) continue
    if (!Object.hasOwn(defaults, key)) throw Error(`Unsupported gas parameter ${key}`)
    const example = defaults[key as GasKey]
    if (Array.isArray(example)) {
      const rgb = color(raw)
      if (!rgb) throw Error(`Invalid gas parameter ${key}`)
      params[key] = rgb
    } else if (typeof example === 'boolean') {
      if (typeof raw !== 'boolean') throw Error(`Invalid gas parameter ${key}`)
      params[key] = raw
    } else {
      if (typeof raw !== 'number' || !Number.isFinite(raw) || (key === 'radius' && raw <= 0)) throw Error(`Invalid gas parameter ${key}`)
      params[key] = key === 'seed' ? raw >>> 0 : raw
    }
  }
  return {preset: value.preset as GasPresetName, params: params as GasParameters, time}
}

/** Return an independent copy of the legacy preset patch. */
export function gasPresetDefaults(preset: GasPresetName): Readonly<GasParameters> {
  if (!Object.hasOwn(patches, preset)) throw Error('Unknown gas preset')
  return structuredClone(patches[preset]) as GasParameters
}

export function serializeGasSettings(settings: GasSettings): string {
  return JSON.stringify({version: 1, ...normalizeSettings(settings)})
}

export function parseGasSettings(json: string): Required<GasSettings> {
  const value: unknown = JSON.parse(json)
  if (!record(value) || value.version !== 1) throw Error('Unsupported gas settings version')
  return normalizeSettings(value)
}

/** Merge default values, a preset patch and explicit overrides without changing inputs. */
export function resolveGasSettings(settings: GasSettings): {preset: GasPresetName; params: GasSurfaceParameters; time: number} {
  const {preset, params, time} = normalizeSettings(settings)
  return {preset, params: {...structuredClone(defaults), ...gasPresetDefaults(preset), ...params} as GasSurfaceParameters, time}
}

const patches = {
  "gasGiant": {},
  "ringed": {
    "gasBandCount": 20,
    "gasContrast": 0.3,
    "gasBandWarp": 0.3,
    "gasWarp": 0.35,
    "gasScale": 2.6,
    "gasGreatSpot": 0,
    "gasStorms": 0.15,
    "gasPolarHaze": 0.7,
    "gasLimb": 0.65,
    "gasTilt": 26.7,
    "gasColorZone": [
      0.93,
      0.86,
      0.7
    ],
    "gasColorBelt": [
      0.78,
      0.66,
      0.48
    ],
    "gasColorAccent": [
      0.8,
      0.62,
      0.42
    ],
    "gasColorStorm": [
      0.95,
      0.92,
      0.84
    ],
    "gasColorPolar": [
      0.62,
      0.66,
      0.68
    ],
    "gasAtmoColor": [
      0.8,
      0.78,
      0.7
    ],
    "gasAtmoStrength": 0.3,
    "gasAtmoHaze": 0.85,
    "gasRingsEnabled": true,
    "gasRingInner": 1.24,
    "gasRingOuter": 2.3,
    "gasRingOpacity": 1,
    "gasRingColor": [
      0.88,
      0.82,
      0.7
    ]
  },
  "iceGiant": {
    "gasBandCount": 7,
    "gasContrast": 0.22,
    "gasBandWarp": 0.6,
    "gasWarp": 0.35,
    "gasScale": 2.2,
    "gasFlowSpeed": 0.7,
    "gasGreatSpot": 0.4,
    "gasStorms": 0.25,
    "gasStormScale": 1.2,
    "gasPolarHaze": 0.4,
    "gasLimb": 0.8,
    "gasTilt": 28,
    "gasColorZone": [
      0.5,
      0.68,
      0.94
    ],
    "gasColorBelt": [
      0.26,
      0.43,
      0.82
    ],
    "gasColorAccent": [
      0.2,
      0.32,
      0.7
    ],
    "gasColorStorm": [
      0.1,
      0.15,
      0.4
    ],
    "gasColorPolar": [
      0.56,
      0.72,
      0.92
    ],
    "gasAtmoColor": [
      0.3,
      0.55,
      1
    ],
    "gasAtmoStrength": 1.1,
    "gasAtmoHaze": 0.35,
    "gasRingsEnabled": true,
    "gasRingInner": 1.7,
    "gasRingOuter": 2,
    "gasRingOpacity": 0.05,
    "gasRingColor": [
      0.5,
      0.5,
      0.52
    ]
  },
  "toxic": {
    "gasBandCount": 11,
    "gasContrast": 0.55,
    "gasWarp": 0.9,
    "gasScale": 3.4,
    "gasFlowSpeed": 1.3,
    "gasGreatSpot": 0.5,
    "gasStorms": 0.6,
    "gasPolarHaze": 0.6,
    "gasColorZone": [
      0.78,
      0.82,
      0.48
    ],
    "gasColorBelt": [
      0.38,
      0.46,
      0.2
    ],
    "gasColorAccent": [
      0.6,
      0.52,
      0.14
    ],
    "gasColorStorm": [
      0.86,
      0.68,
      0.22
    ],
    "gasColorPolar": [
      0.42,
      0.48,
      0.38
    ],
    "gasAtmoColor": [
      0.6,
      0.85,
      0.45
    ],
    "gasAtmoStrength": 0.5,
    "gasAtmoHaze": 0.9
  },
  "nebular": {
    "gasBandCount": 16,
    "gasContrast": 0.5,
    "gasWarp": 1,
    "gasScale": 2.8,
    "gasFlowSpeed": 0.9,
    "gasGreatSpot": 0.55,
    "gasStorms": 0.45,
    "gasTilt": 18,
    "gasColorZone": [
      0.82,
      0.7,
      0.9
    ],
    "gasColorBelt": [
      0.42,
      0.25,
      0.56
    ],
    "gasColorAccent": [
      0.7,
      0.3,
      0.52
    ],
    "gasColorStorm": [
      0.95,
      0.72,
      0.46
    ],
    "gasColorPolar": [
      0.36,
      0.3,
      0.52
    ],
    "gasAtmoColor": [
      0.7,
      0.55,
      1
    ],
    "gasAtmoStrength": 0.45,
    "gasAtmoHaze": 0.5,
    "gasRingsEnabled": true,
    "gasRingInner": 1.35,
    "gasRingOuter": 2,
    "gasRingOpacity": 0.55,
    "gasRingColor": [
      0.78,
      0.7,
      0.82
    ]
  }
} as const
