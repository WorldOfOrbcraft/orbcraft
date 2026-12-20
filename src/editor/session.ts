// The edit model (0.49): edits as data over any JSON document (a content pack, a world project), with undo and redo,
// grouping, coalescing of drags and a journal that replays to the same document and history. Every edit is a `DocOp`
// of `./content/docPath` (or a group of them) carrying what it replaces, so undo applies the inverse edits instead of
// keeping copies of the document, and a step made for another state fails instead of overwriting it.
import {applyDocOps, invertDocOps, type DocOp, type KeyRule} from '../content/docPath'

/** An edit: one `DocOp`, or a named group of edits applied in order and undone as one. */
export type EditOp = DocOp | EditGroup
export interface EditGroup {op: 'group'; label?: string; ops: readonly EditOp[]}

/** The `DocOp`s of edits, groups opened, in order. */
export function flattenEdit(edit: EditOp | readonly EditOp[]): DocOp[] {
  const out: DocOp[] = []
  const walk = (e: EditOp | readonly EditOp[]) => {
    if (Array.isArray(e)) {for (const each of e) walk(each); return}
    const op = e as EditOp
    if (op.op === 'group') walk(op.ops)
    else out.push(op)
  }
  walk(edit)
  return out
}
/** The edit that undoes `edit`. */
export function invertEdit(edit: EditOp): EditOp {
  return edit.op === 'group' ? {op: 'group', ...(edit.label !== undefined ? {label: edit.label} : {}), ops: invertDocOps(flattenEdit(edit))} : invertDocOps([edit])[0]
}

/** One step of the history: what one `apply`, transaction or coalesced run of applies did. */
export interface EditStep {label: string; ops: readonly DocOp[]; coalesce?: string}
/** What the journal records, in order: steps as applied, and undos and redos. */
export type JournalEntry = {type: 'step'; label: string; ops: readonly DocOp[]; coalesce?: string} | {type: 'undo'} | {type: 'redo'}
export const EDIT_JOURNAL_FORMAT = 'orbcraft.edit-journal/v1'
export interface EditJournal {format: typeof EDIT_JOURNAL_FORMAT; entries: readonly JournalEntry[]; meta?: Record<string, unknown>}

export interface EditSessionOptions<T> {
  /** Key fields of the document's arrays (`PACK_KEYS` for a content pack). */
  keys?: KeyRule
  /** Steps kept for undo; older ones are dropped. Default 200. */
  limit?: number
  /** Check each edit's prior before applying it (`ApplyOptions.verify`). Default true. */
  verify?: boolean
  /** Record a journal (`journal()`). Default true. */
  journal?: boolean
  /**
   * Called with the document a step would make, before it is taken: throw to refuse the step (the document stays as
   * it was). For checks that need the whole result, such as a pack's validation or a partition's topology.
   */
  accept?: (next: T, step: EditStep, previous: T) => void
}

export interface EditChange<T> {type: 'apply' | 'undo' | 'redo' | 'cancel'; step?: EditStep; doc: T}

/** Consecutive `set`s of one path made one: the first prior and the last value. */
function compact(ops: DocOp[]): DocOp[] {
  const out: DocOp[] = []
  for (const op of ops) {
    const last = out[out.length - 1]
    if (last && last.op === 'set' && op.op === 'set' && last.path.length === op.path.length && last.path.every((k, i) => k === op.path[i])) {
      out[out.length - 1] = {op: 'set', path: op.path, ...(op.value !== undefined ? {value: op.value} : {}), ...('prior' in last && last.prior !== undefined ? {prior: last.prior} : {})}
    } else out.push(op)
  }
  return out
}

/**
 * A document under edit. `apply` takes edits (a `DocOp`, a group, a list) and makes them one step of the history;
 * `begin`/`commit` (or `transaction`) gather several applies into one step, each applied at once so the document
 * shows them; `coalesce` gathers the applies of a drag into the step before. `undo` and `redo` apply the inverse and
 * the original edits. The documents it hands out are never changed afterwards: each edit copies what it changes and
 * shares the rest.
 */
export class EditSession<T> {
  private current: T
  private readonly past: EditStep[] = []
  private readonly future: EditStep[] = []
  private readonly entries: JournalEntry[] = []
  private readonly open: {label: string; ops: DocOp[]; start: T}[] = []
  private readonly listeners = new Set<(change: EditChange<T>) => void>()
  private readonly options: EditSessionOptions<T>
  /** The coalescing key of the last step, while nothing has come after it. */
  private lastCoalesce: string | undefined

  constructor(doc: T, options: EditSessionOptions<T> = {}) {
    this.current = doc
    this.options = options
  }
  get doc(): T {return this.current}
  get canUndo(): boolean {return !this.open.length && this.past.length > 0}
  get canRedo(): boolean {return !this.open.length && this.future.length > 0}
  get undoLabel(): string | undefined {return this.past[this.past.length - 1]?.label}
  get redoLabel(): string | undefined {return this.future[this.future.length - 1]?.label}
  /** Steps that undo would take back, oldest first. */
  get undoSteps(): readonly EditStep[] {return this.past.slice()}
  /** Steps that redo would make again, the next first. */
  get redoSteps(): readonly EditStep[] {return this.future.slice().reverse()}
  /** Depth of open groups. */
  get depth(): number {return this.open.length}

  private run(doc: T, ops: readonly DocOp[]): T {
    return applyDocOps(doc, ops, {keys: this.options.keys, verify: this.options.verify})
  }
  private emit(change: EditChange<T>) {for (const listener of this.listeners) listener(change)}
  subscribe(listener: (change: EditChange<T>) => void): () => void {
    this.listeners.add(listener)
    return () => {this.listeners.delete(listener)}
  }

  /**
   * Applies edits as one step labelled `label` (default the group's label, else `edit`). With `coalesce`, an apply
   * that follows a step with the same key (nothing applied, undone or redone in between) joins that step: a drag that
   * moves a vertex sixty times is one step to undo. Inside `begin`/`commit` the edits join the open group.
   */
  apply(edit: EditOp | readonly EditOp[], options: {label?: string; coalesce?: string} = {}): T {
    const ops = flattenEdit(edit)
    const label = options.label ?? (!Array.isArray(edit) && (edit as EditOp).op === 'group' ? (edit as EditGroup).label : undefined) ?? 'edit'
    const group = this.open[this.open.length - 1]
    if (group) {
      this.current = this.run(this.current, ops)
      group.ops.push(...ops)
      this.emit({type: 'apply', doc: this.current})
      return this.current
    }
    if (!ops.length) return this.current
    const previous = this.current
    const joins = options.coalesce !== undefined && options.coalesce === this.lastCoalesce && !this.future.length && this.past.length > 0
    const step: EditStep = joins
      ? {...this.past[this.past.length - 1], ops: compact([...this.past[this.past.length - 1].ops, ...ops])}
      : {label, ops, ...(options.coalesce !== undefined ? {coalesce: options.coalesce} : {})}
    const next = this.run(previous, ops)
    this.options.accept?.(next, step, previous)
    this.current = next
    if (joins) this.past[this.past.length - 1] = step
    else this.push(step)
    this.future.length = 0
    this.lastCoalesce = options.coalesce
    if (this.options.journal !== false) this.entries.push({type: 'step', label, ops, ...(options.coalesce !== undefined ? {coalesce: options.coalesce} : {})})
    this.emit({type: 'apply', step, doc: this.current})
    return this.current
  }
  private push(step: EditStep) {
    this.past.push(step)
    const limit = this.options.limit ?? 200
    if (this.past.length > limit) this.past.splice(0, this.past.length - limit)
  }

  /** Opens a group: the applies until the matching `commit` are one step. Groups nest; the outermost names the step. */
  begin(label: string): void {
    this.open.push({label, ops: [], start: this.current})
    this.lastCoalesce = undefined
  }
  /** Closes the innermost group; when it is the outermost, its edits become one step (none if it made no edit). */
  commit(): T {
    const group = this.open.pop()
    if (!group) throw new Error('commit: no group is open')
    const outer = this.open[this.open.length - 1]
    if (outer) {outer.ops.push(...group.ops); return this.current}
    if (!group.ops.length) return this.current
    const step: EditStep = {label: group.label, ops: group.ops}
    try {this.options.accept?.(this.current, step, group.start)}
    catch (error) {this.current = group.start; this.emit({type: 'cancel', doc: this.current}); throw error}
    this.push(step)
    this.future.length = 0
    this.lastCoalesce = undefined
    if (this.options.journal !== false) this.entries.push({type: 'step', label: group.label, ops: group.ops})
    this.emit({type: 'apply', step, doc: this.current})
    return this.current
  }
  /** Closes the innermost group and takes its edits back. */
  cancel(): T {
    const group = this.open.pop()
    if (!group) throw new Error('cancel: no group is open')
    if (group.ops.length) this.current = this.run(this.current, invertDocOps(group.ops))
    this.emit({type: 'cancel', doc: this.current})
    return this.current
  }
  /** Runs `body` in a group: committed when it returns, cancelled (and the error passed on) when it throws. */
  transaction<R>(label: string, body: (session: this) => R): R {
    this.begin(label)
    let result: R
    try {result = body(this)}
    catch (error) {this.cancel(); throw error}
    this.commit()
    return result
  }

  undo(): T {
    if (this.open.length) throw new Error('undo: a group is open')
    const step = this.past.pop()
    if (!step) return this.current
    this.current = this.run(this.current, invertDocOps(step.ops))
    this.future.push(step)
    this.lastCoalesce = undefined
    if (this.options.journal !== false) this.entries.push({type: 'undo'})
    this.emit({type: 'undo', step, doc: this.current})
    return this.current
  }
  redo(): T {
    if (this.open.length) throw new Error('redo: a group is open')
    const step = this.future.pop()
    if (!step) return this.current
    this.current = this.run(this.current, step.ops)
    this.push(step)
    this.lastCoalesce = undefined
    if (this.options.journal !== false) this.entries.push({type: 'redo'})
    this.emit({type: 'redo', step, doc: this.current})
    return this.current
  }

  /** The journal so far: replayed on the same starting document (`replayEditJournal`) it gives this document and history. */
  journal(meta?: Record<string, unknown>): EditJournal {
    return {format: EDIT_JOURNAL_FORMAT, entries: this.entries.slice(), ...(meta ? {meta} : {})}
  }
}

/** A session that has replayed a journal on `base`: the same document, undo and redo steps as the session that wrote it. */
export function replayEditJournal<T>(base: T, journal: EditJournal, options: EditSessionOptions<T> = {}): EditSession<T> {
  if (journal.format !== EDIT_JOURNAL_FORMAT) throw new RangeError(`replayEditJournal: expected ${EDIT_JOURNAL_FORMAT}`)
  const session = new EditSession(base, options)
  for (const entry of journal.entries) {
    if (entry.type === 'undo') session.undo()
    else if (entry.type === 'redo') session.redo()
    else session.apply(entry.ops, {label: entry.label, ...(entry.coalesce !== undefined ? {coalesce: entry.coalesce} : {})})
  }
  return session
}

// Full precision: numbers JSON cannot write (-0, NaN, ±Infinity) and typed arrays are written as tagged objects, and
// a plain object that looks like a tag is escaped, so a journal reads back to the same values bit for bit.
const TAGS = new Set(['$num', '$typed', '$esc'])
const TYPED: Record<string, new (values: number[]) => ArrayLike<number>> = {
  Float32Array, Float64Array, Int8Array, Int16Array, Int32Array, Uint8Array, Uint16Array, Uint32Array, Uint8ClampedArray,
}
function looksTagged(value: object): boolean {
  const keys = Object.keys(value)
  return keys.length > 0 && keys.length <= 2 && keys.some(k => TAGS.has(k))
}
/**
 * The journal as JSON text that keeps every value exactly: finite numbers as JSON writes them (shortest text that
 * reads back to the same double), -0, NaN and infinities and typed arrays as tagged objects.
 */
export function serializeEditJournal(journal: EditJournal, indent?: number): string {
  const escaped = new WeakSet<object>()
  return JSON.stringify(journal, function (_key, value: unknown) {
    if (typeof value === 'number') {
      if (Object.is(value, -0)) return {$num: '-0'}
      if (!Number.isFinite(value)) return {$num: String(value)}
      return value
    }
    if (typeof value !== 'object' || value === null || escaped.has(value)) return value
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
      const name = value.constructor.name
      if (!(name in TYPED)) throw new TypeError(`serializeEditJournal: cannot write a ${name}`)
      return {$typed: name, values: Array.from(value as unknown as ArrayLike<number>)}
    }
    if (!Array.isArray(value) && looksTagged(value)) {
      const entries = Object.entries(value)
      escaped.add(entries)
      return {$esc: entries}
    }
    return value
  }, indent)
}
/** Reads a journal written by `serializeEditJournal`. */
export function parseEditJournal(text: string): EditJournal {
  const journal = JSON.parse(text, (_key, value: unknown) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
    const record = value as Record<string, unknown>
    if (typeof record.$num === 'string' && Object.keys(record).length === 1) return record.$num === '-0' ? -0 : Number(record.$num)
    if (typeof record.$typed === 'string' && Array.isArray(record.values) && Object.keys(record).length === 2) {
      const Type = TYPED[record.$typed]
      if (!Type) throw new TypeError(`parseEditJournal: unknown typed array ${record.$typed}`)
      return new Type(record.values as number[])
    }
    if (Array.isArray(record.$esc) && Object.keys(record).length === 1) {
      const out: Record<string, unknown> = {}
      for (const [k, v] of record.$esc as [string, unknown][]) {
        if (k === '__proto__') Object.defineProperty(out, k, {value: v, enumerable: true, writable: true, configurable: true})
        else out[k] = v
      }
      return out
    }
    return value
  }) as EditJournal
  if (journal?.format !== EDIT_JOURNAL_FORMAT || !Array.isArray(journal.entries)) throw new RangeError(`parseEditJournal: not an ${EDIT_JOURNAL_FORMAT} journal`)
  return journal
}
