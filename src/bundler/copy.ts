// Copies a small chunk that only chunks loaded on demand import into each of them, so that loading one of them is one
// request instead of two. It runs at build time in Node, on the finished chunks (generateBundle); nothing here reaches
// a browser bundle.
//
// A bundler puts a module in one chunk. A module that two chunks loaded on demand both import, and the first screen
// does not, gets a chunk of its own: d3-geo-projection's math.js (constants and one-line helpers, 0.5 kB minified) is
// such a chunk beside /projections/mollweide and /projections/robinson, and choosing either map costs two requests.
// Neither Rollup nor Rolldown copies a module, and a plugin cannot copy one before the graph is complete, so this
// copies the chunk after it is rendered: its code goes into each importer, its bindings renamed apart, and the chunk
// is dropped when every importer has it.
//
// A copy is a second set of the chunk's bindings, which is sound only for code without state. What is copied:
// function declarations, and `const`/`let`/`var` bound to a value without state (a literal, an arithmetic of such,
// a function, `Math.x(…)` or a call of one of the chunk's functions that only computes: no nested function, `new`,
// object, array or RegExp literal, no property set, and calls only to Math and such functions), and statements that
// set properties of its functions (`raw.invert = …`). Nothing it declares may be assigned after its declaration, and
// no property of an object it holds or imports may be set, updated or deleted; no class, `new`, object, array or
// RegExp literal at the top level, no dynamic import, import.meta, bare import or re-export. What is not checked: that
// code elsewhere does not compare a function of the chunk by identity across chunks (each copy is a different
// function); for that reason copying is a plugin a site adds, not something splitModules() does.

import {declaredNames, propertyTargets, references, type Node} from './ast'

export interface CopyChunksOptions {
  /** The largest chunk copied, in characters of its rendered (minified, when the build minifies) code. */
  maxBytes?: number
  /** Which chunks may be copied, by the ids of the modules in them; the default takes every chunk that passes the checks. */
  include?: (moduleIds: readonly string[]) => boolean
}
/** The default `maxBytes`: d3-geo-projection's math.js is 488 characters minified, 838 unminified. */
export const DEFAULT_COPY_MAX_BYTES = 1024

/** The parts of an output chunk this reads and changes, as Rollup and Rolldown give them. */
export interface Chunk {
  type: 'chunk'
  fileName: string
  code: string
  map?: unknown
  isEntry: boolean
  isDynamicEntry: boolean
  imports: string[]
  dynamicImports: string[]
  modules: Record<string, unknown>
  moduleIds?: string[]
  viteMetadata?: {importedCss?: Set<string>; importedAssets?: Set<string>}
}
type Bundle = Record<string, Chunk | {type: 'asset'}>

const isChunk = (file: Bundle[string] | undefined): file is Chunk => file?.type === 'chunk'
const relative = (from: string, to: string) => {
  const a = from.split('/').slice(0, -1), b = to.split('/')
  let i = 0
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++
  const path = [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/')
  return path.startsWith('.') ? path : './' + path
}
const join = (from: string, specifier: string) => {
  const parts = from.split('/').slice(0, -1)
  for (const part of specifier.split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '.' && part !== '') parts.push(part)
  }
  return parts.join('/')
}
const isRelative = (specifier: string) => specifier.startsWith('./') || specifier.startsWith('../')
const occurs = (code: string, name: string) => new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(code)

interface Copyable {
  /** The chunk's imports: the file (resolved against the chunk, or a bare specifier) and the bindings, local to imported. */
  imports: {file: string; bare: boolean; specifiers: [local: string, imported: string][]}[]
  /** Exported name to local name. */
  exports: Map<string, string>
  /** The statements to copy, in order: what each declares, the functions whose properties it sets, what it reads. */
  statements: {node: Node; prefix: string; declares: string[]; targets: string[]; reads: Set<string>}[]
  /** Every identifier that names a top-level binding, with the binding and whether it is a shorthand property. */
  sites: {start: number; end: number; name: string; shorthand: boolean}[]
  names: Set<string>
}

/** The pieces of a chunk if it may be copied (see the head of this file), or null. */
export function copyable(chunk: Chunk, program: Node): Copyable | null {
  const code = chunk.code
  if (program.end > code.length || code.slice(program.end).trim()) return null
  const imports: Copyable['imports'] = [], exports = new Map<string, string>(), statements: Node[] = []
  const names = new Set<string>(), functions = new Map<string, Node>(), setters: Node[] = [], dead: Node[] = []
  for (const node of program.body as Node[]) {
    if (node.type === 'ImportDeclaration') {
      const specifiers = node.specifiers as Node[], source = (node.source as Node).value as string
      if (!specifiers.length) return null
      const list: [string, string][] = []
      for (const specifier of specifiers) {
        const local = (specifier.local as Node).name as string
        list.push([local, specifier.type === 'ImportDefaultSpecifier' ? 'default' : specifier.type === 'ImportNamespaceSpecifier' ? '*'
          : ((specifier.imported as Node).name ?? (specifier.imported as Node).value) as string])
        names.add(local)
      }
      imports.push({file: isRelative(source) ? join(chunk.fileName, source) : source, bare: !isRelative(source), specifiers: list})
      continue
    }
    let statement = node
    if (node.type === 'ExportNamedDeclaration') {
      if (node.source) return null
      if (!node.declaration) {
        for (const specifier of node.specifiers as Node[]) {
          const local = specifier.local as Node, exported = specifier.exported as Node
          exports.set((exported.name ?? exported.value) as string, (local.name ?? local.value) as string)
        }
        continue
      }
      statement = node.declaration as Node
      for (const name of declaredNames(statement)) exports.set(name, name)
    }
    if (statement.type === 'FunctionDeclaration') {
      if (statement.generator || statement.async) return null
      functions.set((statement.id as Node).name as string, statement)
    } else if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations as Node[]) if ((declarator.id as Node).type !== 'Identifier') return null
    } else if (statement.type === 'ExpressionStatement' && propertyTargets(statement)) setters.push(statement)
    else if (statement.type === 'ExpressionStatement') { dead.push(statement); continue }
    else if (statement.type === 'EmptyStatement') continue
    else return null
    for (const name of declaredNames(statement)) names.add(name)
    statements.push(statement)
  }
  // Every export is a binding of the chunk.
  for (const local of exports.values()) if (!names.has(local)) return null

  // The identifiers of a node that name a top-level binding (by offset), scopes resolved.
  const topLevelAt = (node: Node) => {
    const at = new Set<number>()
    references(node, names, identifier => { at.add(identifier.start) })
    return at
  }
  const isMath = (node: Node) => node.type === 'MemberExpression' && !node.computed && !node.optional &&
    (node.object as Node).type === 'Identifier' && (node.object as Node).name === 'Math' && (node.property as Node).type === 'Identifier'
  // `var abs = Math.abs`, `var sign = Math.sign || function(x) {…}`: a function of Math, or one that runs as callable.
  const mathAliases = new Set<string>()
  for (const statement of statements) if (statement.type === 'VariableDeclaration') for (const declarator of statement.declarations as Node[]) {
    const init = declarator.init as Node | null
    if (!init) continue
    if (isMath(init) || (init.type === 'LogicalExpression' && isMath(init.left as Node) && (init.right as Node).type === 'FunctionExpression' && effectFree(init.right as Node))) mathAliases.add((declarator.id as Node).name as string)
  }
  // A function the chunk may call as it runs: one that only computes a value. Its body (and its parameters' defaults)
  // has no nested function or class, no `new`, object, array or RegExp literal, sets no property, and calls only Math,
  // the aliases above and other such functions of the chunk.
  const callable = new Map<string, boolean>()
  function isCallable(name: string): boolean {
    if (mathAliases.has(name)) return true
    const declaration = functions.get(name)
    if (!declaration) return false
    if (!callable.has(name)) { callable.set(name, true); callable.set(name, effectFree(declaration)) }
    return callable.get(name)!
  }
  function effectFree(fn: Node): boolean {
    const top = topLevelAt(fn)
    let ok = true
    const visit = (node: Node, root: boolean) => {
      if (!ok) return
      switch (node.type) {
        case 'FunctionExpression': case 'ArrowFunctionExpression': case 'FunctionDeclaration': if (!root) { ok = false; return } break
        case 'ClassExpression': case 'ClassDeclaration': case 'NewExpression': case 'ObjectExpression': case 'ArrayExpression':
        case 'TaggedTemplateExpression': case 'ImportExpression': case 'YieldExpression': case 'AwaitExpression': case 'MetaProperty':
          ok = false; return
        case 'Literal': if (node.regex) ok = false; return
        case 'AssignmentExpression': if ((node.left as Node).type !== 'Identifier') ok = false; break
        case 'UpdateExpression': if ((node.argument as Node).type !== 'Identifier') ok = false; break
        case 'UnaryExpression': if (node.operator === 'delete') ok = false; break
        case 'CallExpression': {
          const callee = node.callee as Node
          if (node.optional || !(isMath(callee) || (callee.type === 'Identifier' && top.has(callee.start) && isCallable(callee.name as string)))) { ok = false; return }
        }
      }
      for (const key in node) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'range' || key === 'loc') continue
        const value = node[key]
        if (Array.isArray(value)) { for (const item of value) if (item && typeof item === 'object' && typeof item.type === 'string') visit(item, false) }
        else if (value && typeof value === 'object' && typeof (value as Node).type === 'string') visit(value as Node, false)
      }
    }
    visit(fn, true)
    return ok
  }
  // A value without state, as the head of this file has it.
  const pure = (node: Node | null | undefined): boolean => {
    if (!node) return true
    switch (node.type) {
      case 'Literal': return !node.regex
      case 'Identifier': case 'FunctionExpression': case 'ArrowFunctionExpression': return true
      case 'TemplateLiteral': return (node.expressions as Node[]).every(pure)
      case 'UnaryExpression': return node.operator !== 'delete' && pure(node.argument as Node)
      case 'BinaryExpression': case 'LogicalExpression': return pure(node.left as Node) && pure(node.right as Node)
      case 'ConditionalExpression': return pure(node.test as Node) && pure(node.consequent as Node) && pure(node.alternate as Node)
      case 'SequenceExpression': return (node.expressions as Node[]).every(pure)
      case 'ParenthesizedExpression': return pure(node.expression as Node)
      case 'MemberExpression': return !node.optional && pure(node.object as Node) && (!node.computed || pure(node.property as Node))
      case 'CallExpression': {
        if (node.optional || !(node.arguments as Node[]).every(argument => argument.type !== 'SpreadElement' && pure(argument))) return false
        const callee = node.callee as Node
        return isMath(callee) || (callee.type === 'Identifier' && names.has(callee.name as string) && isCallable(callee.name as string))
      }
      default: return false
    }
  }
  for (const statement of statements) {
    if (statement.type === 'VariableDeclaration' && !(statement.declarations as Node[]).every(declarator => pure(declarator.init as Node | null))) return null
    if (setters.includes(statement)) {
      const expression = statement.expression as Node
      const assignments = expression.type === 'SequenceExpression' ? expression.expressions as Node[] : [expression]
      if (!(propertyTargets(statement) ?? []).every(name => functions.has(name) || isFunctionValue(name))) return null
      if (!assignments.every(assignment => pure(assignment.right as Node))) return null
    }
  }
  // A statement that declares and sets nothing (`l/4;`, which a minifier leaves of an unused constant) is dropped if it
  // computes a value without effect.
  if (!dead.every(statement => pure(statement.expression as Node))) return null
  function isFunctionValue(name: string) {
    return statements.some(statement => statement.type === 'VariableDeclaration' && (statement.declarations as Node[]).some(declarator =>
      (declarator.id as Node).name === name && declarator.init && ['FunctionExpression', 'ArrowFunctionExpression'].includes((declarator.init as Node).type)))
  }

  // No binding assigned after its declaration, no object of the chunk changed but by its setters' own targets (the left
  // sides, which are walked apart from what they assign); the identifiers that name its bindings, and what each
  // statement reads, so that an importer is given only the statements it needs.
  const sites: Copyable['sites'] = []
  const pieces: Copyable['statements'] = []
  const site = (identifier: Node, parent?: Node, key?: string) => sites.push({start: identifier.start, end: identifier.end, name: identifier.name as string,
    shorthand: !!parent && parent.type === 'Property' && key === 'value' && !!parent.shorthand})
  for (const statement of statements) {
    // Each declarator of `var a = …, b = …` is a piece of its own, so that an importer takes only those it needs.
    const units: {node: Node; prefix: string; parts: Node[]; targets: string[]; id?: Node}[] = []
    if (statement.type === 'VariableDeclaration') for (const declarator of statement.declarations as Node[]) units.push({node: declarator, prefix: statement.kind + ' ', parts: [declarator], targets: [], id: declarator.id as Node})
    else if (setters.includes(statement)) {
      const expression = statement.expression as Node
      units.push({node: statement, prefix: '', targets: propertyTargets(statement)!,
        parts: (expression.type === 'SequenceExpression' ? expression.expressions as Node[] : [expression]).flatMap(assignment => [assignment.left as Node, assignment.right as Node])})
    } else units.push({node: statement, prefix: '', parts: [statement], targets: [], id: statement.id as Node})
    for (const unit of units) {
      const reads = new Set<string>()
      for (const part of unit.parts) {
        const at = sites.length
        const found = references(part, names, site)
        if (found.unsafe || found.writes.size || changes(part, new Set(sites.slice(at).map(found => found.start)))) return null
        for (const name of found.reads) reads.add(name)
      }
      // A top-level function's own name, which a parameter of the same name hides from the walk above.
      if (unit.id && !sites.some(at => at.start === unit.id!.start)) site(unit.id)
      const declares = unit.id ? [unit.id.name as string] : []
      reads.delete(declares[0])
      pieces.push({node: unit.node, prefix: unit.prefix, declares, targets: unit.targets, reads})
    }
  }
  // The parser's offsets must be those of this string.
  for (const site of sites) if (code.slice(site.start, site.end) !== site.name) return null
  return {imports, exports, statements: pieces, sites, names}
}

/**
 * Whether a node sets, updates or deletes a property of an object that a top-level binding holds (`f.cache = …`,
 * `f.n++`, `delete f.x`): the root of the member target is one of the identifiers, by offset, that name such a binding.
 */
function changes(node: Node, topLevel: ReadonlySet<number>): boolean {
  const changed = (target: Node) => {
    if (target.type !== 'MemberExpression') return false
    while (target.type === 'MemberExpression') target = target.object as Node
    return target.type === 'Identifier' && topLevel.has(target.start)
  }
  let found = false
  const visit = (value: unknown) => {
    if (found || !value || typeof value !== 'object') return
    if (Array.isArray(value)) { for (const item of value) visit(item); return }
    const current = value as Node
    if (typeof current.type !== 'string') return
    if ((current.type === 'AssignmentExpression' && changed(current.left as Node)) || (current.type === 'UpdateExpression' && changed(current.argument as Node)) ||
      (current.type === 'UnaryExpression' && current.operator === 'delete' && changed(current.argument as Node))) { found = true; return }
    for (const key in current) if (key !== 'type' && key !== 'start' && key !== 'end' && key !== 'loc' && key !== 'range') visit(current[key])
  }
  visit(node)
  return found
}

/** What copyChunks() did: each chunk copied, into which importers, and whether it was dropped. */
export interface CopiedChunk {fileName: string; into: string[]; dropped: boolean}

/**
 * Copies into its importers each chunk that only chunks loaded on demand import, is at most `maxBytes` long and passes
 * the checks of the head of this file, and drops it once every importer has it. The chunks the entries load
 * statically are not touched. Chunks with a source map are neither copied nor copied into.
 */
export function copyChunks(bundle: Bundle, parse: (code: string) => unknown, options: CopyChunksOptions = {}): CopiedChunk[] {
  const maxBytes = options.maxBytes ?? DEFAULT_COPY_MAX_BYTES
  const done: CopiedChunk[] = []
  let counter = 0
  for (let changed = true; changed;) {
    changed = false
    const chunks = Object.values(bundle).filter(isChunk).sort((a, b) => a.fileName < b.fileName ? -1 : 1)
    const byName = new Map(chunks.map(chunk => [chunk.fileName, chunk]))
    // What the entries load statically: never copied, never copied into.
    const first = new Set<string>()
    const stack = chunks.filter(chunk => chunk.isEntry).map(chunk => chunk.fileName)
    for (let name; (name = stack.pop()) !== undefined;) if (!first.has(name)) { first.add(name); stack.push(...byName.get(name)?.imports ?? []) }
    const reaches = (from: string, to: string) => {
      const seen = new Set<string>(), todo = [from]
      for (let name; (name = todo.pop()) !== undefined;) {
        if (name === to) return true
        if (!seen.has(name)) { seen.add(name); todo.push(...byName.get(name)?.imports ?? []) }
      }
      return false
    }
    for (const chunk of chunks) {
      if (chunk.isEntry || chunk.isDynamicEntry || first.has(chunk.fileName) || chunk.map || chunk.code.length > maxBytes) continue
      if (chunk.dynamicImports.length || chunk.viteMetadata?.importedCss?.size || chunk.viteMetadata?.importedAssets?.size) continue
      const importers = chunks.filter(other => other !== chunk && other.imports.includes(chunk.fileName))
      if (!importers.length || chunks.some(other => other.dynamicImports.includes(chunk.fileName))) continue
      const ids = chunk.moduleIds ?? Object.keys(chunk.modules)
      if (options.include && !options.include(ids)) continue
      let program: Node
      try { program = parse(chunk.code) as Node } catch { continue }
      const pieces = copyable(chunk, program)
      if (!pieces) continue
      const into: string[] = []
      for (const importer of importers) {
        // An importer that its own imports reach again through this chunk would run the copy too late.
        if (importer.map || pieces.imports.some(({file, bare}) => !bare && (file === importer.fileName || reaches(file, importer.fileName)))) continue
        const copy = copyInto(importer, chunk, pieces, parse, () => counter++)
        if (copy === null) continue
        importer.code = copy.code
        importer.imports = [...new Set([...importer.imports.filter(name => name !== chunk.fileName), ...copy.imports])]
        importer.modules = {...importer.modules, ...chunk.modules}
        if (importer.moduleIds) importer.moduleIds = [...importer.moduleIds, ...ids]
        into.push(importer.fileName)
      }
      if (!into.length) continue
      const dropped = importers.every(importer => into.includes(importer.fileName))
      if (dropped) delete bundle[chunk.fileName]
      done.push({fileName: chunk.fileName, into, dropped})
      changed = true
      break
    }
  }
  return done
}

/** The importer's code with the chunk copied in, or null when its import of the chunk is not one this rewrites. */
function copyInto(importer: Chunk, chunk: Chunk, pieces: Copyable, parse: (code: string) => unknown, next: () => number): {code: string; imports: string[]} | null {
  const code = importer.code
  let program: Node
  try { program = parse(code) as Node } catch { return null }
  if (program.end > code.length || code.slice(program.end).trim()) return null
  const body = program.body as Node[]
  const ofChunk: Node[] = []
  let lastImport = -1
  for (const node of body) {
    if (node.type === 'ImportDeclaration') {
      lastImport = node.end
      const source = (node.source as Node).value as string
      if (isRelative(source) && join(importer.fileName, source) === chunk.fileName) ofChunk.push(node)
    } else if ((node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && node.source) {
      const source = (node.source as Node).value as string
      if (isRelative(source) && join(importer.fileName, source) === chunk.fileName) return null
    }
  }
  if (!ofChunk.length) return null
  // What the importer calls the chunk's bindings.
  const wanted: [local: string, binding: string][] = []
  for (const node of ofChunk) for (const specifier of node.specifiers as Node[]) {
    if (specifier.type !== 'ImportSpecifier') return null
    const imported = ((specifier.imported as Node).name ?? (specifier.imported as Node).value) as string
    const binding = pieces.exports.get(imported)
    if (binding === undefined) return null
    wanted.push([(specifier.local as Node).name as string, binding])
  }
  // A name for each binding of the chunk: the importer's own name for it where the chunk's code has no such word, so
  // that no scope of the chunk hides it, otherwise a fresh one that neither code has.
  const rename = new Map<string, string>(), aliases: [string, string][] = []
  const fresh = () => { let name; do name = `$oc${next().toString(36)}`; while (occurs(code, name) || occurs(chunk.code, name)); return name }
  for (const [local, binding] of wanted) {
    if (!rename.has(binding) && !occurs(chunk.code, local)) rename.set(binding, local)
    else aliases.push([local, binding])
  }
  // The statements the importer needs: those that declare what it imports and what they read, and the setters of them.
  const needed = new Set<string>(wanted.map(([, binding]) => binding)), taken = new Set<number>()
  for (let grew = true; grew;) {
    grew = false
    pieces.statements.forEach((statement, index) => {
      if (taken.has(index) || !(statement.declares.some(name => needed.has(name)) || statement.targets.some(name => needed.has(name)))) return
      taken.add(index); grew = true
      for (const name of [...statement.reads, ...statement.declares]) needed.add(name)
    })
  }
  for (const name of pieces.names) if (!rename.has(name) && needed.has(name)) rename.set(name, fresh())
  // The chunk's statements, renamed.
  const text = (node: Node) => {
    const sites = pieces.sites.filter(site => site.start >= node.start && site.end <= node.end).sort((a, b) => a.start - b.start)
    let out = '', at = node.start
    for (const site of sites) {
      if (site.start < at) continue
      out += chunk.code.slice(at, site.start) + (site.shorthand ? `${site.name}:${rename.get(site.name)}` : rename.get(site.name))
      at = site.end
    }
    return out + chunk.code.slice(at, node.end)
  }
  const name = (imported: string) => /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(imported) ? imported : JSON.stringify(imported)
  const files: string[] = []
  const imports = pieces.imports.map(({file, bare, specifiers}) => {
    const used = specifiers.filter(([local]) => needed.has(local))
    if (!used.length) return ''
    files.push(file)
    const from = JSON.stringify(bare ? file : relative(importer.fileName, file))
    const named = used.filter(([, imported]) => imported !== '*'), star = used.filter(([, imported]) => imported === '*')
    return (named.length ? `import{${named.map(([local, imported]) => `${name(imported)} as ${rename.get(local)}`).join(',')}}from${from};` : '') +
      star.map(([local]) => `import*as ${rename.get(local)} from${from};`).join('')
  }).join('')
  const copied = ';' + pieces.statements.filter((_, index) => taken.has(index)).map(statement => statement.prefix + text(statement.node)).join(';') + ';' +
    (aliases.length ? `const ${aliases.map(([local, binding]) => `${local}=${rename.get(binding)}`).join(',')};` : '')
  // The imports of the chunk where the importer imported it, its code after the importer's last import.
  const edits = ofChunk.map((node, index) => ({start: node.start, end: node.end, text: index ? '' : imports}))
  edits.push({start: lastImport, end: lastImport, text: copied})
  edits.sort((a, b) => b.start - a.start || b.end - a.end)
  let out = code
  for (const edit of edits) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end)
  return {code: out, imports: files}
}

export interface CopySharedChunksOptions extends CopyChunksOptions {
  /** Told what was copied, for each output. */
  onCopy?: (copied: CopiedChunk[]) => void
}
/** A plugin object for Vite (`plugins`, and `worker.plugins` for a worker's chunks), Rollup or Rolldown (`plugins`). */
export interface CopySharedChunksPlugin {
  name: string
  enforce: 'pre'
  apply: 'build'
  generateBundle: {order: 'pre'; handler: (this: {parse(code: string): unknown}, options: unknown, bundle: Record<string, {type: string}>) => void}
}

/**
 * Copy each small chunk that only chunks loaded on demand import into each of them, so that loading one of them is one
 * request (`docs/bundling.md`, "One request for a map chosen later"). Builds only. It runs before Vite writes the
 * lists of what each import() preloads, which then no longer name the copied chunk; the chunks the entries load
 * statically are not changed otherwise.
 *
 * ```ts
 * import {copySharedChunks, splitModules} from '@dajiaohuang/orbcraft/bundler'
 * export default defineConfig({plugins: [splitModules(), copySharedChunks()]})
 * ```
 */
export function copySharedChunks(options: CopySharedChunksOptions = {}): CopySharedChunksPlugin {
  return {
    name: 'orbcraft-copy-shared-chunks',
    enforce: 'pre',
    apply: 'build',
    generateBundle: {order: 'pre', handler(_, bundle) {
      const copied = copyChunks(bundle as Bundle, code => this.parse(code), options)
      options.onCopy?.(copied)
    }},
  }
}
