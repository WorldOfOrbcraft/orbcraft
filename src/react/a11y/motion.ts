import {useCallback, useSyncExternalStore} from 'react'

// 0.49 ui: media queries as React state. The reduced-motion preference decides whether a component animates (a
// drawer's slide, the time slider's playback, a camera flight); CSS does the same with `prefers-reduced-motion`.

/** Whether a media query matches now; false without a browser. */
export function matchesMedia(query: string): boolean {
  return typeof window === 'object' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches
}

/**
 * Whether a media query matches, kept as it changes (`'(max-width: 40rem)'`, `'(pointer: coarse)'`). A render without
 * a browser, and the first render of a page that hydrates, have `serverValue` (default false).
 */
export function useMediaQuery(query: string, serverValue = false): boolean {
  const subscribe = useCallback((listener: () => void) => {
    if (typeof window !== 'object' || typeof window.matchMedia !== 'function') return () => {}
    const list = window.matchMedia(query)
    list.addEventListener('change', listener)
    return () => list.removeEventListener('change', listener)
  }, [query])
  return useSyncExternalStore(subscribe, () => matchesMedia(query), () => serverValue)
}

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'
/** Whether the reader asked for less motion (the system setting); without a browser, false. */
export const prefersReducedMotion = (): boolean => matchesMedia(REDUCED_MOTION_QUERY)
/** `prefers-reduced-motion: reduce`, kept as the setting changes. */
export const usePrefersReducedMotion = (): boolean => useMediaQuery(REDUCED_MOTION_QUERY)
