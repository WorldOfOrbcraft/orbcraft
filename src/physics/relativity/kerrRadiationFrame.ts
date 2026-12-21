import {cholesky3x3, isValidKerrFluidMetricSample, type KerrFluidMetricSample} from './kerrFluidMetric'
import type {RadM1Moments, RadM1Conserved} from './radM1Types'

type Triple = [number, number, number]

/** Eulerian spatial triad for γ = LLᵀ. Vectors transform by Lᵀ, covectors by L⁻¹. */
export function kerrRadiationFrame(g: Readonly<KerrFluidMetricSample>) {
  const l = new Float64Array(6)
  if (!isValidKerrFluidMetricSample(g) || !cholesky3x3(g, l))
    throw new RangeError('Invalid stationary metric for radiation')
  const a = l[0]!, b = l[1]!, c = l[2]!, d = l[3]!, e = l[4]!, f = l[5]!
  return {
    sqrtGamma: a*c*f,
    toLocalVector(x: number, y: number, z: number): Triple {
      return [a*x+b*y+d*z, c*y+e*z, f*z]
    },
    fromLocalVector(x: number, y: number, z: number): Triple {
      const w = z/f, v = (y-e*w)/c
      return [(x-b*v-d*w)/a, v, w]
    },
    toLocalCovector(x: number, y: number, z: number): Triple {
      const u = x/a, v = (y-b*u)/c
      return [u, v, (z-d*u-e*v)/f]
    },
    fromLocalCovector(x: number, y: number, z: number): Triple {
      return [a*x, b*x+c*y, d*x+e*y+f*z]
    },
  }
}

/** Undensitized Killing energy and covariant momentum. */
export function kerrRadiationConserved(r: RadM1Moments, g: KerrFluidMetricSample): RadM1Conserved {
  if (!(Number.isFinite(r.E) && r.E > 0 && Math.hypot(r.fx,r.fy,r.fz) <= r.E))
    throw new RangeError('Non-realizable radiation')
  const [fx,fy,fz] = kerrRadiationFrame(g).fromLocalCovector(r.fx,r.fy,r.fz)
  return {eK:g.alpha*r.E-g.beta1*fx-g.beta2*fy-g.beta3*fz,fx,fy,fz}
}
