// Coordinate pairs across a Worker boundary in one transferred buffer (0.25.0, stellaris `detailTransfer`): a
// structured clone takes apart and rebuilds every `[x, y]` array of a large geometry (a refined galaxy of 2.5 MB as
// JSON cost a phone about 20 ms of its main thread). `packCoordinates` turns every array of number pairs that nothing
// else in the value shares into a placeholder and puts their numbers in one Float64Array; `unpackCoordinates` builds
// the same value again, with the same sharing (an object met twice is one object on the other side, as a structured
// clone keeps it). `WorkerRpc` and `serveWorkerRpc` do it for a call or reply with `packCoordinates: true`.

const RING = '\u0001pairs'
type Placeholder = {[RING]: number}

/** A packed value: what `packCoordinates` returns, to send with `transfer`. */
export interface PackedCoordinates {
  packedCoordinates: 1
  skeleton: unknown
  /** The pairs' numbers, `x, y` in turn, every run of pairs after the one before. */
  coords: Float64Array
  /** Where run `k` starts in `coords` (and `starts[k + 1]` where it ends). */
  starts: Uint32Array
}

/** Options of `packCoordinates`. */
export interface PackCoordinatesOptions {
  /** Runs with fewer pairs stay arrays (default 2): a lone pair costs more as a placeholder than as itself. */
  minPairs?: number
  /**
   * False when no pair array is held in two places of the value: the pass that looks for such pairs (a set of every
   * pair) is skipped, about twice as fast. Default true. Wrong `false` unpacks a shared pair as two equal arrays.
   */
  shared?: boolean
}

function isPairs(value: unknown[], min: number): boolean {
  if (value.length < Math.max(1, min)) return false
  for (let i = 0; i < value.length; i++) {
    const item = value[i]
    if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== 'number' || typeof item[1] !== 'number') return false
  }
  return true
}
const plain = (value: object) => {const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null}

/**
 * The value with every array of `[x, y]` number pairs (a ring, a line, a point list) that no other part of it holds
 * replaced by a placeholder, and the pairs' numbers in one Float64Array; `transfer` lists the buffers to transfer.
 * Plain objects and arrays are walked; anything else (typed arrays, dates, maps) is kept as it is. The value is not
 * changed. A pair held twice (the end of a lane that is also a system's point) keeps its run as arrays.
 */
export function packCoordinates(value: unknown, options: PackCoordinatesOptions = {}): {packed: PackedCoordinates; transfer: Transferable[]} {
  const min = options.minPairs ?? 2
  const seen = new Set<object>(), twice = new Set<object>()
  const count = (item: unknown) => {
    if (!item || typeof item !== 'object') return
    if (seen.has(item)) {twice.add(item); return}
    seen.add(item)
    if (Array.isArray(item)) for (const entry of item) count(entry)
    else if (plain(item)) for (const key of Object.keys(item)) count((item as Record<string, unknown>)[key])
  }
  if (options.shared !== false) count(value)
  const memo = new Map<object, unknown>(), runs: number[][][] = []
  let size = 0
  const pack = (item: unknown): unknown => {
    if (!item || typeof item !== 'object') return item
    if (memo.has(item)) return memo.get(item)
    if (Array.isArray(item) && isPairs(item, min) && !(twice.size && item.some(pair => twice.has(pair)))) {
      const placeholder: Placeholder = {[RING]: runs.length}
      runs.push(item as number[][]); size += 2 * item.length
      memo.set(item, placeholder)
      return placeholder
    }
    if (Array.isArray(item)) {
      const out: unknown[] = []
      memo.set(item, out)
      for (const entry of item) out.push(pack(entry))
      return out
    }
    if (!plain(item)) {memo.set(item, item); return item}
    const out: Record<string, unknown> = {}
    memo.set(item, out)
    for (const key of Object.keys(item)) out[key] = pack((item as Record<string, unknown>)[key])
    return out
  }
  const skeleton = pack(value)
  const coords = new Float64Array(size), starts = new Uint32Array(runs.length + 1)
  let at = 0
  runs.forEach((run, k) => {
    starts[k] = at
    for (const pair of run) {coords[at++] = pair[0]; coords[at++] = pair[1]}
  })
  starts[runs.length] = at
  return {packed: {packedCoordinates: 1, skeleton, coords, starts}, transfer: [coords.buffer, starts.buffer]}
}

/** True for a value of `packCoordinates`. */
export function isPackedCoordinates(value: unknown): value is PackedCoordinates {
  return !!value && typeof value === 'object' && (value as PackedCoordinates).packedCoordinates === 1 && (value as PackedCoordinates).coords instanceof Float64Array
}

/** The value `packCoordinates` was given, built again: runs of pairs as arrays of `[x, y]` arrays, sharing kept. */
export function unpackCoordinates({skeleton, coords, starts}: PackedCoordinates): unknown {
  const memo = new Map<object, unknown>()
  const unpack = (item: unknown): unknown => {
    if (!item || typeof item !== 'object') return item
    if (memo.has(item)) return memo.get(item)
    if (Array.isArray(item)) {
      // Built by push, not new Array(n): a holey array is slower in every later pass.
      const out: unknown[] = []
      memo.set(item, out)
      for (let i = 0; i < item.length; i++) out.push(unpack(item[i]))
      return out
    }
    if (!plain(item)) return item
    if (RING in item) {
      const k = (item as Placeholder)[RING], run: number[][] = []
      for (let j = starts[k]; j < starts[k + 1]; j += 2) run.push([coords[j], coords[j + 1]])
      memo.set(item, run)
      return run
    }
    const out: Record<string, unknown> = {}
    memo.set(item, out)
    for (const key of Object.keys(item)) out[key] = unpack((item as Record<string, unknown>)[key])
    return out
  }
  return unpack(skeleton)
}

/** Packing on both sides of `WorkerRpc`/`serveWorkerRpc` (their `coordinates` option): see `coordinateTransfer`. */
export interface CoordinateTransfer {
  pack(value: unknown): {packed: PackedCoordinates; transfer: Transferable[]}
  /** The value unpacked when it is packed, else the value itself. */
  unpack(value: unknown): unknown
}

/**
 * The `coordinates` option of `WorkerRpc` and `serveWorkerRpc` (0.25.0): the Worker's replies go packed
 * (`packCoordinates`, buffers transferred) and come out unpacked on the page; a call with `packCoordinates: true`
 * sends its request packed the other way. Give it to both sides:
 *
 * ```ts
 * // worker
 * serveWorkerRpc(request => detailLayers(request), {coordinates: coordinateTransfer()})
 * // page
 * const rpc = new WorkerRpc<Request, Detail>({create: () => new Worker(url, {type: 'module'}), coordinates: coordinateTransfer()})
 * ```
 */
export function coordinateTransfer(options: PackCoordinatesOptions = {}): CoordinateTransfer {
  return {pack: value => packCoordinates(value, options), unpack: value => isPackedCoordinates(value) ? unpackCoordinates(value) : value}
}
