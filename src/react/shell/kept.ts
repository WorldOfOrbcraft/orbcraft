import {useCallback, useSyncExternalStore} from 'react'

// 0.49 ui: a choice of the page kept in `localStorage` and shared by every component that reads the same key: the
// language (`useLanguage`, 0.27.0, whose store this was) and the colour theme (`useTheme`).

interface Store {
  value: string | undefined
  listeners: Set<() => void>
}
const stores = new Map<string, Store>()
const storeFor = (key: string) => {
  let store = stores.get(key)
  if (!store) stores.set(key, store = {value: undefined, listeners: new Set()})
  return store
}

/** The value kept under `key`, or null (no storage, nothing kept, storage refused). */
export const keptValue = (key: string | undefined): string | null => {
  try {return key ? localStorage.getItem(key) : null} catch {return null}
}

export interface KeptChoiceOptions<V extends string> {
  /** The values allowed; anything else read back is ignored. */
  values: readonly V[]
  /** `localStorage` key; none: the choice lives for the page only, shared by `store`. */
  storageKey?: string
  /** The store of a choice that is not kept (a name of its own per kind of choice). */
  store: string
  /** The value where nothing is kept: called on the first read in a browser. */
  resolve(): V
  /** The value of a render without a browser, and of the first render of a page that hydrates. */
  server: V
}

/**
 * A choice of the page as React state: read from storage (else `resolve`), written back on change, told to every
 * component with the same key, and to other tabs through the `storage` event.
 */
export function useKeptChoice<V extends string>(options: KeptChoiceOptions<V>): [value: V, set: (next: V) => void] {
  const key = options.storageKey ?? options.store
  const store = storeFor(key)
  const subscribe = useCallback((listener: () => void) => {
    store.listeners.add(listener)
    const onStorage = (event: StorageEvent) => {if (event.key === options.storageKey) {store.value = undefined; listener()}}
    if (typeof window === 'object') window.addEventListener('storage', onStorage)
    return () => {
      store.listeners.delete(listener)
      if (typeof window === 'object') window.removeEventListener('storage', onStorage)
    }
  }, [store, options.storageKey])
  const value = useSyncExternalStore(subscribe, () => {
    if (store.value === undefined || !(options.values as readonly string[]).includes(store.value)) {
      const saved = keptValue(options.storageKey)
      store.value = saved && (options.values as readonly string[]).includes(saved) ? saved : options.resolve()
    }
    return store.value as V
  }, () => options.server)
  const set = useCallback((next: V) => {
    store.value = next
    try {if (options.storageKey) localStorage.setItem(options.storageKey, next)} catch { /* storage unavailable */ }
    for (const listener of [...store.listeners]) listener()
  }, [store, options.storageKey])
  return [value, set]
}
