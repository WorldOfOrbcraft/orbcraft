// Per-frame-window scheduler for the impact rock painter's incremental bake jobs (docs/impact-budget.md).
//
// A window grants `units` of reported work (the painter's bakeBudget) and `ms` of measured main-thread time on the
// painter's clock. The reported units underprice expensive stretches (magma pores, shading, GC), so the time bound
// is what keeps a frame near its share: a step starts only while the window's measured time plus that job's last
// step time stays within `ms`. The first step of a window always runs, so even a job whose single step exceeds the
// bound advances one step per window it is offered.
//
// Contention is served in turn: a job (started or not) that was refused in the previous window has priority over
// jobs served more recently; those yield for this window. With k jobs competing, each advances at least once every
// k windows, whatever the draw order. Results never depend on timing: jobs are deterministic and only their finish
// frame moves, so every machine ends with the same pixels. Infinite budgets never refuse and keep draw order.
import type {RGB} from '../impactArt/palette'
import {heatPixels, type RockField} from './pixels'

export interface BakeBudget {
  /** Opens a new window: refills units and time, and promotes last window's refusals to priority. */
  open(sameView?: boolean): void
  /** Whether `id` may take a step now. When not, the refusal is remembered for the next window. */
  admit(id: string): boolean
  /** Runs one step of `job`, charging its reported units and measured time to the window. */
  step<T>(id: string, job: Generator<number, T>): IteratorResult<number, T>
  /** Whether the job just stepped may continue within this window (no refusal is recorded). */
  more(id: string): boolean
  /** Charges main-thread time spent outside a step on this window's bake work (sprite upload). */
  charge(ms: number): void
  /** The job finished or was dropped. */
  done(id: string): void
  clear(): void
  /** Units and ms left in this window (for diagnostics). */
  readonly left: {units: number, ms: number}
}

export function createBakeBudget(units: number, ms: number, now: () => number, live: (id: string) => boolean): BakeBudget {
  let window = 0, work = units, spent = 0, stepped = false
  // Last window each job was served, or the first window it was refused if it has not been served yet.
  const since = new Map<string, number>()
  // Last measured step time per job: the estimate for its next step.
  const cost = new Map<string, number>()
  let waiting = new Set<string>(), refused = new Set<string>()

  const room = (id: string) => work > 0 && (!stepped || (spent < ms && spent + (cost.get(id) ?? 0) <= ms))
  // Another job refused last window has waited longer than this one.
  const behind = (id: string) => {
    if (!waiting.size) return false
    const mine = since.get(id) ?? window
    for (const o of waiting) {
      if (o === id) continue
      const s = since.get(o)
      if (s !== undefined && s < window && s < mine) return true
    }
    return false
  }
  return {
    open(sameView = false) {
      window++; work = units; spent = 0; stepped = false
      // Moving frames rotate service across jobs. With fixed requests finish
      // the earliest missing layers first so fields can leave the LRU for good.
      waiting = refused; refused = new Set()
      if (sameView) waiting.clear()
      for (const id of since.keys()) if (!waiting.has(id) && !live(id)) { since.delete(id); cost.delete(id) }
    },
    admit(id) {
      if (room(id) && !behind(id)) return true
      refused.add(id)
      if (!since.has(id)) since.set(id, window)
      return false
    },
    step(id, job) {
      const t = now()
      const r = job.next()
      const dt = Math.max(0, now() - t)
      spent += dt; stepped = true
      since.set(id, window); cost.set(id, dt)
      if (!r.done) work -= r.value
      return r
    },
    more: room,
    charge(dt) { if (dt > 0) spent += dt },
    done(id) { since.delete(id); cost.delete(id); refused.delete(id) },
    clear() { since.clear(); cost.clear(); waiting.clear(); refused.clear(); work = units; spent = 0; stepped = false },
    get left() { return {units: work, ms: Math.max(0, ms - spent)} },
  }
}

// A heat layer in row chunks, bit-identical to one heatPixels call: each chunk runs heatPixels on the contiguous
// slice of the sprite that holds its pixels (idx ascends, so slices are disjoint and the slice clear touches only
// pixels outside the silhouette or of this chunk). Reports idx.length units in all, as the single step did.
export function* heatJob(F: RockField, colour: (t: number) => RGB, from: number, gain: number): Generator<number, Uint8ClampedArray> {
  const {idx} = F, n = idx.length, out = new Uint8ClampedArray(F.side * F.side * 4)
  let ascending = true
  for (let j = 1; j < n && ascending; j++) ascending = idx[j] > idx[j - 1]
  if (!ascending || n === 0) { heatPixels(F, colour, from, gain, out); yield n; return out }
  const chunk = Math.max(512, Math.ceil(n / F.side) * 32)
  for (let j0 = 0; j0 < n; j0 += chunk) {
    const j1 = Math.min(n, j0 + chunk), i0 = idx[j0], i1 = idx[j1 - 1] + 1
    const local = new Int32Array(j1 - j0)
    for (let j = j0; j < j1; j++) local[j - j0] = idx[j] - i0
    heatPixels({...F, idx: local, cov: F.cov.subarray(i0, i1), heat: F.heat.subarray(j0, j1)}, colour, from, gain, out.subarray(i0 * 4, i1 * 4))
    yield j1 - j0
  }
  return out
}
