/**
 * Generated JSON with its type (0.25.0, warhammer and stellaris). A JSON module's inferred type is wider than the
 * type the build wrote it as: string unions become `string`, tuples become arrays, so `data as ContentPack` does
 * not compile and sites wrote `data as unknown as ContentPack`, which checks nothing. `JsonOf<T>` is what JSON
 * inference gives for a value of `T`; `fromJson<T>(json)` accepts the import only when it fits that shape (a field
 * of the wrong kind, a missing required field or a wrong nesting is a type error) and returns it as `T`.
 *
 * What a type cannot know (that a `kind` string is one of the union) stays unchecked unless `check` is given; it runs
 * at load time and its problems are thrown. Nothing is copied: the value returned is the value given.
 *
 * ```ts
 * import pack from './generated/pack.json'
 * const typed = fromJson<ContentPack>(pack)
 * const rows = await import('./generated/list-all.json').then(m => fromJson<ListRow[]>(m.default))
 * ```
 */

/**
 * The type JSON inference gives a value of `T`: string, number and boolean literals widen to their primitive, tuples
 * and readonly arrays to arrays of the widened element, objects keep their keys (optional ones stay optional), unions
 * widen member by member. Functions have no JSON form (`never`).
 */
export type JsonOf<T> =
  T extends string ? string
    : T extends number ? number
      : T extends boolean ? boolean
        : T extends null | undefined ? T
          : T extends (...args: never[]) => unknown ? never
            : T extends readonly (infer U)[] ? readonly JsonOf<U>[]
              : T extends object ? {[K in keyof T]: JsonOf<T[K]>}
                : T

/** Problems a load-time check finds; none (an empty list or nothing) is a pass. */
export type JsonCheck<T> = (value: T) => readonly (string | {message: string; path?: string})[] | void | undefined

/** Thrown by `fromJson` when its check finds problems; `problems` lists them. */
export class JsonShapeError extends Error {
  readonly problems: readonly string[]
  constructor(problems: readonly string[], label?: string) {
    super(`${label ? `${label}: ` : ''}${problems.length} problem${problems.length === 1 ? '' : 's'} in generated JSON: ${problems.slice(0, 5).join('; ')}${problems.length > 5 ? '; …' : ''}`)
    this.name = 'JsonShapeError'
    this.problems = problems
  }
}

/**
 * A generated JSON value as `T`, without `as unknown as`: the argument must fit `JsonOf<T>` (checked by the
 * compiler). `check` (optional) runs on the value at load time, for what the type cannot see, such as
 * `pack => validateContentPack(pack, {registry})`; any problem throws a `JsonShapeError` (named by `label`).
 */
export function fromJson<T>(value: JsonOf<T>, check?: JsonCheck<T>, label?: string): T {
  const typed = value as unknown as T
  if (check) {
    const found = check(typed)
    if (found && found.length) throw new JsonShapeError(found.map(p => typeof p === 'string' ? p : p.path ? `${p.path}: ${p.message}` : p.message), label)
  }
  return typed
}
