import type {KerrFluidPrimitive} from './kerrFluidPhysics'

type SlopeMode = 'constant' | 'minmod' | 'mc'

export function fluidSlope(mode: SlopeMode, vm: number, v0: number, vp: number): number {
  if (mode === 'constant') return 0
  const dl = v0 - vm, dr = vp - v0
  if (dl * dr <= 0) return 0
  if (mode === 'minmod') return Math.abs(dl) < Math.abs(dr) ? dl : dr
  const m = Math.min(2 * Math.abs(dl), 2 * Math.abs(dr), 0.5 * Math.abs(dl + dr))
  return dl > 0 ? m : -m
}

function reconstruct(
  field: Float64Array, cell: number, step: number, sign: number, mode: SlopeMode,
): number {
  const center = field[cell]!
  return sign === 0 ? center : center + sign * 0.5 * fluidSlope(mode, field[cell - step]!, center, field[cell + step]!)
}

export function reconstructFluidPrimitive(
  out: KerrFluidPrimitive, fields: Float64Array[], cell: number, step: number, sign: number, mode: SlopeMode,
): void {
  out.rho = reconstruct(fields[0]!, cell, step, sign, mode)
  out.p = reconstruct(fields[1]!, cell, step, sign, mode)
  out.v1 = reconstruct(fields[2]!, cell, step, sign, mode)
  out.v2 = reconstruct(fields[3]!, cell, step, sign, mode)
  out.v3 = reconstruct(fields[4]!, cell, step, sign, mode)
  out.b1 = reconstruct(fields[5]!, cell, step, sign, mode)
  out.b2 = reconstruct(fields[6]!, cell, step, sign, mode)
  out.b3 = reconstruct(fields[7]!, cell, step, sign, mode)
}
