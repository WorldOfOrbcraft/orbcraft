// Power networks (layer: authored budgets, with exact energy bookkeeping). Sources and loads sit on nodes; circuits
// are links between nodes, and each connected circuit is an independent network with its own pool: a thruster on
// its own supply does not compete with a stabilisation field on another. Within a network, higher priorities are
// served first and a tier that cannot be met in full is scaled evenly. A source switched off, or cut from its loads
// by a broken link, supplies nothing; that changes capability, never mass.
import {components, type GraphEdge} from './components'

export interface PowerSource {node: number; storedJ: number; capacityJ: number; maxPowerW: number; rechargeW?: number; enabled?: boolean}
export interface PowerLoad {node: number; demandW: number; priority?: number; enabled?: boolean}
export interface PowerResult {
  /** Power delivered to each load (W). */
  suppliedW: number[]
  /** Energy stored in each source after the step (J). */
  storedJ: number[]
  /** Network label of each node. */
  network: Int32Array
  /** Recharge that did not fit in storage (J). */
  spilledJ: number
}

export function allocatePower(problem: {nodeCount: number; circuits: readonly GraphEdge[]; sources: readonly PowerSource[]; loads: readonly PowerLoad[]; dtS: number}): PowerResult {
  const {nodeCount, circuits, sources, loads, dtS} = problem
  if (!(dtS > 0)) throw new RangeError('Invalid power step')
  const network = components(nodeCount, circuits)
  const stored = sources.map(s => s.storedJ), supplied = loads.map(() => 0)
  let spilled = 0
  // Recharge first (bounded by capacity), then serve the loads from what the network's sources can give this step.
  sources.forEach((s, i) => {
    if (s.enabled === false) return
    const add = (s.rechargeW ?? 0) * dtS, room = Math.max(0, s.capacityJ - stored[i])
    stored[i] += Math.min(add, room); spilled += Math.max(0, add - room)
  })
  const labels = new Set(network)
  for (const net of labels) {
    const own = sources.map((s, i) => i).filter(i => sources[i].enabled !== false && network[sources[i].node] === net)
    const available = own.map(i => Math.min(stored[i], sources[i].maxPowerW * dtS))
    let pool = available.reduce((a, b) => a + b, 0)
    const total = pool
    const users = loads.map((l, i) => i).filter(i => loads[i].enabled !== false && network[loads[i].node] === net && loads[i].demandW > 0)
    const tiers = [...new Set(users.map(i => loads[i].priority ?? 0))].sort((a, b) => b - a)
    for (const tier of tiers) {
      const members = users.filter(i => (loads[i].priority ?? 0) === tier)
      const need = members.reduce((sum, i) => sum + loads[i].demandW * dtS, 0)
      const ratio = need > 0 ? Math.min(1, pool / need) : 0
      for (const i of members) supplied[i] = loads[i].demandW * ratio
      pool -= need * ratio
    }
    // Draw what was used from each source in proportion to what it could give.
    const used = total - pool
    own.forEach((i, k) => {if (total > 0) stored[i] -= used * available[k] / total})
  }
  return {suppliedW: supplied, storedJ: stored, network, spilledJ: spilled}
}
