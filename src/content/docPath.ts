import {isPlainArray, isPlainObject} from './canonical'

/**
 * Paths into JSON documents and edits as data (0.49). A content pack, a world project or any other plain JSON tree is
 * addressed by a path of keys: an object property by its name, an element of an array of records by the value of its
 * key field (`id`, or `ref` for the entities of a pack: `KeyRule`), an element of any other array by its index. The
 * edits (`DocOp`) are plain data that serialize, carry what they replace (`prior`) so that each has an exact inverse
 * (`invertDocOp`), and apply copy-on-write: what is not on the path is shared with the input, and the input is never
 * changed. `diffDocuments` (`./packDiff`) writes its differences as these edits, and `./editor/model` keeps its undo
 * history in them.
 */

export type DocKey = string | number
/** Keys from the root: property names, keys of records (strings) and indices of other arrays (numbers). */
export type DocPath = readonly DocKey[]

/**
 * The key field of the records of the array at `path` (the path as written, keys included): a field name, `null` for
 * an array whose elements are addressed by index only, or undefined to let the array tell (`id` when its first
 * element is a record with a string `id`).
 */
export type KeyRule = (path: DocPath) => string | null | undefined
/** The arrays of a content pack keyed otherwise than by `id`: entities by their `ref` (as `mergeContentPacks` keys them). */
export const PACK_KEYS: KeyRule = path => path.length === 1 && path[0] === 'entities' ? 'ref' : undefined

/**
 * One edit. Paths name what is edited; for `insert`, `remove` and `move` the path ends with the element's key (its
 * key-field value, or its index in an array without keys).
 *
 * - `set`: put `value` at `path` (an object property, an element, the root). `value` undefined, or left out, deletes
 *   the property. `prior` is what was there (left out: nothing).
 * - `insert`: put `value` into the array at `index` (the elements from there move up by one).
 * - `remove`: take the element at `index` out; `prior` is the element.
 * - `move`: take the element at `from` out and put it in at `to` (an index of the array after the removal).
 */
export type DocOp =
  | {op: 'set'; path: DocPath; value?: unknown; prior?: unknown}
  | {op: 'insert'; path: DocPath; index: number; value: unknown}
  | {op: 'remove'; path: DocPath; index: number; prior: unknown}
  | {op: 'move'; path: DocPath; from: number; to: number}

/** An edit that cannot be applied: the path does not lead anywhere, or (with `verify`) what is there is not `prior`. */
export class DocOpError extends Error {
  constructor(message: string, readonly op: DocOp, readonly path: DocPath) {super(message); this.name = 'DocOpError'}
}

export interface ApplyOptions {
  keys?: KeyRule
  /**
   * Check that the edit finds what it says it replaces (`prior`, the element at `index`) before applying it, so that
   * an edit made for another state fails instead of overwriting. Default true. Equal means equal JSON (`sameDocValue`).
   */
  verify?: boolean
}

/** The value at a path, or undefined when the path leads nowhere. */
export function getAt(doc: unknown, path: DocPath, keys?: KeyRule): unknown {
  let node = doc
  for (let i = 0; i < path.length; i++) {
    if (typeof node !== 'object' || node === null) return undefined
    const key = path[i]
    if (Array.isArray(node)) {
      const at = indexIn(node, key, keys, path, i)
      if (at < 0) return undefined
      node = node[at]
    } else node = Object.prototype.hasOwnProperty.call(node, key) ? (node as Record<string, unknown>)[key as string] : undefined
  }
  return node
}

/** Whether something is at a path (a property that exists, an element that exists). */
export function hasAt(doc: unknown, path: DocPath, keys?: KeyRule): boolean {
  if (!path.length) return doc !== undefined
  const parent = getAt(doc, path.slice(0, -1), keys)
  if (typeof parent !== 'object' || parent === null) return false
  const key = path[path.length - 1]
  if (Array.isArray(parent)) return indexIn(parent, key, keys, path, path.length - 1) >= 0
  return Object.prototype.hasOwnProperty.call(parent, key)
}

/** The key field of an array (see `KeyRule`), or null when it is addressed by index. */
export function keyFieldOf(array: readonly unknown[], path: DocPath, keys?: KeyRule): string | null {
  const rule = keys?.(path)
  if (rule !== undefined) return rule
  const first = array[0]
  return typeof first === 'object' && first !== null && !Array.isArray(first) && typeof (first as {id?: unknown}).id === 'string' ? 'id' : null
}
/** The key of an element: its key-field value (a string), or its index. */
export function keyOfItem(item: unknown, field: string | null, index: number): DocKey {
  if (field === null) return index
  const key = typeof item === 'object' && item !== null ? (item as Record<string, unknown>)[field] : undefined
  return typeof key === 'string' ? key : index
}

// Index of keys per array, built on first use. Documents are taken as immutable, so the index of an input array stays
// right; `applyDocOps` keeps the index of an array it owns (copied in this call and changed in place) right as it
// changes it, or drops it. A hit is still checked against the element, and a wrong one rebuilds the index.
const indexCache = new WeakMap<readonly unknown[], {field: string; map: Map<DocKey, number>}>()
function readKey(array: readonly unknown[], i: number, field: string) {
  const item = array[i]
  return typeof item === 'object' && item !== null ? (item as Record<string, unknown>)[field] : undefined
}
function buildIndex(array: readonly unknown[], field: string) {
  const map = new Map<DocKey, number>()
  for (let i = 0; i < array.length; i++) {const k = readKey(array, i, field); if (typeof k === 'string' && !map.has(k)) map.set(k, i)}
  const cached = {field, map}
  indexCache.set(array, cached)
  return cached
}
function lookup(array: readonly unknown[], field: string, key: DocKey): number {
  let cached = indexCache.get(array)
  if (!cached || cached.field !== field) {
    // Short arrays are searched; longer ones get an index.
    if (array.length < 16) {for (let i = 0; i < array.length; i++) if (readKey(array, i, field) === key) return i; return -1}
    cached = buildIndex(array, field)
  }
  const at = cached.map.get(key)
  if (at === undefined || readKey(array, at, field) === key) return at ?? -1
  return buildIndex(array, field).map.get(key) ?? -1
}
function indexIn(array: readonly unknown[], key: DocKey, keys: KeyRule | undefined, path: DocPath, depth: number): number {
  if (typeof key === 'number') return Number.isInteger(key) && key >= 0 && key < array.length ? key : -1
  const field = keyFieldOf(array, path.slice(0, depth), keys)
  return field === null ? -1 : lookup(array, field, key)
}

/**
 * Equal JSON: the same strings, booleans, null and numbers (0 and -0 alike, NaN equal to NaN), arrays element by
 * element, plain objects with the same defined properties in any order, typed arrays element by element. Shared
 * subtrees are not walked.
 */
export function sameDocValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return a !== a && b !== b
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b) || a.constructor !== b.constructor) return false
    const x = a as unknown as ArrayLike<number>, y = b as unknown as ArrayLike<number>
    if (x.length !== y.length) return false
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i] && !(x[i] !== x[i] && y[i] !== y[i])) return false
    return true
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!sameDocValue(a[i], b[i])) return false
    return true
  }
  if (Array.isArray(b)) return false
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>
  let n = 0
  for (const key in x) {
    if (!Object.prototype.hasOwnProperty.call(x, key)) continue
    const v = x[key]
    if (v === undefined) continue
    n++
    if (!Object.prototype.hasOwnProperty.call(y, key) || !sameDocValue(v, y[key])) return false
  }
  for (const key in y) if (Object.prototype.hasOwnProperty.call(y, key) && y[key] !== undefined) n--
  return n === 0
}

/** The edit that undoes `op`. */
export function invertDocOp(op: DocOp): DocOp {
  switch (op.op) {
    case 'set': return {op: 'set', path: op.path, ...('prior' in op && op.prior !== undefined ? {value: op.prior} : {}), ...(op.value !== undefined ? {prior: op.value} : {})}
    case 'insert': return {op: 'remove', path: op.path, index: op.index, prior: op.value}
    case 'remove': return {op: 'insert', path: op.path, index: op.index, value: op.prior}
    case 'move': return {op: 'move', path: op.path, from: op.to, to: op.from}
  }
}
/** The edits that undo a list of edits, last first. */
export function invertDocOps(ops: readonly DocOp[]): DocOp[] {
  const out = new Array<DocOp>(ops.length)
  for (let i = 0; i < ops.length; i++) out[ops.length - 1 - i] = invertDocOp(ops[i])
  return out
}

/** Applies one edit; the input is not changed. Throws `DocOpError`. */
export function applyDocOp<T>(doc: T, op: DocOp, options: ApplyOptions = {}): T {
  return applyDocOps(doc, [op], options)
}

/**
 * Applies edits in order. Containers on the edited paths are copied once for the whole list and changed in place
 * after that, so a long list (a diff of a large pack) costs one copy of each container it touches, not one per edit.
 * The input is not changed; a failing edit throws `DocOpError` and nothing is returned.
 */
export function applyDocOps<T>(doc: T, ops: readonly DocOp[], options: ApplyOptions = {}): T {
  const owned = new WeakSet<object>(), keys = options.keys, verify = options.verify !== false
  let root: unknown = doc
  const own = <C extends object>(node: C): C => {
    if (owned.has(node)) return node
    const copy = (Array.isArray(node) ? node.slice() : {...node}) as C
    owned.add(copy)
    return copy
  }
  const container = (value: unknown): value is object => typeof value === 'object' && value !== null && !ArrayBuffer.isView(value)
  for (const op of ops) {
    const path = op.path
    const fail = (message: string, at: DocPath = path): never => {throw new DocOpError(message, op, at)}
    if (op.op === 'set' && !path.length) {
      if (verify && !sameDocValue(root, op.prior)) fail('the document is not what the edit replaces')
      root = op.value
      continue
    }
    if (!path.length) fail(`${op.op} needs a path`)
    // Copy the containers down to the parent of the edited place.
    if (!container(root)) fail('the document is not a container', [])
    root = own(root as object)
    let parent = root as Record<string, unknown> | unknown[]
    // The keyed array the parent is an element of, and its key field: a set of that field changes the element's key.
    let holder: unknown[] | undefined, holderField: string | null = null
    const last = op.op === 'set' ? path.length - 1 : path.length - 2
    for (let i = 0; i < last; i++) {
      const key = path[i]
      let at: DocKey
      if (Array.isArray(parent)) {
        const index = indexIn(parent, key, keys, path, i)
        if (index < 0) fail('no such element', path.slice(0, i + 1))
        at = index
        holder = parent; holderField = keyFieldOf(parent, path.slice(0, i), keys)
      } else {
        if (!Object.prototype.hasOwnProperty.call(parent, key)) fail('no such property', path.slice(0, i + 1))
        at = key
        holder = undefined
      }
      const child = (parent as Record<DocKey, unknown>)[at]
      if (!container(child)) fail('not a container', path.slice(0, i + 1))
      const copy = own(child as object)
      if (copy !== child) (parent as Record<DocKey, unknown>)[at] = copy
      parent = copy as Record<string, unknown> | unknown[]
    }
    if (op.op === 'set') {
      const key = path[last]
      if (Array.isArray(parent)) {
        const index = indexIn(parent, key, keys, path, last)
        if (index < 0) fail('no such element')
        if (verify && !sameDocValue(parent[index], op.prior)) fail('the element is not what the edit replaces')
        if (op.value === undefined) fail('an element cannot be set to nothing: remove it')
        parent[index] = op.value
        indexCache.delete(parent)
      } else {
        const has = Object.prototype.hasOwnProperty.call(parent, key)
        if (verify && !sameDocValue(has ? parent[key as string] : undefined, op.prior)) fail('the property is not what the edit replaces')
        if (op.value === undefined) {if (has) delete parent[key as string]}
        else if (key === '__proto__') Object.defineProperty(parent, key, {value: op.value, enumerable: true, writable: true, configurable: true})
        else parent[key as string] = op.value
        if (holder && key === holderField) indexCache.delete(holder)
      }
      continue
    }
    // insert, remove, move: the array is the value at path[0..-1].
    const arrayKey = path[last]
    let array: unknown
    if (Array.isArray(parent)) {
      const index = indexIn(parent, arrayKey, keys, path, last)
      if (index < 0) fail('no such element', path.slice(0, -1))
      array = parent[index]
      if (Array.isArray(array)) {const copy = own(array); if (copy !== array) parent[index] = array = copy}
    } else {
      array = Object.prototype.hasOwnProperty.call(parent, arrayKey) ? parent[arrayKey as string] : undefined
      if (Array.isArray(array)) {const copy = own(array); if (copy !== array) parent[arrayKey as string] = array = copy}
    }
    if (!Array.isArray(array)) fail('not an array', path.slice(0, -1))
    const list = array as unknown[], key = path[path.length - 1]
    const field = keyFieldOf(list.length ? list : op.op === 'insert' ? [op.value] : list, path.slice(0, -1), keys)
    const cached = indexCache.get(list)
    if (op.op === 'insert') {
      if (!Number.isInteger(op.index) || op.index < 0 || op.index > list.length) fail(`no index ${op.index} to insert at`)
      if (verify) {
        if (keyOfItem(op.value, field, op.index) !== key) fail('the element does not have the key of the path')
        if (field !== null && lookup(list, field, key) >= 0) fail('an element with this key is there already')
      }
      const append = op.index === list.length
      list.splice(op.index, 0, op.value)
      const index = indexCache.get(list)
      if (index && append && typeof key === 'string' && index.field === field) index.map.set(key, op.index)
      else indexCache.delete(list)
    } else if (op.op === 'remove') {
      if (!Number.isInteger(op.index) || op.index < 0 || op.index >= list.length) fail(`no element ${op.index} to remove`)
      if (verify) {
        if (keyOfItem(list[op.index], field, op.index) !== key) fail('the element at the index does not have the key of the path')
        if (!sameDocValue(list[op.index], op.prior)) fail('the element is not what the edit removes')
      }
      const tail = op.index === list.length - 1
      const gone = field === null ? undefined : readKey(list, op.index, field)
      list.splice(op.index, 1)
      if (cached && tail && typeof gone === 'string' && cached.field === field) cached.map.delete(gone)
      else indexCache.delete(list)
    } else {
      if (!Number.isInteger(op.from) || op.from < 0 || op.from >= list.length || !Number.isInteger(op.to) || op.to < 0 || op.to >= list.length) fail('no such place to move from or to')
      if (verify && keyOfItem(list[op.from], field, op.from) !== key) fail('the element at the index does not have the key of the path')
      const [item] = list.splice(op.from, 1)
      list.splice(op.to, 0, item)
      indexCache.delete(list)
    }
  }
  return root as T
}

/** Builds a `set` edit with the value now at `path` as its prior. */
export function setOp(doc: unknown, path: DocPath, value: unknown, keys?: KeyRule): DocOp {
  const prior = getAt(doc, path, keys)
  return {op: 'set', path, ...(value !== undefined ? {value} : {}), ...(prior !== undefined ? {prior} : {})}
}
/**
 * Builds the edit that puts a record into the array at `arrayPath` (at `index`, default the end). When the array does
 * not exist yet the edit is a `set` of a one-element array, so that undoing it leaves no empty array behind.
 */
export function insertOp(doc: unknown, arrayPath: DocPath, value: unknown, index?: number, keys?: KeyRule): DocOp {
  const array = getAt(doc, arrayPath, keys)
  if (array === undefined) return {op: 'set', path: arrayPath, value: [value]}
  if (!Array.isArray(array)) throw new RangeError(`insertOp: ${arrayPath.join('/')} is not an array`)
  const at = index ?? array.length
  const field = keyFieldOf(array.length ? array : [value], arrayPath, keys)
  return {op: 'insert', path: [...arrayPath, keyOfItem(value, field, at)], index: at, value}
}
/** Builds the edit that takes the element at `path` out of its array. Throws when there is none. */
export function removeOp(doc: unknown, path: DocPath, keys?: KeyRule): DocOp {
  const arrayPath = path.slice(0, -1), array = getAt(doc, arrayPath, keys)
  if (!Array.isArray(array)) throw new RangeError(`removeOp: ${arrayPath.join('/')} is not an array`)
  const index = indexIn(array, path[path.length - 1], keys, path, path.length - 1)
  if (index < 0) throw new RangeError(`removeOp: no element ${String(path[path.length - 1])} in ${arrayPath.join('/')}`)
  return {op: 'remove', path, index, prior: array[index]}
}
/** Builds the edit that moves the element at `path` to index `to` of its array. */
export function moveOp(doc: unknown, path: DocPath, to: number, keys?: KeyRule): DocOp {
  const arrayPath = path.slice(0, -1), array = getAt(doc, arrayPath, keys)
  if (!Array.isArray(array)) throw new RangeError(`moveOp: ${arrayPath.join('/')} is not an array`)
  const from = indexIn(array, path[path.length - 1], keys, path, path.length - 1)
  if (from < 0) throw new RangeError(`moveOp: no element ${String(path[path.length - 1])} in ${arrayPath.join('/')}`)
  return {op: 'move', path, from, to}
}

/** A path as text, `entities/evo:entity:x/name/en`: keys joined by `/` (a `/` or `%` in a key is escaped as `%2F`, `%25`); indices in brackets. */
export function formatDocPath(path: DocPath): string {
  return path.map(key => typeof key === 'number' ? `[${key}]` : key.replace(/%/g, '%25').replace(/\//g, '%2F')).join('/')
}

/** Whether a value is a plain JSON container that edits walk into (a plain object or array). */
export function isDocContainer(value: unknown): value is Record<string, unknown> | unknown[] {
  return typeof value === 'object' && value !== null && (Array.isArray(value) ? isPlainArray(value) : isPlainObject(value))
}
