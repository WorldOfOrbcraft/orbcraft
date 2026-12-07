import {chronoRanks, type ChronoRank, type ChronoScale, type ChronoUnit} from './types'
import {timeToUnit, type TimeAxisMapping, type TimeWindow} from './time'

export interface ChronoIndex {
  scale: ChronoScale
  byId: ReadonlyMap<string, ChronoUnit>
  children: ReadonlyMap<string | null, readonly ChronoUnit[]>
  /** Units of each rank sorted from oldest to youngest. */
  byRank: ReadonlyMap<ChronoRank, readonly ChronoUnit[]>
}

export function indexChronoScale(scale: ChronoScale): ChronoIndex {
  const byId = new Map<string, ChronoUnit>()
  const children = new Map<string | null, ChronoUnit[]>()
  const byRank = new Map<ChronoRank, ChronoUnit[]>()
  for (const unit of scale.units) {
    byId.set(unit.id, unit)
    let list = children.get(unit.parent)
    if (!list) children.set(unit.parent, list = [])
    list.push(unit)
    let ranked = byRank.get(unit.rank)
    if (!ranked) byRank.set(unit.rank, ranked = [])
    ranked.push(unit)
  }
  const order = (a: ChronoUnit, b: ChronoUnit) => b.older - a.older || b.younger - a.younger
  for (const list of children.values()) list.sort(order)
  for (const list of byRank.values()) list.sort(order)
  return {scale, byId, children, byRank}
}

/** Problems that make a scale unusable: unknown parents, inverted bounds, children outside parents, rank order. */
export function checkChronoScale(scale: ChronoScale): string[] {
  const problems: string[] = []
  const ids = new Set<string>()
  const byId = new Map(scale.units.map(unit => [unit.id, unit]))
  for (const unit of scale.units) {
    if (ids.has(unit.id)) problems.push(`${unit.id}: duplicate id`)
    ids.add(unit.id)
    if (!(unit.older >= unit.younger)) problems.push(`${unit.id}: older bound is younger than younger bound`)
    if (!chronoRanks.includes(unit.rank)) problems.push(`${unit.id}: unknown rank ${unit.rank}`)
    if (unit.parent === null) continue
    const parent = byId.get(unit.parent)
    if (!parent) {problems.push(`${unit.id}: unknown parent ${unit.parent}`); continue}
    if (chronoRanks.indexOf(parent.rank) >= chronoRanks.indexOf(unit.rank)) problems.push(`${unit.id}: rank ${unit.rank} is not finer than parent rank ${parent.rank}`)
    if (unit.older > parent.older + 1e-6 || unit.younger < parent.younger - 1e-6) problems.push(`${unit.id}: extends outside ${parent.id}`)
  }
  return problems
}

/** The unit of each rank that contains an age (younger bound inclusive, older bound exclusive except at the oldest unit). */
export function resolveChronoUnits(index: ChronoIndex, bp: number): Partial<Record<ChronoRank, ChronoUnit>> {
  const found: Partial<Record<ChronoRank, ChronoUnit>> = {}
  for (const [rank, units] of index.byRank) {
    // Units of one rank are contiguous and sorted oldest first: binary search on the younger bound.
    let lo = 0, hi = units.length - 1, hit: ChronoUnit | undefined
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, unit = units[mid]
      if (bp > unit.older) hi = mid - 1
      else if (bp < unit.younger) lo = mid + 1
      else {hit = unit; if (bp === unit.older && mid > 0 && units[mid - 1].younger === bp) hit = units[mid - 1]; break}
    }
    if (hit) found[rank] = hit
  }
  return found
}
/** The finest unit containing an age. */
export function finestChronoUnit(index: ChronoIndex, bp: number): ChronoUnit | undefined {
  const units = resolveChronoUnits(index, bp)
  for (let i = chronoRanks.length - 1; i >= 0; i--) if (units[chronoRanks[i]]) return units[chronoRanks[i]]
  return undefined
}
/** Ancestors from the root to the unit itself. */
export function chronoPath(index: ChronoIndex, id: string): ChronoUnit[] {
  const path: ChronoUnit[] = []
  for (let unit = index.byId.get(id); unit; unit = unit.parent === null ? undefined : index.byId.get(unit.parent)) path.unshift(unit)
  return path
}

export interface ChronoBand {unit: ChronoUnit; row: number; start: number; end: number}
/**
 * Bands to draw for a window: one row per rank present in the scale, coarse to fine.
 * A rank is shown only while its median visible unit spans at least `minPixels`, so zooming
 * reveals finer ranks. Positions are in pixels from the older edge.
 */
export function visibleChronoBands(index: ChronoIndex, window: TimeWindow, widthPx: number, options: TimeAxisMapping & {minPixels?: number; maxRows?: number} = {}): {ranks: ChronoRank[]; bands: ChronoBand[]} {
  const minPixels = options.minPixels ?? 18
  const ranks: ChronoRank[] = []
  const bands: ChronoBand[] = []
  for (const rank of chronoRanks) {
    const units = index.byRank.get(rank)
    if (!units?.length) continue
    const visible = units.filter(unit => unit.older >= window.younger && unit.younger <= window.older)
    if (!visible.length) continue
    const spans = visible.map(unit => {
      const start = Math.max(0, timeToUnit(Math.min(unit.older, window.older), window, options)) * widthPx
      const end = Math.min(1, timeToUnit(Math.max(unit.younger, window.younger), window, options)) * widthPx
      return {unit, start, end}
    })
    const widths = spans.map(s => s.end - s.start).sort((a, b) => a - b)
    if (ranks.length && widths[widths.length >> 1] < minPixels) break
    const row = ranks.length
    ranks.push(rank)
    for (const span of spans) bands.push({...span, row})
    if (options.maxRows && ranks.length >= options.maxRows) break
  }
  return {ranks, bands}
}
