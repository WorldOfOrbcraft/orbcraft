// Adaptive Gauss–Kronrod (G7, K15) quadrature used by the accretion-disk flux integrals (transferDisk.ts).
// Nodes and weights are the QUADPACK qk15 set (Piessens et al. 1983); tests integrate monomials to confirm them.
// The integrand is only ever evaluated in the open interval (a, b), never at an endpoint.

const XGK = [
  0.991455371120812639206854697526329, 0.949107912342758524526189684047851, 0.864864423359769072789712788640926,
  0.741531185599394439863864773280788, 0.586087235467691130294144838258730, 0.405845151377397166906606412076961,
  0.207784955007898467600689403773245, 0
]
const WGK = [
  0.022935322010529224963732008058970, 0.063092092629978553290700663189204, 0.104790010322250183839876322541518,
  0.140653259715525918745189590510238, 0.169004726639267902826583426598550, 0.190350578064785409913256402421014,
  0.204432940075298892414161999234649, 0.209482141084727828012999174891714
]
// 7-point Gauss weights for the nodes XGK[1], XGK[3], XGK[5] and the centre.
const WG = [
  0.129484966168869693270611432679082, 0.279705391489276667901467771423780,
  0.381830050505118944950369775488975, 0.417959183673469387755102040816327
]

export interface QuadratureResult {
  /** Integral estimate (the 15-point Kronrod value of every accepted panel, summed). */
  value: number
  /** Sum of |K15 − G7| over accepted panels; a conservative bound for smooth integrands. */
  error: number
  evaluations: number
  /** False when a panel reached `maxDepth` before meeting the tolerance. */
  converged: boolean
}

export interface QuadratureOptions {
  /** Relative tolerance on the whole integral, default 1e-12. */
  relTol?: number
  /** Absolute tolerance, default 0. */
  absTol?: number
  /** Bisection depth limit per panel, default 40. */
  maxDepth?: number
  /** Panel budget, default 4000; reaching it ends refinement with converged = false. */
  maxPanels?: number
}

/** One 15-point Kronrod panel and its embedded 7-point Gauss estimate. */
export function gaussKronrod15(f: (x: number) => number, a: number, b: number): {value: number, error: number, absolute: number} {
  const c = 0.5 * (a + b), h = 0.5 * (b - a)
  const fc = f(c)
  let k = fc * WGK[7]!, g = fc * WG[3]!, abs = Math.abs(fc) * WGK[7]!
  for (let j = 0; j < 7; j++) {
    const dx = h * XGK[j]!
    const f1 = f(c - dx), f2 = f(c + dx), s = f1 + f2
    k += WGK[j]! * s
    abs += WGK[j]! * (Math.abs(f1) + Math.abs(f2))
    if (j & 1) g += WG[j >> 1]! * s
  }
  return {value: k * h, error: Math.abs((k - g) * h), absolute: abs * Math.abs(h)}
}

/** ∫ₐᵇ f(x) dx by global adaptive bisection; b < a gives the negated integral. Throws on non-finite limits. */
export function integrateAdaptive(f: (x: number) => number, a: number, b: number, options: QuadratureOptions = {}): QuadratureResult {
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw new RangeError('integrateAdaptive: limits must be finite')
  if (a === b) return {value: 0, error: 0, evaluations: 0, converged: true}
  if (b < a) {
    const r = integrateAdaptive(f, b, a, options)
    return {...r, value: -r.value}
  }
  const relTol = options.relTol ?? 1e-12, absTol = options.absTol ?? 0, maxDepth = options.maxDepth ?? 40
  if (!(relTol >= 0 && absTol >= 0 && Number.isInteger(maxDepth) && maxDepth >= 0)) throw new RangeError('integrateAdaptive: invalid tolerance or depth')
  let evaluations = 0
  const counted = (x: number) => { evaluations++; return f(x) }
  const first = gaussKronrod15(counted, a, b)
  const tol = Math.max(absTol, relTol * Math.abs(first.value))
  // Global refinement (QUADPACK qag): bisect the panel with the largest error until the summed error meets the
  // tolerance. A panel whose error is at its rounding floor (50 ε ∫|f|) or at maxDepth is final; so is any panel when the
  // panel budget is spent. This also handles integrable endpoint singularities, which a per-panel tolerance would not.
  type Panel = {lo: number, hi: number, depth: number, value: number, error: number, absolute: number}
  const maxPanels = options.maxPanels ?? 4000
  const panels: Panel[] = [{lo: a, hi: b, depth: 0, ...first}]
  const final = (p: Panel) => p.depth >= maxDepth || p.error <= 50 * Number.EPSILON * p.absolute ||
    p.hi - p.lo <= 4 * Number.EPSILON * Math.max(Math.abs(p.lo), Math.abs(p.hi))
  let value = first.value, error = first.error
  while (error > tol && panels.length < maxPanels) {
    let worst = -1
    for (let i = 0; i < panels.length; i++) {
      const p = panels[i]!
      if (!final(p) && (worst < 0 || p.error > panels[worst]!.error)) worst = i
    }
    if (worst < 0) break
    const p = panels[worst]!, mid = 0.5 * (p.lo + p.hi)
    const left = {lo: p.lo, hi: mid, depth: p.depth + 1, ...gaussKronrod15(counted, p.lo, mid)}
    const right = {lo: mid, hi: p.hi, depth: p.depth + 1, ...gaussKronrod15(counted, mid, p.hi)}
    panels[worst] = left
    panels.push(right)
    value += left.value + right.value - p.value
    error += left.error + right.error - p.error
  }
  // Recompute the sums without the incremental drift.
  value = 0; error = 0
  let floor = 0
  for (const p of panels) { value += p.value; error += p.error; floor += 50 * Number.EPSILON * p.absolute }
  const converged = error <= Math.max(tol, floor)
  return {value, error, evaluations, converged}
}
