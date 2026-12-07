import type {ContentEvent, EventKind, Hypothesis, LocalizedText, Measure} from './types'
import {duration, midpoint} from './time'

/** Measures are comparable only when metric, unit and scope wording agree. */
export function measureKey(measure: Pick<Measure, 'metric' | 'unit' | 'scope'>): string {
  return `${measure.metric}|${measure.unit}|${measure.scope.en.trim().toLowerCase()}`
}
/** Central value: the stated value, else the midpoint of low/high, else undefined. */
export function measureValue(measure: Measure): number | undefined {
  if (measure.value !== undefined) return measure.value
  if (measure.low !== undefined && measure.high !== undefined) return (measure.low + measure.high) / 2
  return measure.low ?? measure.high
}

export interface LedgerRow {
  event: ContentEvent
  /** Measure for the active comparison, if the event has one with the same key. */
  measure?: Measure
  value?: number
  rank?: number
}
export interface LedgerComparison {key: string; metric: string; unit: string; scope: LocalizedText; count: number}

/** Comparisons available across events, most widely shared first. */
export function ledgerComparisons(events: readonly ContentEvent[]): LedgerComparison[] {
  const found = new Map<string, LedgerComparison>()
  for (const event of events) {
    const seen = new Set<string>()
    for (const measure of event.measures ?? []) {
      const key = measureKey(measure)
      if (seen.has(key)) continue
      seen.add(key)
      const entry = found.get(key)
      if (entry) entry.count++
      else found.set(key, {key, metric: measure.metric, unit: measure.unit, scope: measure.scope, count: 1})
    }
  }
  return [...found.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
}

export type LedgerSort = 'age' | 'severity' | 'duration'
export interface LedgerOptions {kinds?: readonly EventKind[]; comparison?: string; sort?: LedgerSort; window?: {older: number; younger: number}}
/**
 * Rows for an event ledger ("settlement board"). Severity sorting ranks only events with a
 * measure of the selected comparison key; others follow by age, unranked.
 */
export function buildLedger(events: readonly ContentEvent[], options: LedgerOptions = {}): LedgerRow[] {
  const rows: LedgerRow[] = events
    .filter(event => !options.kinds || options.kinds.includes(event.kind))
    .filter(event => !options.window || (event.time.older >= options.window.younger && event.time.younger <= options.window.older))
    .map(event => {
      const measure = options.comparison ? event.measures?.find(m => measureKey(m) === options.comparison) : undefined
      return {event, measure, value: measure && measureValue(measure)}
    })
  const byAge = (a: LedgerRow, b: LedgerRow) => midpoint(b.event.time) - midpoint(a.event.time)
  const sort = options.sort ?? 'age'
  if (sort === 'age') return rows.sort(byAge)
  if (sort === 'duration') return rows.sort((a, b) => duration(b.event.time) - duration(a.event.time) || byAge(a, b))
  const ranked = rows.filter(row => row.value !== undefined).sort((a, b) => b.value! - a.value! || byAge(a, b))
  ranked.forEach((row, i) => row.rank = i + 1)
  return ranked.concat(rows.filter(row => row.value === undefined).sort(byAge))
}

export interface CauseSummary {hypothesis: Hypothesis; supports: number; contradicts: number; contextualizes: number}
export function summarizeCauses(event: ContentEvent): CauseSummary[] {
  const order = {leading: 0, contributing: 1, contested: 2, rejected: 3}
  return (event.causes ?? []).map(hypothesis => {
    const summary = {hypothesis, supports: 0, contradicts: 0, contextualizes: 0}
    for (const link of hypothesis.claims) summary[link.relation]++
    return summary
  }).sort((a, b) => order[a.hypothesis.status] - order[b.hypothesis.status] || b.supports - a.supports)
}

/** Event markers for a time axis: one per event, phases nested. */
export function eventMarkers(events: readonly ContentEvent[]) {
  return events.map(event => ({
    id: event.id, kind: event.kind, older: event.time.older, younger: event.time.younger,
    phases: (event.phases ?? []).map(phase => ({id: phase.id, older: phase.time.older, younger: phase.time.younger})),
  })).sort((a, b) => b.older - a.older)
}
