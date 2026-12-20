/** Eccentric anomaly for an elliptic orbit. Inputs and result in radians. */
export function eccentricAnomaly(phase:number, e:number) {
  const M = Math.atan2(Math.sin(phase),Math.cos(phase))
  // Newton inside a monotone bracket. Fall back to bisection near a flat periapsis.
  let lo = -Math.PI, hi = Math.PI, E = M
  for (let j=0; j<80; j++) {
    const f = E-e*Math.sin(E)-M
    if (f===0) break
    if (f>0) hi=E
    else lo=E
    const next = E-f/(1-e*Math.cos(E))
    if (next===E) break
    E = next>lo && next<hi ? next : (lo+hi)/2
  }
  return E
}

/*
 * Offline high precision path. `eccentricAnomaly` above stays the realtime default (Float64, Newton in a bracket,
 * about 1e-15 absolute away from the parabolic limit). Everything below is opt-in and never called by it.
 * Arithmetic is BigInt fixed point (value * 2^F), so sin/cos, the 2π reduction and the Kepler residual carry
 * more than double precision. Elliptic orbits only: 0 <= e < 1.
 */
export interface PreciseEccentricAnomalyOptions {
  /** Fractional bits of the working fixed point, 64..512. Default 128 (about 38 digits). */
  bits?: number
  /** Iteration cap. Newton stops earlier once the step is below 2^-(bits-8). Default 400. */
  maxIterations?: number
}

export interface PreciseEccentricAnomaly {
  /** Eccentric anomaly in [-π, π], correctly rounded to Float64. */
  E: number
  /** E = hi + lo with hi = E; lo carries ~bits further bits. */
  lo: number
  /** Mean anomaly wrapped to [-π, π] using a π with `bits` + guard bits (not Float64 atan2 of sin/cos). */
  meanAnomaly: number
  /** |E - e sin E - M| evaluated in fixed point, radians. */
  residual: number
  iterations: number
  bits: number
}

const PI_CACHE = new Map<number, bigint>()
const GUARD_BITS = 64

function atanInv(x: bigint, one: bigint) {
  // atan(1/x) = sum (-1)^k / ((2k+1) x^(2k+1))
  const x2 = x*x
  let term = one/x, sum = term, k = 3n
  for (let sign = -1n; term !== 0n; sign = -sign, k += 2n) {
    term /= x2
    sum += sign*(term/k)
  }
  return sum
}

function piFixed(F: number) {
  let pi = PI_CACHE.get(F)
  if (pi===undefined) {
    const one = 1n << BigInt(F+16)
    // Machin: pi = 16 atan(1/5) - 4 atan(1/239)
    pi = (16n*atanInv(5n,one) - 4n*atanInv(239n,one)) >> 16n
    PI_CACHE.set(F,pi)
  }
  return pi
}

function toFixed(x:number, F:number) {
  // Scaling by a power of two is exact; beyond 2^53 every double is an integer, so shift instead of overflowing.
  if (Math.abs(x)>=2**53) return BigInt(x) << BigInt(F)
  return BigInt(Math.trunc(x*2**F))
}

function fromFixed(v:bigint, F:number) {
  return Number(v)/2**F
}

function sinCosFixed(x:bigint, F:number) {
  const sh = BigInt(F), one = 1n << sh
  const x2 = (x*x) >> sh
  let ts = x, tc = one, s = x, c = one
  for (let k=1n; ts!==0n || tc!==0n; k++) {
    tc = -((tc*x2) >> sh)/((2n*k-1n)*2n*k)
    ts = -((ts*x2) >> sh)/(2n*k*(2n*k+1n))
    c += tc
    s += ts
  }
  return {sin:s, cos:c}
}

/**
 * High precision Kepler solve for offline use. Use this when Float64 `eccentricAnomaly` is not enough:
 * e within a few ulps of 1 with tiny mean anomaly, very large phases, or when checking another solver.
 * It starts from the realtime result and polishes with bracketed Newton, so it converges even where the
 * Float64 derivative 1 - e cos E underflows in relative terms.
 */
export function solveEccentricAnomalyPrecise(phase:number, e:number, options:PreciseEccentricAnomalyOptions = {}): PreciseEccentricAnomaly {
  if (!Number.isFinite(phase)) throw new RangeError('phase must be finite')
  if (!(e>=0 && e<1)) throw new RangeError('eccentricity must satisfy 0 <= e < 1')
  const bits = Math.round(options.bits ?? 128)
  if (!(bits>=64 && bits<=512)) throw new RangeError('bits must be within 64..512')
  const F = bits+GUARD_BITS, sh = BigInt(F)
  const maxIterations = options.maxIterations ?? 400
  if(!Number.isSafeInteger(maxIterations)||maxIterations<1)throw RangeError('Invalid iteration limit')
  const pi=piFixed(F)
  // Preserve guard bits through reduction even for the largest binary64 input.
  const extra=Math.abs(phase)>=2**53?1024:0
  const fullPi=extra?piFixed(F+extra):pi,period=2n*fullPi
  let reduced=toFixed(phase,F+extra)%period
  if(reduced>fullPi)reduced-=period
  else if(reduced< -fullPi)reduced+=period
  const M=reduced/(1n<<BigInt(extra))
  const eF = toFixed(e,F)
  // The parabolic limit loses every Float64 digit of 1-e: take it exactly from the Float64 e.
  const oneF = 1n << sh
  let lo = -pi, hi = pi
  let E = toFixed(eccentricAnomaly(fromFixed(M,F),e),F)
  if (E<lo) E=lo
  if (E>hi) E=hi
  const tol = 1n << BigInt(Math.max(F-bits+8,1))
  let iterations = 0
  let sc = sinCosFixed(E,F)
  for (; iterations<maxIterations; iterations++) {
    const f = E - ((eF*sc.sin)>>sh) - M
    if (f===0n) break
    if (f>0n) hi = E
    else lo = E
    const d = oneF - ((eF*sc.cos)>>sh)
    let next = d>0n ? E - (f<<sh)/d : lo
    if (!(next>lo && next<hi)) next = (lo+hi)>>1n
    const step = next>E ? next-E : E-next
    E = next
    sc = sinCosFixed(E,F)
    if (step<=tol) { iterations++; break }
  }
  const resid = E - ((eF*sc.sin)>>sh) - M
  if(iterations>=maxIterations && (resid>tol||resid< -tol))throw RangeError('Kepler iteration limit exceeded')
  const Ehi = fromFixed(E,F)
  return {
    E: Ehi,
    lo: fromFixed(E-toFixed(Ehi,F),F),
    meanAnomaly: fromFixed(M,F),
    residual: Math.abs(fromFixed(resid,F)),
    iterations,
    bits,
  }
}

/** Number-only convenience over `solveEccentricAnomalyPrecise` (same domain, same wrap to [-π, π]). */
export function eccentricAnomalyPrecise(phase:number, e:number, bits = 128) {
  return solveEccentricAnomalyPrecise(phase,e,{bits}).E
}
