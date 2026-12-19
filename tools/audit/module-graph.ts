#!/usr/bin/env bun
// The module graph of src/: which top-level areas import which, the cycles between areas, and what every public
// subpath reaches through its imports (0.35.0, the modularity round).
//
//   bun tools/audit/module-graph.ts [--json] [--areas] [--cycles] [--entries] [--entry=./view] [--why=./view:src/gpu]
//
// The graph is read from the sources (static `import`/`export … from`, type-only imports left out because they vanish
// at build), not from a bundle, so it is what an application's bundler walks before it shakes anything. The byte sizes
// after shaking are tools/perf/entry-sizes.ts and tools/perf/chunk-modules.ts; this tool says why a light entry reaches
// heavy code and which import brings it. `import()` is a split point and is counted apart (`lazy`).
//
// Extension point: AREA_RULES below, a list of [area, forbidden areas] that `--check` turns into a failure. A line that
// splits an area adds its rule there, the check runs in tests/unit/module-graph-0350.spec.ts.
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs'
import {dirname, join, relative, resolve, sep} from 'node:path'

export const root = resolve(import.meta.dir, '../..')
const src = join(root, 'src')

export interface ModuleNode {
  /** Repository path with `/`. */
  path: string
  area: string
  /** Static runtime imports (resolved files in src). */
  imports: string[]
  /** `import()` targets. */
  lazy: string[]
  bytes: number
}

const toRepo = (file: string) => relative(root, file).split(sep).join('/')
export const areaOf = (path: string) => {
  const rest = path.replace(/^src\//, '')
  return rest.includes('/') ? rest.split('/')[0] : rest.replace(/\.tsx?$/, '')
}

function resolveImport(from: string, spec: string): string | undefined {
  if (!spec.startsWith('.')) return undefined
  const base = resolve(dirname(from), spec.replace(/\.js$/, ''))
  for (const candidate of [base + '.ts', base + '.tsx', join(base, 'index.ts'), join(base, 'index.tsx'), base]) {
    if (existsSync(candidate) && statSync(candidate).isFile() && /\.tsx?$/.test(candidate)) return candidate
  }
  return undefined
}

// `import type …`, `export type …` and `import {type A, type B}` are erased; anything else stays.
const STATIC = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]/g
const BARE = /(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g
const DYNAMIC = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g

function typeOnly(kind: string, typeWord: string | undefined, clause: string) {
  if (typeWord) return true
  const inner = clause.match(/^\{([\s\S]*)\}$/)?.[1]
  if (!inner || kind === 'export' && clause === '*') return false
  const names = inner.split(',').map(part => part.trim()).filter(Boolean)
  return names.length > 0 && names.every(name => name.startsWith('type '))
}

export function readGraph(): Map<string, ModuleNode> {
  const graph = new Map<string, ModuleNode>()
  const files = readdirSync(src, {recursive: true, encoding: 'utf8'}).filter(name => /\.tsx?$/.test(name) && !name.endsWith('.d.ts'))
  for (const name of files) {
    const file = join(src, name), text = readFileSync(file, 'utf8')
    const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1')
    const imports = new Set<string>(), lazy = new Set<string>()
    for (const [, kind, typeWord, clause, spec] of code.matchAll(STATIC)) {
      if (typeOnly(kind!, typeWord, clause!.trim())) continue
      const target = resolveImport(file, spec!)
      if (target) imports.add(toRepo(target))
    }
    for (const [, spec] of code.matchAll(BARE)) {
      const target = resolveImport(file, spec!)
      if (target) imports.add(toRepo(target))
    }
    for (const [, spec] of code.matchAll(DYNAMIC)) {
      const target = resolveImport(file, spec!)
      if (target) lazy.add(toRepo(target))
    }
    const path = toRepo(file)
    graph.set(path, {path, area: areaOf(path), imports: [...imports], lazy: [...lazy], bytes: Buffer.byteLength(text)})
  }
  return graph
}

/** Every module an entry file reaches through static imports. */
export function reach(graph: Map<string, ModuleNode>, start: string) {
  const seen = new Set<string>(), parent = new Map<string, string>(), stack = [start]
  while (stack.length) {
    const path = stack.pop()!
    if (seen.has(path)) continue
    seen.add(path)
    for (const next of graph.get(path)?.imports ?? []) if (!seen.has(next)) {
      if (!parent.has(next)) parent.set(next, path)
      stack.push(next)
    }
  }
  return {seen, parent}
}

/** Area → areas it imports statically. */
export function areaEdges(graph: Map<string, ModuleNode>) {
  const edges = new Map<string, Map<string, string[]>>()
  for (const node of graph.values()) for (const target of node.imports) {
    const to = areaOf(target)
    if (to === node.area) continue
    const from = edges.get(node.area) ?? new Map<string, string[]>()
    edges.set(node.area, from)
    from.set(to, [...(from.get(to) ?? []), `${node.path} → ${target}`])
  }
  return edges
}

/** Strongly connected components of the area graph with more than one area (Tarjan). */
export function areaCycles(edges: Map<string, Map<string, string[]>>) {
  let index = 0
  const indices = new Map<string, number>(), low = new Map<string, number>(), onStack = new Set<string>(), stack: string[] = []
  const components: string[][] = []
  const nodes = new Set<string>([...edges.keys(), ...[...edges.values()].flatMap(map => [...map.keys()])])
  const visit = (node: string) => {
    indices.set(node, index); low.set(node, index); index++
    stack.push(node); onStack.add(node)
    for (const next of edges.get(node)?.keys() ?? []) {
      if (!indices.has(next)) {visit(next); low.set(node, Math.min(low.get(node)!, low.get(next)!))}
      else if (onStack.has(next)) low.set(node, Math.min(low.get(node)!, indices.get(next)!))
    }
    if (low.get(node) === indices.get(node)) {
      const component: string[] = []
      let top: string
      do {top = stack.pop()!; onStack.delete(top); component.push(top)} while (top !== node)
      if (component.length > 1) components.push(component.sort())
    }
  }
  for (const node of [...nodes].sort()) if (!indices.has(node)) visit(node)
  return components
}

/** The areas a mutual pair (a imports b and b imports a) are made of, with the imports on each side. */
export function mutualPairs(edges: Map<string, Map<string, string[]>>) {
  const pairs: {a: string; b: string; ab: string[]; ba: string[]}[] = []
  for (const [a, targets] of edges) for (const [b, ab] of targets) {
    if (a < b && edges.get(b)?.has(a)) pairs.push({a, b, ab, ba: edges.get(b)!.get(a)!})
  }
  return pairs
}

/** The public subpaths whose source lives in src (from the package's exports and vite's lib entries). */
export function publicEntries(): Map<string, string> {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {exports: Record<string, string | {types: string}>}
  const entries = new Map<string, string>()
  for (const [subpath, target] of Object.entries(pkg.exports)) {
    if (typeof target === 'string') continue
    const types = target.types.replace(/^\.\/dist\/types\//, 'src/').replace(/\.d\.ts$/, '')
    for (const candidate of [types + '.ts', types + '.tsx']) if (existsSync(join(root, candidate))) {entries.set(subpath, candidate); break}
  }
  return entries
}

/** [area, areas it must not reach statically]; checked by `--check` and the unit test. */
export const AREA_RULES: readonly [string, readonly string[]][] = [
  ['core', ['react', 'three', 'gpu', 'view', 'overlays', 'labels', 'physics', 'simulation', 'production', 'site', 'server', 'editor']],
  ['geodesy', ['react', 'three', 'gpu', 'view', 'overlays', 'labels', 'physics', 'simulation', 'production', 'site', 'server', 'editor']],
  ['geometry', ['react', 'three', 'gpu', 'view', 'overlays', 'labels', 'physics', 'simulation', 'production', 'site', 'server', 'editor']],
  ['projections', ['react', 'three', 'gpu', 'view', 'overlays', 'labels', 'physics', 'simulation', 'production', 'site', 'server', 'editor']],
  ['physics', ['react', 'three', 'view', 'overlays', 'labels', 'production', 'site', 'server', 'editor']],
  ['terrain', ['react', 'three', 'view', 'overlays', 'labels', 'production', 'site', 'server', 'editor']],
  ['gpu', ['react', 'three', 'view', 'overlays', 'labels', 'production', 'site', 'server', 'editor']],
]

export function ruleViolations(graph: Map<string, ModuleNode>) {
  const violations: string[] = []
  for (const [area, forbidden] of AREA_RULES) {
    const starts = [...graph.values()].filter(node => node.area === area)
    for (const startNode of starts) {
      const {seen, parent} = reach(graph, startNode.path)
      for (const path of seen) {
        const to = areaOf(path)
        if (!forbidden.includes(to)) continue
        const chain = [path]
        while (parent.has(chain[0]!) && chain[0] !== startNode.path) chain.unshift(parent.get(chain[0]!)!)
        violations.push(`${area} reaches ${to}: ${chain.join(' → ')}`)
        break
      }
    }
  }
  return [...new Set(violations)]
}

if (import.meta.main) {
  const args = process.argv.slice(2), json = args.includes('--json')
  const graph = readGraph(), edges = areaEdges(graph)
  const want = (flag: string) => args.includes(flag) || !args.some(arg => ['--areas', '--cycles', '--entries', '--check'].includes(arg) || arg.startsWith('--entry=') || arg.startsWith('--why='))
  const out: Record<string, unknown> = {}
  if (want('--cycles')) {
    out.cycles = areaCycles(edges)
    out.mutual = mutualPairs(edges).map(({a, b, ab, ba}) => ({a, b, [`${a}→${b}`]: ab.length, [`${b}→${a}`]: ba.length, sample: [ab[0], ba[0]]}))
  }
  if (want('--areas')) out.areas = Object.fromEntries([...edges].sort().map(([from, targets]) => [from, [...targets.keys()].sort()]))
  if (want('--entries')) {
    out.entries = [...publicEntries()].map(([subpath, file]) => {
      const {seen} = reach(graph, file)
      const areas = [...new Set([...seen].map(areaOf))].sort()
      return {subpath, modules: seen.size, sourceKB: Math.round([...seen].reduce((sum, path) => sum + (graph.get(path)?.bytes ?? 0), 0) / 102.4) / 10, areas}
    }).sort((a, b) => a.subpath.localeCompare(b.subpath))
  }
  for (const arg of args.filter(arg => arg.startsWith('--entry='))) {
    const subpath = arg.slice(8), file = publicEntries().get(subpath) ?? subpath
    const {seen} = reach(graph, file)
    const byArea = new Map<string, number>()
    for (const path of seen) byArea.set(areaOf(path), (byArea.get(areaOf(path)) ?? 0) + (graph.get(path)?.bytes ?? 0))
    out[subpath] = {modules: seen.size, areas: Object.fromEntries([...byArea].sort((a, b) => b[1] - a[1]).map(([area, bytes]) => [area, Math.round(bytes / 102.4) / 10 + ' kB']))}
  }
  for (const arg of args.filter(arg => arg.startsWith('--why='))) {
    const [subpath, target] = arg.slice(6).split(':') as [string, string]
    const file = publicEntries().get(subpath) ?? subpath
    const {seen, parent} = reach(graph, file)
    const hit = [...seen].find(path => path.startsWith(target))
    if (!hit) {out[arg] = 'not reached'; continue}
    const chain = [hit]
    while (parent.has(chain[0]!) && chain[0] !== file) chain.unshift(parent.get(chain[0]!)!)
    out[arg] = chain
  }
  if (args.includes('--check')) {
    const violations = ruleViolations(graph)
    out.violations = violations
    if (violations.length) process.exitCode = 1
  }
  if (json) console.log(JSON.stringify(out, null, 2))
  else for (const [key, value] of Object.entries(out)) {
    console.log(`## ${key}`)
    if (Array.isArray(value)) for (const row of value) console.log(typeof row === 'string' ? row : JSON.stringify(row))
    else console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 1))
  }
}
