// The undo of a registration (0.48): every registry of docs/guides/extending.md that adds or replaces an entry by name
// gives back a function that takes its own entry out again. Shared here so that the registries undo alike.

/**
 * Sets `key` to `value` in `table` and returns the undo: it puts back what the call replaced (a built-in, or an earlier
 * registration), or removes the key when there was none. The undo acts only while the entry is still this call's own:
 * after a later registration of the same key it does nothing, so undoing in any order never removes another's entry.
 * Calling it twice is harmless.
 */
export function setUndoably<K, V>(table: Map<K, V>, key: K, value: V): () => void {
  const had = table.has(key), before = table.get(key)
  table.set(key, value)
  return () => {
    if (table.get(key) !== value) return
    if (had) table.set(key, before as V)
    else table.delete(key)
  }
}

/**
 * Takes the registered entry of `key` out of `table` (0.48, for the registries whose register function returns the stored
 * value): the built-in it replaced comes back, and a built-in itself stays. True when an entry was taken out.
 */
export function unregisterEntry<K, V>(table: Map<K, V>, key: K, builtIn: V | undefined): boolean {
  const current = table.get(key)
  if (current === undefined || current === builtIn) return false
  if (builtIn === undefined) table.delete(key)
  else table.set(key, builtIn)
  return true
}
