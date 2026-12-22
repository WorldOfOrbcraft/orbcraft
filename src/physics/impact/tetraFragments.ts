import type {ImpactVector} from './offline'
import type {TetraState} from './tetra'

export interface TetraFragment {
  nodeIndices: number[]
  cellIndices: number[]
  massKg: number
  centerM: ImpactVector
  velocityMs: ImpactVector
  angularMomentumKgM2S: ImpactVector
  kineticJ: number
  internalKineticJ: number
}

/** Components share current vertex indices, including vertex-only contacts.
 * Masses are the lumped nodal masses, as returned by inspectTetra. Components
 * and their indices are ordered by their first cell and ascending indices. */
export function tetraFragments(state: TetraState, massesKg: readonly number[]): TetraFragment[] {
  const {nodes, elements} = state
  if (massesKg.length !== nodes.length || nodes.some((node, i) =>
    !(massesKg[i] > 0 && Number.isFinite(massesKg[i])) ||
    node.positionM.length !== 3 || node.velocityMs.length !== 3 ||
    !node.positionM.every(Number.isFinite) || !node.velocityMs.every(Number.isFinite))) {
    throw RangeError('Invalid tetrahedral nodal masses or state')
  }
  const parent = nodes.map((_, i) => i), rank = nodes.map(() => 0), used = nodes.map(() => false)
  function root(index: number): number {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]]
      index = parent[index]
    }
    return index
  }
  for (const cell of elements) {
    if (cell.nodes.length !== 4 || new Set(cell.nodes).size !== 4 ||
      cell.nodes.some(i => !Number.isSafeInteger(i) || i < 0 || i >= nodes.length)) {
      throw RangeError('Invalid tetrahedral connectivity')
    }
    for (const index of cell.nodes) {
      used[index] = true
      let a = root(cell.nodes[0]), b = root(index)
      if (a === b) continue
      if (rank[a] < rank[b]) [a, b] = [b, a]
      parent[b] = a
      if (rank[a] === rank[b]) rank[a]++
    }
  }
  if (used.some(value => !value)) throw RangeError('Unused tetrahedral vertex')
  const groups = new Map<number, TetraFragment>()
  elements.forEach((cell, index) => {
    const key = root(cell.nodes[0])
    let group = groups.get(key)
    if (!group) {
      group = {nodeIndices: [], cellIndices: [], massKg: 0, centerM: [0, 0, 0], velocityMs: [0, 0, 0],
        angularMomentumKgM2S: [0, 0, 0], kineticJ: 0, internalKineticJ: 0}
      groups.set(key, group)
    }
    group.cellIndices.push(index)
  })
  nodes.forEach((node, i) => {
    const group = groups.get(root(i))!, mass = massesKg[i]
    group.nodeIndices.push(i)
    group.massKg += mass
    for (let d = 0; d < 3; d++) {
      group.centerM[d] += mass * node.positionM[d]
      group.velocityMs[d] += mass * node.velocityMs[d]
    }
  })
  for (const group of groups.values()) {
    for (let d = 0; d < 3; d++) {
      group.centerM[d] /= group.massKg
      group.velocityMs[d] /= group.massKg
    }
    for (const i of group.nodeIndices) {
      const {positionM: x, velocityMs: v} = nodes[i], m = massesKg[i]
      const r = x.map((value, d) => value - group.centerM[d])
      const u = v.map((value, d) => value - group.velocityMs[d])
      group.angularMomentumKgM2S[0] += m * (r[1] * u[2] - r[2] * u[1])
      group.angularMomentumKgM2S[1] += m * (r[2] * u[0] - r[0] * u[2])
      group.angularMomentumKgM2S[2] += m * (r[0] * u[1] - r[1] * u[0])
      group.kineticJ += .5 * m * (v[0] ** 2 + v[1] ** 2 + v[2] ** 2)
      group.internalKineticJ += .5 * m * (u[0] ** 2 + u[1] ** 2 + u[2] ** 2)
    }
  }
  return [...groups.values()]
}
