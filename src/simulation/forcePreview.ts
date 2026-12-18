import type {PlanetForceEvent, PlanetForces} from './planetForces'

/** State required for reversible interaction. The restore callback is local to
 * this solver and may be called repeatedly. It never rolls back upload counters. */
export type CheckpointForces = PlanetForces

function equalEvent(a: PlanetForceEvent, b: PlanetForceEvent) {
  return a.kind===b.kind && a.lon===b.lon && a.lat===b.lat && a.strength===b.strength &&
    a.radiusDeg===b.radiusDeg && a.bearingDeg===b.bearingDeg && a.spin===b.spin
}

/** One active trial per solver. Replace a drag from the exact state at pointer-down.
 * A stable trial can continue to integrate, and commit promotes it without replay.
 * Callers own the immutable input arrays, timing and any persistence. */
export function createForcePreview(solver: CheckpointForces) {
  let baseline: (() => void) | undefined
  let shown: readonly PlanetForceEvent[] = []
  const matches=(events:readonly PlanetForceEvent[])=>shown===events||
    (events.length===shown.length && events.every((event,i)=>equalEvent(event,shown[i])))
  function clear() {baseline=undefined; shown=[]}
  function cancel() {
    if (!baseline) return false
    baseline()
    clear()
    return true
  }
  function preview(events: readonly PlanetForceEvent[]) {
    if (!events.length) return cancel()
    if (baseline && matches(events)) return false
    if (baseline) baseline()
    else baseline=solver.checkpoint()
    try {
      for (const event of events) {
        if (!solver.apply(event)) throw new RangeError('Invalid preview event')
      }
      shown=events
      return true
    } catch(error) {
      cancel()
      throw error
    }
  }
  return {
    get active(){return baseline!==undefined},
    preview, cancel,
    commit(events: readonly PlanetForceEvent[]) {
      if (!baseline || !matches(events)) {cancel();return false}
      clear()
      return true
    },
  }
}
