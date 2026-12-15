// Connected components by union–find: the one implementation for the connection graph, the load solver's
// grounding and the power networks.
export interface GraphEdge {a: number; b: number}

/** Component label of each node (0, 1, … in order of each component's first node); `keep(edge, index)` filters edges. */
export function components(nodeCount: number, edges: readonly GraphEdge[], keep?: (edge: GraphEdge, index: number) => boolean): Int32Array {
  const parent = Int32Array.from({length: nodeCount}, (_, i) => i)
  const find = (i: number) => {while (parent[i] !== i) {parent[i] = parent[parent[i]]; i = parent[i]} return i}
  edges.forEach((e, i) => {
    if (keep && !keep(e, i)) return
    const a = find(e.a), b = find(e.b)
    if (a !== b) parent[Math.max(a, b)] = Math.min(a, b)
  })
  const label = new Int32Array(nodeCount).fill(-1), next = new Map<number, number>()
  for (let i = 0; i < nodeCount; i++) {
    const r = find(i)
    if (!next.has(r)) next.set(r, next.size)
    label[i] = next.get(r)!
  }
  return label
}

