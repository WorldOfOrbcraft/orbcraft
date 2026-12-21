import type {KerrFluidMetricSample} from './kerrFluidMetric'

export function writeMetric(dst: Float64Array, base: number, g: Readonly<KerrFluidMetricSample>, sg: number): void {
  dst[base] = g.alpha
  dst[base + 1] = g.beta1; dst[base + 2] = g.beta2; dst[base + 3] = g.beta3
  dst[base + 4] = g.g11; dst[base + 5] = g.g12; dst[base + 6] = g.g13
  dst[base + 7] = g.g22; dst[base + 8] = g.g23; dst[base + 9] = g.g33
  dst[base + 10] = sg
}

export function readMetric(src: Float64Array, base: number, out: KerrFluidMetricSample): void {
  out.alpha = src[base]!
  out.beta1 = src[base + 1]!; out.beta2 = src[base + 2]!; out.beta3 = src[base + 3]!
  out.g11 = src[base + 4]!; out.g12 = src[base + 5]!; out.g13 = src[base + 6]!
  out.g22 = src[base + 7]!; out.g23 = src[base + 8]!; out.g33 = src[base + 9]!
}

export function writeSpatialDerivs(dst: Float64Array, base: number, g: Readonly<KerrFluidMetricSample>): void {
  dst.set(g.dAlpha, base)
  dst.set(g.dBeta, base + 3)
  dst.set(g.dGamma, base + 12)
}

export function readSpatialDerivs(src: Float64Array, base: number, out: KerrFluidMetricSample): void {
  for (let i = 0; i < 3; i++) out.dAlpha[i] = src[base + i]!
  for (let i = 0; i < 9; i++) out.dBeta[i] = src[base + 3 + i]!
  for (let i = 0; i < 18; i++) out.dGamma[i] = src[base + 12 + i]!
}
