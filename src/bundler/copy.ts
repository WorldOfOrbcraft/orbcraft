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
//
// A value with state of its own is moved, not copied (0.15.9, #53, #58): `const cache = new Map()`, an object or array
// literal, or what a call of one of the chunk's functions that only makes things returns (d3-geo-projection's
// `mollweideRaw = mollweideBromleyRaw(…)`, a closure with an `invert`; a conic frame with its cache). Such a function, as
// it runs, calls only Math, a few pure globals (`Number.isFinite`…), the chunk's functions that compute or make, and
// its parameters bound to those; it constructs only built-in collections and typed arrays, and sets properties only of
// the functions and literals it makes. The value goes to the one importer that needs it: a chunk with such a value is
// copied only if no two importers need the same one and every importer takes its copy, so that the chunk is dropped and
// each value exists once, as before. It is made when that importer runs instead of when the chunk did, which nothing
// can tell apart, since making it reads nothing that changes.

import {declaredNames, patternNames, propertyTargets, references, type Node} from './ast'
import {renameChanged, type RenamedFile, type RenameOptions} from './rename'

export type {RenamedFile} from './rename'

export interface CopyChunksOptions {
  /**
   * The largest chunk copied, in characters of its rendered (minified, when the build minifies) code: one number for
   * every chunk, or a function that gives each chunk its own (#70), from its name, the ids of its modules and its
   * length, for instance a larger one for a chunk of d3 modules only:
   * `maxBytes: ({moduleIds}) => moduleIds.every(id => /[\\/]node_modules[\\/]d3-/.test(id)) ? 2048 : DEFAULT_COPY_MAX_BYTES`.
   * The default (`defaultCopyMaxBytes`, since 0.15.9) is `DEFAULT_LIBRARY_COPY_MAX_BYTES` for a chunk made only of d3's
   * modules and this package's, `DEFAULT_COPY_MAX_BYTES` for any other.
   */
  maxBytes?: number | ((chunk: CopyCandidate) => number)
  /** Which chunks may be copied, by the ids of the modules in them; the default takes every chunk that passes the checks. */
  include?: (moduleIds: readonly string[]) => boolean
  /**
   * The names given to the copied chunk's bindings: `'short'`, the shortest names that neither the importer nor the
   * chunk has, as a minifier would; `'readable'`, `$oc0`, `$oc1`…; `'auto'` (the default) short when the chunk's code
   * is on one line (the build minified it), readable otherwise.
   */
  names?: 'auto' | 'short' | 'readable'
  /** `output.hashCharacters`, for the new hash of a changed chunk (see `renameChanged`). */
  hashCharacters?: RenameOptions['hashCharacters']
  /** Told of each chunk renamed because its code changed, or named one that was (see `renameChanged`). */
  onRename?: (renamed: RenamedFile[]) => void
}
/** What a `maxBytes` function is told of a chunk that could be copied. */
export interface CopyCandidate {
  fileName: string
  moduleIds: readonly string[]
  /** The length of its rendered code, in characters: what is compared with the limit. */
  bytes: number
}
/** The `maxBytes` of a chunk with a module of the site's or of another package: d3-geo-projection's math.js is 488 characters minified, 838 unminified. */
export const DEFAULT_COPY_MAX_BYTES = 1024
/**
 * The `maxBytes` of a chunk made only of d3's modules and this package's (0.15.9): the code the maps of `/projections/<id>`
 * share, which is what a site copies to load each in one request. The largest such chunk of the catalogue is the conic
 * maps' (d3-geo's `conicProjection` and their frames, 2,758 characters minified, 3,9xx unminified); d3-geo-projection's
 * wagner.js is 1,208 minified.
 */
export const DEFAULT_LIBRARY_COPY_MAX_BYTES = 4096
const D3 = /[\\/]node_modules[\\/]d3-[^\\/]+[\\/]/
const PACKAGE = /[\\/]node_modules[\\/]@dajiaohuang[\\/]orbcraft[\\/]dist[\\/]/
// The directory of this package's built files, from this module's own URL (dist/bundler/copy.js), for a build that
// resolves the package elsewhere than under node_modules (a workspace, a link, this repository's tests).
// (Not `new URL('../', import.meta.url)`, which Vite's library build takes for an asset and inlines.)
const OWN = (() => {
  try {
    const here = import.meta.url, url = new URL(here.slice(0, here.lastIndexOf('/', here.lastIndexOf('/') - 1) + 1))
    if (url.protocol !== 'file:') return null
    const path = decodeURIComponent(url.pathname).replace(/^\/([A-Za-z]:)/, '$1')
    return /[\\/]dist[\\/]$/.test(path) ? path.replace(/\\/g, '/').toLowerCase() : null
  } catch { return null }
})()
/** Whether a module id is one of d3's (a part that splitModules() made of one included) or of this package's built files. */
export function isLibraryModule(id: string): boolean {
  const at = id.indexOf('?'), path = at < 0 ? id : id.slice(0, at)
  return D3.test(path) || PACKAGE.test(path) || (!!OWN && path.replace(/\\/g, '/').toLowerCase().startsWith(OWN))
}
/** The default `maxBytes` (0.15.9): `DEFAULT_LIBRARY_COPY_MAX_BYTES` for a chunk made only of library modules (`isLibraryModule`), else `DEFAULT_COPY_MAX_BYTES`. */
export function defaultCopyMaxBytes({moduleIds}: CopyCandidate): number {
  return moduleIds.length > 0 && moduleIds.every(isLibraryModule) ? DEFAULT_LIBRARY_COPY_MAX_BYTES : DEFAULT_COPY_MAX_BYTES
}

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
  preliminaryFileName?: string
  sourcemapFileName?: string | null
  viteMetadata?: {importedCss?: Set<string>; importedAssets?: Set<string>}
}
type Bundle = Record<string, Chunk | {type: 'asset'; fileName: string; source: string | Uint8Array}>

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
  /**
   * The statements to copy, in order: what each declares, the functions whose properties it sets, what it reads, and
   * whether the value it declares has state of its own (moved to one importer, never copied to two).
   */
  statements: {node: Node; prefix: string; declares: string[]; targets: string[]; reads: Set<string>; stateful: boolean}[]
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
  // `var d = e => …`: a function bound to a name, which no statement assigns again (checked below).
  const functionValues = new Map<string, Node>()
  for (const statement of statements) if (statement.type === 'VariableDeclaration') for (const declarator of statement.declarations as Node[]) {
    const init = declarator.init as Node | null
    if (init && (init.type === 'FunctionExpression' || init.type === 'ArrowFunctionExpression')) functionValues.set((declarator.id as Node).name as string, init)
  }
  const functionNamed = (name: string) => functions.get(name) ?? functionValues.get(name)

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
    const declaration = functionNamed(name)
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
        // `function f() {…}` of the chunk is one of the forms above at the root; nothing else is.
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
  // A function that, called as the chunk runs with these of its parameters bound to functions of the chunk, only makes
  // things (the head of this file): what it does before it returns, nested functions not entered.
  const making = new Map<string, boolean>()
  function makes(name: string, bound: ReadonlyMap<string, string>): boolean {
    const fn = functionNamed(name)
    if (!fn || fn.async || fn.generator) return false
    const key = name + '(' + [...bound].map(([parameter, value]) => parameter + '=' + value).join(',') + ')'
    if (!making.has(key)) { making.set(key, false); making.set(key, runsMaking(fn, bound)) }
    return making.get(key)!
  }
  function runsMaking(fn: Node, bound: ReadonlyMap<string, string>): boolean {
    // Every name the function declares, at any depth, and those of them that hold what it made: its nested function
    // declarations and the locals bound to a function, a literal or a built-in it constructs and never assigned again.
    const own = new Set<string>(), made = new Set<string>(), assigned = new Set<string>()
    const collect = (node: Node) => {
      if (isFunctionNode(node)) { for (const parameter of node.params as Node[]) for (const name of patternNames(parameter)) own.add(name); if (node.id) own.add((node.id as Node).name as string) }
      if (node.type === 'VariableDeclarator') for (const name of patternNames(node.id as Node)) own.add(name)
      if (node.type === 'CatchClause' && node.param) for (const name of patternNames(node.param as Node)) own.add(name)
      for (const key in node) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'range' || key === 'loc') continue
        const value = node[key]
        if (Array.isArray(value)) { for (const item of value) if (item && typeof item === 'object' && typeof item.type === 'string') collect(item) }
        else if (value && typeof value === 'object' && typeof (value as Node).type === 'string') collect(value as Node)
      }
    }
    collect(fn)
    const parameters = new Set((fn.params as Node[]).flatMap(parameter => patternNames(parameter)))
    const fresh = (node: Node | null | undefined): boolean => !!node && (isFunctionNode(node) || node.type === 'ObjectExpression' || node.type === 'ArrayExpression' ||
      (node.type === 'NewExpression' && (node.callee as Node).type === 'Identifier' && BUILT_INS.has((node.callee as Node).name as string)))
    // The bindings the function makes, as it runs: nested declarations and fresh locals (not parameters), none of them
    // assigned as it runs (what a nested function assigns later is its own affair: the binding already held what was made).
    const body = fn.body as Node
    const madeIn = (node: Node) => {
      if (node.type === 'FunctionDeclaration' && node !== fn) { made.add((node.id as Node).name as string); return }
      if (isFunctionNode(node) && node !== fn) return
      if (node.type === 'AssignmentExpression' && (node.left as Node).type === 'Identifier') assigned.add((node.left as Node).name as string)
      if (node.type === 'UpdateExpression' && (node.argument as Node).type === 'Identifier') assigned.add((node.argument as Node).name as string)
      if (node.type === 'VariableDeclarator' && (node.id as Node).type === 'Identifier' && fresh(node.init as Node | null)) made.add((node.id as Node).name as string)
      for (const key in node) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'range' || key === 'loc') continue
        const value = node[key]
        if (Array.isArray(value)) { for (const item of value) if (item && typeof item === 'object' && typeof item.type === 'string') madeIn(item) }
        else if (value && typeof value === 'object' && typeof (value as Node).type === 'string') madeIn(value as Node)
      }
    }
    madeIn(body)
    for (const name of assigned) made.delete(name)
    for (const name of parameters) made.delete(name)
    // A name of the chunk, read where no local hides it (a minifier reuses `e` and `t` inside functions).
    const chunkName = (name: string) => names.has(name) && !own.has(name)
    const global = (name: string) => !names.has(name) && !own.has(name)
    const rootOf = (target: Node) => { while (target.type === 'MemberExpression') target = target.object as Node; return target }
    let ok = true
    const visit = (node: Node) => {
      if (!ok) return
      // A nested function is made, not run: its body is not what runs now.
      if (node !== fn && isFunctionNode(node)) return
      switch (node.type) {
        case 'ClassExpression': case 'ClassDeclaration': case 'TaggedTemplateExpression': case 'ImportExpression': case 'YieldExpression':
        case 'AwaitExpression': case 'MetaProperty': case 'SpreadElement': case 'ForOfStatement': case 'ForInStatement': case 'WithStatement':
          ok = false; return
        case 'NewExpression': {
          const callee = node.callee as Node
          if (!(callee.type === 'Identifier' && BUILT_INS.has(callee.name as string) && global(callee.name as string))) { ok = false; return }
          break
        }
        case 'CallExpression': {
          const callee = node.callee as Node
          if (node.optional) { ok = false; return }
          if (isMath(callee)) break
          if (callee.type === 'MemberExpression' && !callee.computed && (callee.object as Node).type === 'Identifier' && global((callee.object as Node).name as string) &&
            PURE_GLOBALS.has(`${(callee.object as Node).name}.${(callee.property as Node).name}`)) break
          if (callee.type !== 'Identifier') { ok = false; return }
          const name = callee.name as string
          const target = parameters.has(name) ? bound.get(name) : chunkName(name) ? name : global(name) && PURE_GLOBALS.has(name) ? '' : undefined
          if (target === '') break
          if (target === undefined || !(isCallable(target) || makes(target, bindings(target, node.arguments as Node[])))) { ok = false; return }
          break
        }
        case 'AssignmentExpression': case 'UpdateExpression': case 'UnaryExpression': {
          if (node.type === 'UnaryExpression' && node.operator !== 'delete') break
          const target = (node.type === 'AssignmentExpression' ? node.left : node.argument) as Node
          if (target.type === 'Identifier') { if (!own.has(target.name as string)) { ok = false; return } break }
          if (target.type !== 'MemberExpression') { if (node.type !== 'UnaryExpression') { ok = false; return } break }
          const root = rootOf(target)
          if (!(root.type === 'Identifier' && made.has(root.name as string))) { ok = false; return }
          break
        }
        case 'Literal': break
      }
      for (const key in node) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'range' || key === 'loc') continue
        const value = node[key]
        if (Array.isArray(value)) { for (const item of value) if (item && typeof item === 'object' && typeof item.type === 'string') visit(item) }
        else if (value && typeof value === 'object' && typeof (value as Node).type === 'string') visit(value as Node)
      }
    }
    for (const parameter of fn.params as Node[]) visit(parameter)
    visit(body)
    return ok
  }
  // The parameters of a function of the chunk that a call binds to functions of the chunk (`g(f, 1)`: the first to f).
  function bindings(name: string, args: Node[]): Map<string, string> {
    const fn = functionNamed(name), bound = new Map<string, string>()
    if (!fn) return bound
    ;(fn.params as Node[]).forEach((parameter, index) => {
      const arg = args[index]
      if (parameter.type === 'Identifier' && arg?.type === 'Identifier' && names.has(arg.name as string) && functionNamed(arg.name as string)) bound.set(parameter.name as string, arg.name as string)
    })
    return bound
  }
  // A value with state of its own, made as the chunk runs (the head of this file): a built-in it constructs, an object
  // or array literal of values without state, or a call of a function of the chunk that only makes things.
  const withState = (node: Node | null | undefined): boolean => {
    if (!node) return false
    switch (node.type) {
      case 'NewExpression': return (node.callee as Node).type === 'Identifier' && BUILT_INS.has((node.callee as Node).name as string) && !names.has((node.callee as Node).name as string) &&
        (node.arguments as Node[]).every(argument => argument.type !== 'SpreadElement' && pure(argument))
      case 'ArrayExpression': return (node.elements as (Node | null)[]).every(element => element === null || (element.type !== 'SpreadElement' && pure(element)))
      case 'ObjectExpression': return (node.properties as Node[]).every(property => property.type === 'Property' && !property.computed && property.kind === 'init' && pure(property.value as Node))
      case 'CallExpression': {
        const callee = node.callee as Node, args = node.arguments as Node[]
        return !node.optional && callee.type === 'Identifier' && names.has(callee.name as string) && args.every(argument => argument.type !== 'SpreadElement' && pure(argument)) &&
          makes(callee.name as string, bindings(callee.name as string, args))
      }
      default: return false
    }
  }
  const stateful = new Set<string>()
  for (const statement of statements) {
    if (statement.type === 'VariableDeclaration') for (const declarator of statement.declarations as Node[]) {
      if (pure(declarator.init as Node | null)) continue
      if (!withState(declarator.init as Node)) return null
      stateful.add((declarator.id as Node).name as string)
    }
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
      pieces.push({node: unit.node, prefix: unit.prefix, declares, targets: unit.targets, reads, stateful: declares.some(name => stateful.has(name))})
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
 *
 * An importer's code changes after the bundler hashed its name, so each importer whose name has a hash, and each
 * chunk whose code names a renamed one, is renamed after its final code (`renameChanged`); the names in the result
 * are the final ones. `moveKeys`: whether the bundle's keys follow the names (Rollup; Rolldown reads `fileName`).
 */
export function copyChunks(bundle: Bundle, parse: (code: string) => unknown, options: CopyChunksOptions = {}, moveKeys = true): CopiedChunk[] {
  const maxBytes = options.maxBytes ?? defaultCopyMaxBytes
  const limit = typeof maxBytes === 'number' ? () => maxBytes
    : (chunk: Chunk, moduleIds: readonly string[]) => maxBytes({fileName: chunk.fileName, moduleIds, bytes: chunk.code.length})
  const done: CopiedChunk[] = []
  const edited = new Set<string>()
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
      if (chunk.isEntry || chunk.isDynamicEntry || first.has(chunk.fileName) || chunk.map) continue
      if (chunk.dynamicImports.length || chunk.viteMetadata?.importedCss?.size || chunk.viteMetadata?.importedAssets?.size) continue
      const importers = chunks.filter(other => other !== chunk && other.imports.includes(chunk.fileName))
      if (!importers.length || chunks.some(other => other.dynamicImports.includes(chunk.fileName))) continue
      const ids = chunk.moduleIds ?? Object.keys(chunk.modules)
      if (!(chunk.code.length <= limit(chunk, ids))) continue
      if (options.include && !options.include(ids)) continue
      let program: Node
      try { program = parse(chunk.code) as Node } catch { continue }
      const pieces = copyable(chunk, program)
      if (!pieces) continue
      const planned: [Chunk, {code: string; imports: string[]; taken: Set<number>}][] = []
      for (const importer of importers) {
        // An importer that its own imports reach again through this chunk would run the copy too late.
        if (importer.map || pieces.imports.some(({file, bare}) => !bare && (file === importer.fileName || reaches(file, importer.fileName)))) continue
        const copy = copyInto(importer, chunk, pieces, parse, options.names ?? 'auto')
        if (copy !== null) planned.push([importer, copy])
      }
      // A value with state goes to one importer: none needed by two, and the chunk dropped (each importer has its copy).
      const statefulAt = pieces.statements.flatMap((statement, index) => statement.stateful ? [index] : [])
      if (statefulAt.some(index => planned.some(([, copy]) => copy.taken.has(index))) &&
        (planned.length < importers.length || statefulAt.some(index => planned.filter(([, copy]) => copy.taken.has(index)).length > 1))) continue
      const into: string[] = []
      for (const [importer, copy] of planned) {
        importer.code = copy.code
        importer.imports = [...new Set([...importer.imports.filter(name => name !== chunk.fileName), ...copy.imports])]
        importer.modules = {...importer.modules, ...chunk.modules}
        if (importer.moduleIds) importer.moduleIds = [...importer.moduleIds, ...ids]
        into.push(importer.fileName)
        edited.add(importer.fileName)
      }
      if (!into.length) continue
      const dropped = importers.every(importer => into.includes(importer.fileName))
      if (dropped) delete bundle[chunk.fileName]
      done.push({fileName: chunk.fileName, into, dropped})
      changed = true
      break
    }
  }
  if (edited.size) {
    const {renamed} = renameChanged(bundle, edited, {hashCharacters: options.hashCharacters, moveKeys})
    const to = new Map(renamed.map(({from, to}) => [from, to]))
    for (const copied of done) { copied.fileName = to.get(copied.fileName) ?? copied.fileName; copied.into = copied.into.map(name => to.get(name) ?? name) }
    if (renamed.length) options.onRename?.(renamed)
  }
  return done
}

/** The importer's code with the chunk copied in, or null when its import of the chunk is not one this rewrites. */
function copyInto(importer: Chunk, chunk: Chunk, pieces: Copyable, parse: (code: string) => unknown, names: 'auto' | 'short' | 'readable'): {code: string; imports: string[]; taken: Set<number>} | null {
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
  // A fresh name is no word of either code, so that no scope of either hides it or is hidden by it, nor a global
  // either reads. Short names, as a minifier gives, when the chunk was minified (#63); the sequence starts again for
  // each importer, so that an importer's code does not depend on the other chunks of the build.
  const short = names === 'short' || (names === 'auto' && !chunk.code.trim().includes('\n'))
  const words = new Set([...code.matchAll(WORD), ...chunk.code.matchAll(WORD)].map(match => match[0]))
  let counter = 0
  const fresh = () => {
    let name
    do name = short ? shortName(counter++) : `$oc${(counter++).toString(36)}`; while (words.has(name) || RESERVED.has(name))
    words.add(name)
    return name
  }
  // An importer's name for a binding that the chunk's code has as a word (a minifier's `e`, `t`, almost always) cannot
  // be the copy's: the importer's references to it are renamed to the copy's fresh name instead, unless it exports
  // the binding under that name or holds a form whose bindings cannot be known; then `const local=fresh` stands in.
  const exported = new Set<string>()
  for (const node of body) if (node.type === 'ExportNamedDeclaration' && !node.source) for (const specifier of (node.specifiers as Node[] | undefined) ?? []) exported.add(((specifier.local as Node).name ?? (specifier.local as Node).value) as string)
  const referencesTo = (local: string) => {
    const found: {start: number; end: number; shorthand: boolean}[] = []
    for (const node of body) {
      if (node.type === 'ImportDeclaration') continue
      const walked = references(node, new Set([local]), (identifier, parent, key) => found.push({start: identifier.start, end: identifier.end,
        shorthand: !!parent && parent.type === 'Property' && key === 'value' && !!parent.shorthand}))
      if (walked.unsafe) return null
    }
    return found.every(site => code.slice(site.start, site.end) === local) ? found : null
  }
  const edits: {start: number; end: number; text: string}[] = []
  // Two aliases can have different shadowing scopes in the importer. Reusing the
  // first alias for the second can turn a call into a reference to a local variable.
  const seenBindings = new Set<string>(), repeated = new Set<string>()
  for (const [, binding] of wanted) {
    if (seenBindings.has(binding)) repeated.add(binding)
    seenBindings.add(binding)
  }
  for (const [local, binding] of wanted) {
    if (!repeated.has(binding) && !occurs(chunk.code, local)) { rename.set(binding, local); continue }
    const sites = exported.has(local) ? null : referencesTo(local)
    if (!sites) { aliases.push([local, binding]); continue }
    if (!rename.has(binding)) rename.set(binding, fresh())
    const to = rename.get(binding)!
    for (const site of sites) edits.push({start: site.start, end: site.end, text: site.shorthand ? `${local}:${to}` : to})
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
  // The statements, declarations of one kind in a row joined (`var a=…,b=…`), a function declaration without a `;`.
  let copied = '', kind = '', open = false
  for (const statement of pieces.statements.filter((_, index) => taken.has(index))) {
    const body = text(statement.node)
    if (statement.prefix && statement.prefix === kind) { copied += ',' + body; continue }
    if (open) copied += ';'
    copied += statement.prefix + body
    kind = statement.prefix
    open = statement.node.type !== 'FunctionDeclaration' && !body.endsWith(';')
  }
  if (open) copied += ';'
  if (aliases.length) copied += `const ${aliases.map(([local, binding]) => `${local}=${rename.get(binding)}`).join(',')};`
  // The imports of the chunk where the importer imported it, its code after the importer's last import.
  edits.push(...ofChunk.map((node, index) => ({start: node.start, end: node.end, text: index ? '' : imports})))
  edits.sort((a, b) => b.start - a.start)
  let out = code, at = lastImport
  for (const edit of edits) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end)
    if (edit.end <= lastImport) at += edit.text.length - (edit.end - edit.start)
  }
  // A `;` before the copy only where the code before it does not end a statement already.
  const before = out.slice(0, at).trimEnd()
  if (before && !before.endsWith(';')) copied = ';' + copied
  return {code: out.slice(0, at) + copied + out.slice(at), imports: files, taken}
}

const isFunctionNode = (node: Node) => node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression'
/** The constructors a function that only makes things may call with `new`: collections and typed arrays, which hold only what is put in them. */
const BUILT_INS = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'Array', 'ArrayBuffer', 'Float64Array', 'Float32Array', 'Int8Array', 'Uint8Array',
  'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'BigInt64Array', 'BigUint64Array'])
/** Globals such a function may call: they test a value without converting it (no `valueOf` runs). */
const PURE_GLOBALS = new Set(['Number.isFinite', 'Number.isNaN', 'Number.isInteger', 'Number.isSafeInteger', 'Array.isArray'])
const WORD = /[\p{L}\p{N}_$]+/gu
const RESERVED = new Set(('do if in for let new try var case else enum eval null this true void with await break catch class const false super ' +
  'throw while yield delete export import public return static switch typeof default extends finally package private continue debugger ' +
  'function arguments interface protected implements instanceof undefined NaN Infinity').split(' '))
const FIRST = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$', REST = FIRST + '0123456789'
/** The n-th identifier of the shortest first: a…$, then aa, ba…, as a minifier names. */
function shortName(n: number) {
  let name = FIRST[n % FIRST.length]
  for (n = Math.floor(n / FIRST.length); n > 0; n = Math.floor(n / REST.length)) name += REST[--n % REST.length]
  return name
}

export interface CopySharedChunksOptions extends CopyChunksOptions {
  /** Told what was copied, for each output. */
  onCopy?: (copied: CopiedChunk[]) => void
}
/**
 * A plugin object for Vite (`plugins`, and `worker.plugins` for a worker's chunks), Rollup or Rolldown (`plugins`).
 * The hook asks of its context only what Vite 7 (Rollup 4), Vite 8 (Rolldown) and Rollup itself all give, so the
 * object goes into the `plugins` of either Vite without a cast (since 0.16.0, #84: `meta` named only Rolldown's
 * `rolldownVersion`, and Rollup's `meta`, which has none of it, was refused as having no property in common).
 */
export interface CopySharedChunksPlugin {
  name: string
  enforce: 'pre'
  apply: 'build'
  generateBundle: {order: 'pre'; handler: (this: {parse(code: string): unknown; meta?: {rolldownVersion?: string; rollupVersion?: string}}, options: {hashCharacters?: string}, bundle: Record<string, {type: string}>) => void}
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
    generateBundle: {order: 'pre', handler(output, bundle) {
      const hashCharacters = output?.hashCharacters as CopyChunksOptions['hashCharacters']
      // Rolldown ignores assignments to the bundle and takes each chunk's new fileName; Rollup writes by the keys.
      const copied = copyChunks(bundle as Bundle, code => this.parse(code), {hashCharacters, ...options}, !this.meta?.rolldownVersion)
      options.onCopy?.(copied)
    }},
  }
}
