// Two-parent provenance of shatter fragments.
//
// `advanceCollisions` keeps mass, volume, centre of mass and momentum of a shattered pair exactly, but it does not track
// which parent each fragment's material came from: fragments are spread over a ring (plane) or a sphere (space) about
// the pair's centre of mass. Callers that colour, texture or hand fragments over to a parent need a provenance, and they
// need the same one everywhere (sandbox material, shell take-over, prediction, replay). This module is that one model.
//
// Model. Each fragment gets a preference key from its position at contact, in the parents' own radii:
//
//   key = |p - a| / radius_a - |p - b| / radius_b          (negative: nearer the surface scale of a)
//
// Parent a's mass is then poured into the fragments in ascending key order, the rest goes to b. This is the monotone
// (optimal) transport of the two masses onto the fragments for that ordering: every source supplies exactly its own
// mass, at most one fragment (or one group of exactly tied keys) is mixed, and a fragment can be credited with more of
// a parent than that parent had only if the fragment masses themselves do not conserve mass. Exactly tied keys share
// the same fraction, so the result does not depend on the order of the fragments. Fragments with a declared `parent`
// (released assembly tiles, pieces ejected from one body) keep it and are taken out of the budgets first.
//
// Limits. This is an allocation consistent with the solver's conservation laws, not a hydrocode: real impacts mix and
// vaporise material, and a fragment's interior may differ from its surface. Without both parent masses the fill is
// skipped and each fragment goes wholly to the parent with the smaller key, the unconstrained geometric limit.
// Deterministic, allocation-light, O(n log n) in the fragment count.

export interface OriginParent {
  id?: number
  x: number
  y: number
  z?: number
  radius: number
  mass?: number
}
export interface OriginFragment {
  x: number
  y: number
  z?: number
  mass: number
  /** Declared parent id. When it names one of the two parents the model does not reassign the fragment. */
  parent?: number
}
export interface FragmentOrigin {
  /** Mass fraction of the fragment that came from parent `a`, 0..1. The rest came from `b`. */
  a: number
  /** Parent that supplied most of it: 0 for `a`, 1 for `b`. An exact half goes to the heavier parent, then the lower id. */
  source: 0 | 1
  /** The caller declared the parent; the model did not assign it. */
  known: boolean
}
export interface ImpactOrigins {
  fragments: FragmentOrigin[]
  /** Mass credited to `a` and to `b`. With `constrained` and mass-conserving fragments it equals the parents' masses. */
  mass: [number, number]
  /** Both parent masses were usable and bounded the assignment. */
  constrained: boolean
}

const good = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const positive = (x: unknown): x is number => good(x) && x > 0

function key(f: OriginFragment, a: OriginParent, b: OriginParent) {
  if (!positive(a.radius) || !positive(b.radius)) return NaN
  const z = f.z ?? 0
  const da = Math.hypot(f.x - a.x, f.y - a.y, z - (a.z ?? 0)), db = Math.hypot(f.x - b.x, f.y - b.y, z - (b.z ?? 0))
  return da / a.radius - db / b.radius
}

/** Assign each fragment of one shatter a mass fraction from each of the two parents, posed at contact. */
export function impactOrigins(fragments: readonly OriginFragment[], a: OriginParent, b: OriginParent): ImpactOrigins {
  // Canonical order by id, so swapping the parents mirrors the result exactly.
  if (good(a.id) && good(b.id) && a.id > b.id) {
    const r = impactOrigins(fragments, b, a)
    return {constrained: r.constrained, mass: [r.mass[1], r.mass[0]],
      fragments: r.fragments.map(o => ({a: 1 - o.a, source: (1 - o.source) as 0 | 1, known: o.known}))}
  }
  const n = fragments.length, share = new Float64Array(n), known = new Uint8Array(n), keys = new Float64Array(n)
  const ids = good(a.id) && good(b.id) && a.id !== b.id
  const weight = (f: OriginFragment) => positive(f.mass) ? f.mass : 0
  let fixedA = 0, fixedB = 0, free = 0
  for (let k = 0; k < n; k++) {
    const f = fragments[k]
    if (ids && f.parent === a.id) {known[k] = 1; share[k] = 1; fixedA += weight(f)}
    else if (ids && f.parent === b.id) {known[k] = 1; fixedB += weight(f)}
    else {keys[k] = key(f, a, b); free += weight(f)}
  }
  const constrained = positive(a.mass) && positive(b.mass)
  if (constrained) {
    const ra = Math.max(0, a.mass! - fixedA), rb = Math.max(0, b.mass! - fixedB)
    const ratio = ra + rb > 0 ? ra / (ra + rb) : a.mass! / (a.mass! + b.mass!)
    // Fragments without a usable position are an even mixture at the remaining ratio.
    let budget = free * ratio
    const order: number[] = []
    for (let k = 0; k < n; k++) if (!known[k]) {
      if (Number.isNaN(keys[k])) {share[k] = ratio; budget -= weight(fragments[k]) * ratio}
      else order.push(k)
    }
    order.sort((i, j) => keys[i] - keys[j])
    for (let start = 0; start < order.length;) {
      let end = start + 1, group = weight(fragments[order[start]])
      while (end < order.length && keys[order[end]] === keys[order[start]]) group += weight(fragments[order[end++]])
      const s = budget <= 0 ? 0 : budget >= group ? 1 : budget / group
      for (let g = start; g < end; g++) share[order[g]] = s
      budget -= group; start = end
    }
  } else {
    for (let k = 0; k < n; k++) if (!known[k]) share[k] = keys[k] < 0 ? 1 : keys[k] > 0 ? 0 : .5
  }
  const heavierA = constrained ? a.mass! >= b.mass! : true
  let ma = 0, mb = 0
  const out: FragmentOrigin[] = new Array(n)
  for (let k = 0; k < n; k++) {
    const s = Math.min(1, Math.max(0, share[k])), w = weight(fragments[k])
    ma += w * s; mb += w * (1 - s)
    out[k] = {a: s, source: s > .5 ? 0 : s < .5 ? 1 : heavierA ? 0 : 1, known: known[k] === 1}
  }
  return {fragments: out, mass: [ma, mb], constrained}
}
