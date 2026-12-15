import {createContext, useContext, useMemo, useSyncExternalStore} from 'react'

// A small router (0.27.0, `./react/shell`): the path and query of the page as React state, `navigate` for links, and
// the query as parameters. It was `nav.ts` in ten templates that were byte for byte alike (dune, toril, glorantha, ...).
// Nothing is read at import: a page that renders on a server gives the path in a `LocationProvider`.

const listeners = new Set<() => void>()
const notify = () => {for (const listener of [...listeners]) listener()}
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1 && typeof window === 'object') window.addEventListener('popstate', notify)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && typeof window === 'object') window.removeEventListener('popstate', notify)
  }
}

/** The location a page renders at where there is no `window` (a prerender), or in a test: `path` and `search` ('?q=...'). */
export interface ShellLocation {
  path: string
  search?: string
}
const LocationContext = createContext<ShellLocation | null>(null)
/** Gives the location of a render without a browser: `<LocationProvider value={{path: '/names'}}>`. */
export const LocationProvider = LocationContext.Provider

export interface NavigateOptions {
  /** `history.replaceState` in place of a new entry. Default false. */
  replace?: boolean
  /** Scroll to the top (or to the `#hash` element) after the move. Default true, and false for `replace`. */
  scroll?: boolean
  /** The history entry's state. Default null. */
  state?: unknown
}

/**
 * Moves the page to a URL (a path, a path with a query, or a URL of the same origin) without loading it: the history
 * is written and every `usePath` / `useSearch` is told. Another origin loads the page. The URL the page is at already
 * is left alone (no entry for a click on the link of the page you are on). Where there is no `window` it does nothing.
 */
export function navigate(to: string | URL, options: NavigateOptions = {}): void {
  if (typeof window !== 'object') return
  const next = new URL(String(to), window.location.href)
  if (next.origin !== window.location.origin) {window.location.assign(next.href); return}
  const target = next.pathname + next.search + next.hash
  if (target === window.location.pathname + window.location.search + window.location.hash) return
  if (options.replace) window.history.replaceState(options.state ?? null, '', target)
  else window.history.pushState(options.state ?? null, '', target)
  if (options.scroll ?? !options.replace) {
    const anchor = next.hash.length > 1 ? document.getElementById(decodeURIComponent(next.hash.slice(1))) : null
    if (anchor) anchor.scrollIntoView()
    else window.scrollTo(0, 0)
  }
  notify()
}

/** The path of the page (`/names`), kept as the page moves. */
export function usePath(): string {
  const given = useContext(LocationContext)
  const live = useSyncExternalStore(subscribe, () => window.location.pathname, () => '/')
  return given ? given.path : live
}
/** The query of the page as written (`?q=sol`, or ''), kept as the page moves. */
export function useSearch(): string {
  const given = useContext(LocationContext)
  const live = useSyncExternalStore(subscribe, () => window.location.search, () => '')
  return given ? given.search ?? '' : live
}
/** The query of the page as parameters; a new object only when the query changes. */
export function useSearchParams(): URLSearchParams {
  const search = useSearch()
  return useMemo(() => new URLSearchParams(search), [search])
}

/**
 * Sets parameters of the page's query and leaves the others and the path as they are: a value is written, `null` or
 * `undefined` removes the parameter. By default it replaces the history entry and does not scroll (a filter, a map's
 * focus): the page's router sees it, as it does a link. Give `{replace: false}` for an entry of its own.
 */
export function setSearchParams(update: Readonly<Record<string, string | number | null | undefined>> | ((params: URLSearchParams) => void), options: NavigateOptions = {}): void {
  if (typeof window !== 'object') return
  const url = new URL(window.location.href)
  if (typeof update === 'function') update(url.searchParams)
  else for (const [key, value] of Object.entries(update)) {
    if (value === null || value === undefined) url.searchParams.delete(key)
    else url.searchParams.set(key, String(value))
  }
  navigate(url, {replace: true, scroll: false, ...options})
}
