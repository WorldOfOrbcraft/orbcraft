import type {GraphScene} from '../graph/kernel'
import type {LineageNode, LineageTree} from './types'

export interface LineageIndex {
  tree: LineageTree
  byId: ReadonlyMap<string, LineageNode>
  children: ReadonlyMap<string | null, readonly LineageNode[]>
  roots: readonly LineageNode[]
}
export function indexLineage(tree: LineageTree): LineageIndex {
  const byId = new Map(tree.nodes.map(node => [node.id, node]))
  const children = new Map<string | null, LineageNode[]>()
  for (const node of tree.nodes) {
    const key = node.parent !== null && byId.has(node.parent) ? node.parent : null
    let list = children.get(key)
    if (!list) children.set(key, list = [])
    list.push(node)
  }
  return {tree, byId, children, roots: children.get(null) ?? []}
}
export function checkLineage(tree: LineageTree): string[] {
  const problems: string[] = []
  const ids = new Set<string>()
  for (const node of tree.nodes) {
    if (ids.has(node.id)) problems.push(`${node.id}: duplicate id`)
    ids.add(node.id)
  }
  const byId = new Map(tree.nodes.map(node => [node.id, node]))
  for (const node of tree.nodes) {
    if (node.parent !== null && !byId.has(node.parent)) problems.push(`${node.id}: unknown parent ${node.parent}`)
    const seen = new Set<string>()
    for (let at: LineageNode | undefined = node; at; at = at.parent === null ? undefined : byId.get(at.parent)) {
      if (seen.has(at.id)) {problems.push(`${node.id}: parent cycle`); break}
      seen.add(at.id)
    }
    if (node.age && !(node.age.older >= node.age.younger)) problems.push(`${node.id}: inverted age`)
  }
  for (const alt of tree.alternatives ?? []) for (const [from, to] of alt.edges) {
    if (!byId.has(from) || !byId.has(to)) problems.push(`${alt.id}: edge ${from}→${to} names an unknown node`)
  }
  return problems
}
/** Root-to-node path. */
export function lineagePath(index: LineageIndex, id: string): LineageNode[] {
  const path: LineageNode[] = []
  const seen = new Set<string>()
  for (let node = index.byId.get(id); node && !seen.has(node.id); node = node.parent === null ? undefined : index.byId.get(node.parent)) {
    seen.add(node.id)
    path.unshift(node)
  }
  return path
}
export function lineageDescendants(index: LineageIndex, id: string): LineageNode[] {
  const out: LineageNode[] = []
  const stack = [...(index.children.get(id) ?? [])]
  while (stack.length) {
    const node = stack.pop()!
    out.push(node)
    stack.push(...(index.children.get(node.id) ?? []))
  }
  return out
}
/** Nodes whose age interval overlaps an age, for linking a tree to a time cursor. */
export function lineageAt(index: LineageIndex, bp: number): LineageNode[] {
  return index.tree.nodes.filter(node => node.age && node.age.older >= bp && node.age.younger <= bp)
}

/**
 * Scene for the `orbcraft/graph` WASM viewport. Numeric ids follow node order; alternative
 * topologies become non-zero alternative groups. `ids[n]` maps a numeric id back.
 */
export function lineageGraphScene(tree: LineageTree, group: (node: LineageNode) => number = () => 0): {scene: GraphScene; ids: string[]} {
  const ids = tree.nodes.map(node => node.id)
  const numeric = new Map(ids.map((id, i) => [id, i]))
  const scene: GraphScene = {
    tree: true,
    nodes: tree.nodes.map((node, i) => ({id: i, label: node.label, parent: node.parent === null ? null : numeric.get(node.parent) ?? null, group: group(node)})),
  }
  const alternatives = tree.alternatives ?? []
  if (alternatives.length) scene.edges = alternatives.flatMap((alt, k) => alt.edges.flatMap(([from, to]) => {
    const a = numeric.get(from), b = numeric.get(to)
    return a === undefined || b === undefined ? [] : [[a, b, k + 1] as [number, number, number]]
  }))
  return {scene, ids}
}
