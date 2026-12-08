import {useEffect, useMemo, useRef, useState} from 'react'
import {debounce, type Debounced} from '../data/timing'

/** `value` once it has stayed unchanged for `waitMs` (e.g. a search box). */
export function useDebouncedValue<T>(value: T, waitMs: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    if (Object.is(value, settled)) return
    const timer = setTimeout(() => setSettled(value), waitMs)
    return () => clearTimeout(timer)
  }, [value, waitMs, settled])
  return settled
}

/** A stable debounced callback that always calls the latest `fn`; pending calls are
 * dropped on unmount. */
export function useDebouncedCallback<A extends readonly unknown[]>(fn: (...args: A) => void, waitMs: number, options: {maxWaitMs?: number} = {}): Debounced<A> {
  const latest = useRef(fn)
  latest.current = fn
  const debounced = useMemo(() => debounce<A>((...args) => latest.current(...args), waitMs, options),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [waitMs, options.maxWaitMs])
  useEffect(() => () => debounced.cancel(), [debounced])
  return debounced
}

export {useProgressiveCount, type ProgressiveOptions} from './progressive'
