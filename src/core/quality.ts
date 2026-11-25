export type QualityPreset = 'performance' | 'balanced' | 'quality'
export interface QualitySettings {
  pixelRatio: number; adaptiveResolution: boolean; antialias: boolean
  sphereSegments: number; lodMaxLevel: number; lodMaxChunks: number; lodTargetPixels: number
  labelLimit: number; previewPixels: number; interactivePixels: number; refinePixels: number; refineDelayMs: number
}
export type QualityOptions = Partial<QualitySettings> & {preset?: QualityPreset}
export const qualityPresets: Readonly<Record<QualityPreset, Readonly<QualitySettings>>> = {
  performance: {pixelRatio: 1, adaptiveResolution: true, antialias: false, sphereSegments: 64, lodMaxLevel: 4, lodMaxChunks: 36, lodTargetPixels: 260, labelLimit: 60, previewPixels: 80, interactivePixels: 160, refinePixels: 600, refineDelayMs: 220},
  balanced: {pixelRatio: 1.75, adaptiveResolution: true, antialias: true, sphereSegments: 128, lodMaxLevel: 6, lodMaxChunks: 96, lodTargetPixels: 190, labelLimit: 200, previewPixels: 120, interactivePixels: 240, refinePixels: 900, refineDelayMs: 140},
  quality: {pixelRatio: 2.5, adaptiveResolution: false, antialias: true, sphereSegments: 256, lodMaxLevel: 8, lodMaxChunks: 192, lodTargetPixels: 120, labelLimit: 500, previewPixels: 180, interactivePixels: 400, refinePixels: 1600, refineDelayMs: 80},
}
/** Validate user configuration at the public boundary; source data never changes. */
export function resolveQuality(options: QualityOptions = {}): QualitySettings {
  const {preset = 'balanced', ...overrides} = options, base = qualityPresets[preset]
  if (!base) throw Error('Unknown quality preset')
  const result = {...base, ...overrides}
  const ranges: Record<Exclude<keyof QualitySettings, 'antialias' | 'adaptiveResolution'>, [number, number]> = {pixelRatio: [.5, 4], sphereSegments: [16, 512], lodMaxLevel: [0, 12], lodMaxChunks: [6, 384], lodTargetPixels: [32, 1000], labelLimit: [0, 2000], previewPixels: [32, 512], interactivePixels: [32, 1024], refinePixels: [64, 4096], refineDelayMs: [0, 2000]}
  for (const [key, [min, max]] of Object.entries(ranges)) {const value = result[key as keyof typeof ranges]; if (!Number.isFinite(value) || value < min || value > max || (key !== 'pixelRatio' && !Number.isInteger(value))) throw Error(`Invalid quality setting: ${key}`)}
  if (typeof result.antialias !== 'boolean' || typeof result.adaptiveResolution !== 'boolean') throw Error('Invalid quality switch')
  return result
}
