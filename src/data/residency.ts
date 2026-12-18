// Fixed-budget residency for tiered images: which level each visible item should hold, which load is affordable now, and what
// to evict first. The allocator is pure: it never loads, decodes or draws, so a texture cache, a tile pyramid or a DEM
// pyramid can share it. A caller keeps its own loader and its own hysteresis on the size an item wants.
//
// The policy, in the order it matters:
//   1. every drawn item keeps its floor level (a preview), even over budget; that is the only level that may overshoot;
//   2. every drawn item then gets an *adequate* level (pixels at least `adequate` of what it wants, default one half), in
//      the order of clarity gained per byte, so a big disc cannot take the bytes a small one needs to look right;
//   3. what is left goes to sharper levels, again by clarity gained per byte, weighted by `weight` (usually on-screen size).
// A level already held is cheaper to keep than to fetch, so its step is favoured by `keep` and a ranking that wobbles
// does not evict and refetch the same levels. The result is a steady state; nothing here is sticky, so a plan made
// after the pressure is gone raises the targets again.

export interface ResidencyTier {
  /** Texels across the level, the same unit for every level of one item. */
  readonly px: number
  /** Decoded bytes the level holds while resident. */
  readonly bytes: number
}
export interface ResidencyItem {
  /** Levels from the softest to the sharpest. */
  readonly tiers: readonly ResidencyTier[]
  /** Level the item's on-screen size asks for, -1 for none. Callers apply their own hysteresis before this. */
  readonly desired: number
  /** Importance, default 1: usually the on-screen diameter. Only ratios between items matter. */
  readonly weight?: number
  /** Level kept whatever the budget (a preview), default -1: the item may hold nothing. */
  readonly floor?: number
  /** True for a level already decoded, so keeping it costs no download. */
  readonly held?: (tier: number) => boolean
}
export interface ResidencyOptions {
  /** Bytes all items together may hold. */
  readonly budget: number
  /** Bytes held by things outside the plan that cannot move (default 0). */
  readonly reserved?: number
  /** Share of the desired level's pixels that already counts as clear (default 0.5; at most 1). */
  readonly adequate?: number
  /** Efficiency factor for a step into a level that is already held (default 1.25). */
  readonly keep?: number
}
export interface ResidencyPlan {
  /** Level each item should hold at steady state, parallel to the items, -1 for none. */
  readonly targets: number[]
  /** Bytes of the targets (floors included). */
  readonly bytes: number
  /** Bytes the desired levels would hold. */
  readonly wanted: number
  /** `wanted - bytes`, never negative. */
  readonly shortfall: number
  /** True when some target is below its desired level, or the floors alone exceed the budget. */
  readonly constrained: boolean
  /** True when some item is below its adequate level. */
  readonly starved: boolean
}

const bytesOf = (item: ResidencyItem, tier: number) => tier < 0 ? 0 : item.tiers[tier].bytes
const clarity = (item: ResidencyItem, tier: number, desired: number) =>
  tier < 0 ? 0 : Math.min(1, item.tiers[tier].px / item.tiers[desired].px)

/** Lowest level whose pixels reach `ratio` of the desired level's, so the result is never above `desired`. */
export function adequateTier(tiers: readonly ResidencyTier[], desired: number, ratio = 0.5): number {
  if (desired <= 0) return desired
  const wanted = tiers[desired].px * Math.min(1, Math.max(0, ratio))
  let i = 0
  while (i < desired && tiers[i].px < wanted) i++
  return i
}

export function planResidency(items: readonly ResidencyItem[], options: ResidencyOptions): ResidencyPlan {
  const keep = Math.max(1, options.keep ?? 1.25)
  const targets: number[] = new Array(items.length)
  const desired: number[] = new Array(items.length)
  let free = options.budget - (options.reserved ?? 0), wanted = 0
  for (let i = 0; i < items.length; i++) {
    const item = items[i], top = item.tiers.length - 1
    const floor = Math.min(item.floor ?? -1, top)
    const goal = Math.min(item.desired, top)
    desired[i] = Math.max(goal, floor)
    targets[i] = floor
    free -= bytesOf(item, floor)
    wanted += bytesOf(item, desired[i])
  }
  const floorsOver = free < 0
  for (const pass of [0, 1]) {
    for (;;) {
      let pick = -1, best = -Infinity, bestWeight = -Infinity, cost = 0
      for (let i = 0; i < items.length; i++) {
        const item = items[i], now = targets[i]
        const limit = pass === 0 ? adequateTier(item.tiers, desired[i], options.adequate) : desired[i]
        if (now >= limit) continue
        const next = now + 1, delta = bytesOf(item, next) - bytesOf(item, now)
        if (delta > free) continue
        const weight = item.weight ?? 1
        const gain = weight * (clarity(item, next, desired[i]) - clarity(item, now, desired[i]))
        const efficiency = (delta <= 0 ? Infinity : gain / delta) * (item.held?.(next) ? keep : 1)
        if (efficiency > best || efficiency === best && weight > bestWeight) {pick = i; best = efficiency; bestWeight = weight; cost = delta}
      }
      if (pick < 0) break
      targets[pick]++; free -= cost
    }
  }
  let bytes = 0, constrained = floorsOver, starved = floorsOver
  for (let i = 0; i < items.length; i++) {
    bytes += bytesOf(items[i], targets[i])
    if (targets[i] < desired[i]) {
      constrained = true
      if (targets[i] < adequateTier(items[i].tiers, desired[i], options.adequate)) starved = true
    }
  }
  return {targets, bytes, wanted, shortfall: Math.max(0, wanted - bytes), constrained, starved}
}

/**
 * The sharpest level above `shown` and up to `goal` that fits `free` bytes, -1 when none does. `free` is the budget minus
 * everything that stays resident while the load runs, including the level now shown (make before break). Pass
 * `free + shown level bytes` only after deciding that a blank or softer moment is acceptable (see `softEnough`).
 */
export function affordableTier(tiers: readonly ResidencyTier[], shown: number, goal: number, free: number): number {
  for (let k = Math.min(goal, tiers.length - 1); k > shown; k--) if (tiers[k].bytes <= free) return k
  return -1
}

/** True when the shown level has fewer than `ratio` (default 0.5) of the goal level's pixels, soft enough to justify dropping it first. */
export function softEnough(tiers: readonly ResidencyTier[], shown: number, goal: number, ratio = 0.5): boolean {
  return shown < 0 || tiers[shown].px < ratio * tiers[goal].px
}

export interface EvictionCandidate<T> {
  readonly item: T
  readonly bytes: number
  /** Last time the level was drawn; older goes first. */
  readonly lastUsed: number
  /** A floor level (preview): evicted only after every other candidate. */
  readonly floor?: boolean
}
export interface Evictions<T> {readonly victims: T[]; readonly freed: number; readonly enough: boolean}

/** Candidates to release, least recently used first and floors last, until `need` bytes are free. Nothing is released when `need <= 0`. */
export function chooseEvictions<T>(candidates: readonly EvictionCandidate<T>[], need: number): Evictions<T> {
  const victims: T[] = []
  let freed = 0
  if (need > 0) {
    const order = candidates.map((c, i) => i).sort((a, b) => {
      const x = candidates[a], y = candidates[b]
      return +!!x.floor - +!!y.floor || x.lastUsed - y.lastUsed || a - b
    })
    for (const i of order) {
      if (freed >= need) break
      victims.push(candidates[i].item); freed += candidates[i].bytes
    }
  }
  return {victims, freed, enough: freed >= need}
}
