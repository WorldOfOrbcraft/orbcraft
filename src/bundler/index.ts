// A build plugin for Vite, Rollup and Rolldown that splits a module of many independent declarations into one module
// for each group of them. It runs at build time in Node; nothing here reaches a browser bundle.
//
// A bundler puts each module in one chunk, with every statement of it that any chunk uses. d3-geo and d3-array
// publish one file each (dist/*.mjs), so a d3 function used only by a chunk loaded on demand (the conic projections of
// /projections, the containment and area of /editor) is written into the chunk that every page loads, beside the d3
// the first screen uses. Split into a module per declaration, as the sources of d3 are, the bundler places each part
// where it is used: what both use stays in the first chunk, what only the lazy chunk uses goes with it.
//
// The split keeps the module's behaviour: each binding is declared once, in one part; a statement that assigns a
// top-level binding stays with the declaration of that binding, one that only sets properties of top-level bindings
// (`raw.invert = …`) with those, parts that read one another in a cycle are one part, any other statement that
// declares nothing stays with what it uses, and the module that the importers see re-exports every export by its
// name. A module that this cannot split exactly (default, star or re-exports, a bare import, import.meta, top-level
// await, eval, with, offsets that do not match the code) is left whole. The parts carry no source map.

/** The parts of an ESTree program this reads, as Rollup and Rolldown give it. */
interface Node {type: string; start: number; end: number; [key: string]: unknown}
/** The plugin context's parser: Rollup's acorn tree or Rolldown's oxc tree, both ESTree. */
interface Context {parse(code: string): unknown; getModuleInfo?(id: string): {moduleSideEffects?: unknown} | null}

export interface SplitModulesOptions {
  /**
   * The modules to split, by resolved id (an absolute path, `\` or `/`). The default is d3-geo's and d3-array's
   * published files, `node_modules/d3-geo/dist/d3-geo.mjs` and `node_modules/d3-array/dist/d3-array.mjs`.
   */
  include?: RegExp | ((id: string) => boolean)
}

/** A plugin object for Vite (`plugins`), Rollup or Rolldown (`plugins`); typed loosely so that any of them takes it. */
export interface SplitModulesPlugin {
  name: string
  enforce: 'pre'
  apply: 'build'
  resolveId(this: unknown, source: string): {id: string; moduleSideEffects?: boolean | 'no-treeshake'} | null
  load(this: unknown, id: string): string | null
  transform(this: Context, code: string, id: string): {code: string; map: null} | null
}

export const DEFAULT_SPLIT_MODULES = /[\\/]node_modules[\\/](?:d3-geo[\\/]dist[\\/]d3-geo|d3-array[\\/]dist[\\/]d3-array)\.mjs$/

const QUERY = '?orbcraft-split='

/**
 * Split single-file modules (by default d3-geo and d3-array) into a module for each group of declarations, so that a
 * chunk loaded on demand carries the parts of them only it uses. Builds only; the dev server is unchanged.
 *
 * ```ts
 * import {splitModules} from '@dajiaohuang/orbcraft/bundler'
 * export default defineConfig({plugins: [splitModules()]})
 * ```
 */
export function splitModules(options: SplitModulesOptions = {}): SplitModulesPlugin {
  const include = options.include ?? DEFAULT_SPLIT_MODULES
  const test = typeof include === 'function' ? include : (id: string) => include.test(id)
  // Each part, and whether its module has side effects (`sideEffects` of package.json): the bundler learns that of
  // the module it resolved, and the parts are resolved here.
  const parts = new Map<string, {code: string; moduleSideEffects?: boolean | 'no-treeshake'}>()
  return {
    name: 'orbcraft-split-modules',
    enforce: 'pre',
    apply: 'build',
    resolveId(source) {
      const part = parts.get(source)
      return part ? (part.moduleSideEffects === undefined ? {id: source} : {id: source, moduleSideEffects: part.moduleSideEffects}) : null
    },
    load(id) {
      return parts.get(id)?.code ?? null
    },
    transform(code, id) {
      if (id.includes('?') || id.startsWith('\0') || !test(id)) return null
      const split = splitModule(code, this.parse(code) as Node, index => id + QUERY + index)
      if (!split) return null
      const effects = this.getModuleInfo?.(id)?.moduleSideEffects
      const moduleSideEffects = typeof effects === 'boolean' || effects === 'no-treeshake' ? effects : undefined
      for (const [partId, partCode] of split.parts) parts.set(partId, {code: partCode, moduleSideEffects})
      return {code: split.facade, map: null}
    },
  }
}

interface Import {source: string; imported: string}
const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && typeof (value as Node).type === 'string'

/** The names a binding pattern declares. */
function patternNames(pattern: Node, names: string[] = []): string[] {
  switch (pattern.type) {
    case 'Identifier': names.push(pattern.name as string); break
    case 'ObjectPattern': for (const property of pattern.properties as Node[]) patternNames(property.type === 'RestElement' ? property.argument as Node : property.value as Node, names); break
    case 'ArrayPattern': for (const element of pattern.elements as (Node | null)[]) if (element) patternNames(element, names); break
    case 'RestElement': patternNames(pattern.argument as Node, names); break
    case 'AssignmentPattern': patternNames(pattern.left as Node, names); break
  }
  return names
}
function declaredNames(statement: Node): string[] {
  switch (statement.type) {
    case 'FunctionDeclaration': case 'ClassDeclaration': return [(statement.id as Node).name as string]
    case 'VariableDeclaration': return (statement.declarations as Node[]).flatMap(declarator => patternNames(declarator.id as Node))
    default: return []
  }
}

/** The top-level names whose properties a statement of the form `a.b = …, c.d = …` sets, or null for any other. */
function propertyTargets(statement: Node): string[] | null {
  if (statement.type !== 'ExpressionStatement') return null
  const expression = statement.expression as Node
  const assignments = expression.type === 'SequenceExpression' ? expression.expressions as Node[] : [expression]
  const targets: string[] = []
  for (const assignment of assignments) {
    if (assignment.type !== 'AssignmentExpression' || assignment.operator !== '=') return null
    let target = assignment.left as Node
    if (target.type !== 'MemberExpression') return null
    while (target.type === 'MemberExpression') target = target.object as Node
    if (target.type !== 'Identifier') return null
    targets.push(target.name as string)
  }
  return targets
}
const isFunction = (node: Node) => node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression'
const lexical = (node: Node) => (node.type === 'VariableDeclaration' && node.kind !== 'var') || node.type === 'ClassDeclaration' || node.type === 'FunctionDeclaration'

/** The `var` names a function body declares, through its blocks but not into nested functions. */
function hoisted(node: Node, names: Set<string>): Set<string> {
  if (node.type === 'VariableDeclaration' && node.kind === 'var') for (const declarator of node.declarations as Node[]) for (const name of patternNames(declarator.id as Node)) names.add(name)
  for (const [key, value] of Object.entries(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'range' || key === 'loc') continue
    for (const item of Array.isArray(value) ? value : [value]) if (isNode(item) && !isFunction(item) && item.type !== 'ClassExpression' && item.type !== 'ClassDeclaration') hoisted(item, names)
  }
  return names
}
const scopeOf = (patterns: Node[]) => new Set(patterns.flatMap(pattern => patternNames(pattern)))
/** The names a block (a function body, a block, a switch, the head of a `for`) declares lexically. */
function blockNames(statements: Node[]): Set<string> {
  const names = new Set<string>()
  for (const statement of statements) if (lexical(statement)) for (const name of declaredNames(statement)) names.add(name)
  return names
}

/**
 * Every identifier of a statement that names a top-level binding, and those of them it assigns. Scopes are resolved
 * (parameters, `var`, block declarations, `catch`, named function and class expressions), so a local of the same name
 * as a top-level binding is not one; `eval` and `with` are not met in the modules this splits (a module is strict).
 */
function references(statement: Node, names: ReadonlySet<string>): {reads: Set<string>; writes: Set<string>; unsafe: boolean} {
  const reads = new Set<string>(), writes = new Set<string>()
  const scopes: Set<string>[] = []
  let unsafe = false, depth = 0
  const topLevel = (name: string) => names.has(name) && !scopes.some(scope => scope.has(name))
  const written = (target: Node) => { for (const name of patternNames(target)) if (topLevel(name)) writes.add(name) }
  const visit = (node: Node, parent?: Node, key?: string) => {
    switch (node.type) {
      case 'Identifier':
        if (!topLevel(node.name as string)) return
        // Property names, labels and the like are not references.
        if (parent && !parent.computed && ((parent.type === 'MemberExpression' && key === 'property') || ((parent.type === 'Property' || parent.type === 'MethodDefinition' || parent.type === 'PropertyDefinition') && key === 'key'))) return
        if (parent && (parent.type === 'LabeledStatement' || parent.type === 'BreakStatement' || parent.type === 'ContinueStatement')) return
        if (parent && parent.type === 'ExportSpecifier') return
        reads.add(node.name as string)
        return
      case 'MetaProperty': unsafe = true; return
      case 'CallExpression': if ((node.callee as Node).type === 'Identifier' && (node.callee as Node).name === 'eval') unsafe = true; break
      case 'WithStatement': unsafe = true; break
      case 'AwaitExpression': if (!depth) unsafe = true; break
      case 'ForOfStatement': if (node.await && !depth) unsafe = true; if ((node.left as Node).type !== 'VariableDeclaration') written(node.left as Node); break
      case 'AssignmentExpression': written(node.left as Node); break
      case 'UpdateExpression': written(node.argument as Node); break
      case 'ForInStatement': if ((node.left as Node).type !== 'VariableDeclaration') written(node.left as Node); break
    }
    let pushed = 0
    const push = (scope: Set<string>) => { scopes.push(scope); pushed++ }
    if (isFunction(node)) {
      depth++
      // A top-level function's own name is the top-level binding; a function expression's name is its own.
      if (node.type === 'FunctionExpression' && node.id) push(new Set([(node.id as Node).name as string]))
      const scope = scopeOf(node.params as Node[])
      if (node.type !== 'ArrowFunctionExpression') scope.add('arguments')
      hoisted(node.body as Node, scope)
      push(scope)
    } else if (node.type === 'ClassExpression' && node.id) push(new Set([(node.id as Node).name as string]))
    else if (node.type === 'BlockStatement' || node.type === 'StaticBlock') push(blockNames(node.body as Node[]))
    else if (node.type === 'SwitchStatement') push(blockNames((node.cases as Node[]).flatMap(item => item.consequent as Node[])))
    else if ((node.type === 'ForStatement' && node.init && lexical(node.init as Node)) || ((node.type === 'ForInStatement' || node.type === 'ForOfStatement') && lexical(node.left as Node))) push(new Set(declaredNames((node.type === 'ForStatement' ? node.init : node.left) as Node)))
    else if (node.type === 'CatchClause' && node.param) push(scopeOf([node.param as Node]))
    for (const [childKey, value] of Object.entries(node)) {
      if (childKey === 'type' || childKey === 'start' || childKey === 'end' || childKey === 'range' || childKey === 'loc') continue
      if (Array.isArray(value)) { for (const item of value) if (isNode(item)) visit(item, node, childKey) }
      else if (isNode(value)) visit(value, node, childKey)
    }
    if (isFunction(node)) depth--
    scopes.length -= pushed
  }
  visit(statement)
  return {reads, writes, unsafe}
}

/**
 * The facade and parts of a module, or null when it is not split (one part, or a form this does not split exactly).
 * `partId` names part `index`; parts import one another and the module's own imports by those names.
 */
export function splitModule(code: string, program: Node, partId: (index: number) => string): {facade: string; parts: Map<string, string>} | null {
  const imports = new Map<string, Import>()
  const exports: [local: string, exported: string][] = []
  const statements: {node: Node; declares: string[]}[] = []
  for (const node of program.body as Node[]) {
    if (node.type === 'ImportDeclaration') {
      const source = (node.source as Node).value as string
      for (const specifier of node.specifiers as Node[]) {
        const local = (specifier.local as Node).name as string
        const imported = specifier.type === 'ImportDefaultSpecifier' ? 'default' : specifier.type === 'ImportNamespaceSpecifier' ? '*'
          : ((specifier.imported as Node).name ?? (specifier.imported as Node).value) as string
        imports.set(local, {source, imported})
      }
      // A bare `import 'x'` runs for its effects; keeping its order is not attempted.
      if (!(node.specifiers as Node[]).length) return null
    } else if (node.type === 'ExportNamedDeclaration') {
      if (node.source) return null
      if (node.declaration) {
        const declaration = node.declaration as Node
        const declares = declaredNames(declaration)
        statements.push({node: declaration, declares})
        for (const name of declares) exports.push([name, name])
      } else for (const specifier of node.specifiers as Node[]) {
        const local = specifier.local as Node, exported = specifier.exported as Node
        exports.push([(local.name ?? local.value) as string, (exported.name ?? exported.value) as string])
      }
    } else if (node.type === 'ExportDefaultDeclaration' || node.type === 'ExportAllDeclaration') return null
    else statements.push({node, declares: declaredNames(node)})
  }
  if (statements.length < 2) return null

  // The parser's offsets must be those of this string (a parser that counts bytes leaves the module whole).
  if (program.end > code.length || code.slice(program.end).trim()) return null
  for (const {node} of statements) {
    const text = code.slice(node.start, node.end)
    const head = node.type === 'FunctionDeclaration' ? /^(?:async\s+)?function\b/ : node.type === 'ClassDeclaration' ? /^class\b/ : node.type === 'VariableDeclaration' ? /^(?:var|let|const)\b/ : null
    if (head ? !head.test(text) : !text.length) return null
  }

  const declaredIn = new Map<string, number>()
  const names = new Set<string>(imports.keys())
  statements.forEach(({declares}, index) => { for (const name of declares) names.add(name) })
  // Union-find over statements.
  const parent = statements.map((_, index) => index)
  const find = (index: number): number => parent[index] === index ? index : (parent[index] = find(parent[index]))
  const union = (a: number, b: number) => { parent[find(a)] = find(b) }
  statements.forEach(({declares}, index) => {
    for (const name of declares) {
      const previous = declaredIn.get(name)
      if (previous !== undefined) union(previous, index)
      else declaredIn.set(name, index)
    }
  })
  const uses = statements.map(({node}) => references(node, names))
  if (uses.some(use => use.unsafe)) return null
  const loose: number[] = []
  uses.forEach(({reads, writes}, index) => {
    // An assignment to a top-level binding is only possible in the module that declares it.
    for (const name of writes) { const at = declaredIn.get(name); if (at !== undefined) union(index, at) }
    if (statements[index].declares.length) return
    // A statement that only sets properties of top-level bindings (`stereographicRaw.invert = …`) runs with them;
    // what it reads, it imports.
    const targets = propertyTargets(statements[index].node)
    if (targets?.every(name => declaredIn.has(name))) { for (const name of targets) union(index, declaredIn.get(name)!); return }
    // Any other statement that declares nothing runs with what it uses (or with the facade, if it uses nothing here).
    {
      let joined = false
      for (const name of reads) { const at = declaredIn.get(name); if (at !== undefined) { union(index, at); joined = true } }
      if (!joined) loose.push(index)
    }
  })
  for (let i = 1; i < loose.length; i++) union(loose[0], loose[i])

  // Groups, and the groups each reads; groups in a cycle become one part (Tarjan's strongly connected components).
  const groups = [...new Set(statements.map((_, index) => find(index)))]
  const groupIndex = new Map(groups.map((root, index) => [root, index]))
  const edges = groups.map(() => new Set<number>())
  uses.forEach(({reads}, index) => {
    const from = groupIndex.get(find(index))!
    for (const name of reads) {
      const at = declaredIn.get(name)
      if (at === undefined) continue
      const to = groupIndex.get(find(at))!
      if (to !== from) edges[from].add(to)
    }
  })
  const component = groups.map(() => -1), low = groups.map(() => 0), order = groups.map(() => -1), stack: number[] = [], onStack = groups.map(() => false)
  let counter = 0, components = 0
  for (let start = 0; start < groups.length; start++) {
    if (order[start] >= 0) continue
    // Iterative Tarjan: each frame is a group and the position in its edges.
    const frames: [number, number[]][] = [[start, [...edges[start]]]]
    order[start] = low[start] = counter++; stack.push(start); onStack[start] = true
    while (frames.length) {
      const frame = frames[frames.length - 1], [group, pending] = frame
      if (pending.length) {
        const next = pending.pop()!
        if (order[next] < 0) { order[next] = low[next] = counter++; stack.push(next); onStack[next] = true; frames.push([next, [...edges[next]]]) }
        else if (onStack[next]) low[group] = Math.min(low[group], order[next])
        continue
      }
      frames.pop()
      if (frames.length) { const up = frames[frames.length - 1][0]; low[up] = Math.min(low[up], low[group]) }
      if (low[group] === order[group]) {
        let member: number
        do { member = stack.pop()!; onStack[member] = false; component[member] = components } while (member !== group)
        components++
      }
    }
  }
  if (components < 2) return null

  const partOf = (statement: number) => component[groupIndex.get(find(statement))!]
  const members: number[][] = Array.from({length: components}, () => [])
  statements.forEach((_, index) => members[partOf(index)].push(index))
  const ids = members.map((_, index) => partId(index))
  const importLine = (local: string) => {
    const {source, imported} = imports.get(local)!
    const from = JSON.stringify(source)
    return imported === '*' ? `import * as ${local} from ${from};` : imported === 'default' ? `import ${local} from ${from};` : `import {${imported === local ? local : `${imported} as ${local}`}} from ${from};`
  }
  const parts = new Map<string, string>()
  members.forEach((indices, part) => {
    const external = new Set<string>(), internal = new Map<number, Set<string>>(), declared: string[] = []
    for (const index of indices) {
      declared.push(...statements[index].declares)
      for (const name of uses[index].reads) {
        if (imports.has(name) && !declaredIn.has(name)) external.add(name)
        const at = declaredIn.get(name)
        if (at === undefined) continue
        const other = partOf(at)
        if (other !== part) { if (!internal.has(other)) internal.set(other, new Set()); internal.get(other)!.add(name) }
      }
    }
    const lines = [...external].sort().map(importLine)
    for (const [other, used] of [...internal].sort((a, b) => a[0] - b[0])) lines.push(`import {${[...used].sort().join(', ')}} from ${JSON.stringify(ids[other])};`)
    for (const index of indices) lines.push(code.slice(statements[index].node.start, statements[index].node.end))
    const unique = [...new Set(declared)]
    if (unique.length) lines.push(`export {${unique.join(', ')}};`)
    parts.set(ids[part], lines.join('\n') + '\n')
  })

  const facade: string[] = []
  members.forEach((indices, part) => { if (indices.every(index => !statements[index].declares.length)) facade.push(`import ${JSON.stringify(ids[part])};`) })
  for (const [local, exported] of exports) {
    const at = declaredIn.get(local)
    if (at !== undefined) facade.push(`export {${local === exported ? local : `${local} as ${exported}`}} from ${JSON.stringify(ids[partOf(at)])};`)
    else if (imports.has(local)) {
      const {source, imported} = imports.get(local)!
      facade.push(imported === '*' ? `export * as ${exported} from ${JSON.stringify(source)};` : `export {${imported === exported ? imported : `${imported} as ${exported}`}} from ${JSON.stringify(source)};`)
    } else return null
  }
  return {facade: facade.join('\n') + '\n', parts}
}
