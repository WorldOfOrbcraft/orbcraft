import type {SurfaceTransportTuning} from '../surfaceTransport'

/** Merges valid overrides into the defaults and clamps each value to the range the numerics accept. */
export function resolveTransportTuning(defaults: Readonly<SurfaceTransportTuning>, options: Partial<SurfaceTransportTuning>): SurfaceTransportTuning {
  const t: SurfaceTransportTuning = {...defaults}
  const out = t as unknown as Record<string, number>
  for (const [key, value] of Object.entries(options)) {
    if (!(key in t) || typeof value !== 'number' || Number.isNaN(value) || value < 0) continue
    if (!Number.isFinite(value) && key !== 'mixTimeS' && key !== 'maxStrain') continue
    out[key] = value
  }
  t.maxFrameSeconds = Math.max(t.maxFrameSeconds, 1e-3)
  t.strainTimeS = Math.max(t.strainTimeS, 1e-3)
  t.mixTimeS = Math.max(t.mixTimeS, 1e-3)
  t.maxArcCells = Math.max(t.maxArcCells, .05)
  t.maxSubsteps = Math.max(1, Math.floor(t.maxSubsteps))
  t.maxDisplacementRad = Math.min(t.maxDisplacementRad, 2)
  t.settleRad = Math.max(t.settleRad, 1e-9)
  return t
}

/** Substeps of one frame: enough that no back-trajectory exceeds `maxArcCells` rows, at most `maxSubsteps`. */
export function transportSubsteps(T: Readonly<SurfaceTransportTuning>, maxS2: number, tauS: number, radiusM: number, dLatR: number): number {
  return Math.min(T.maxSubsteps, Math.max(1, Math.ceil(Math.sqrt(maxS2) * tauS / radiusM / (T.maxArcCells * dLatR))))
}
