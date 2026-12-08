import {useEffect, useState} from 'react'

export interface ProgressiveOptions {
  /** Items rendered at once. Leave out to render every item at once, as a server render must when all of them are wanted in the markup. */
  initial?: number
  /** Items added per frame after that. Default: as many as `initial`. */
  step?: number
  /** Index of an item that must be rendered from the start (a selected or linked row). */
  include?: number
}
/**
 * How many of `total` list items to render now: `initial` at first, then `step` more on every
 * animation frame until all of them are rendered. The render and layout of a long list are
 * then spread over frames instead of blocking one. The first render gives the same count on
 * the server and in the browser, so it hydrates; without `initial` the count is always
 * `total`. A list that grows later is extended the same way, and one that shrinks is clipped.
 * Remount (a new `key`) to start from `initial` again.
 */
export function useProgressiveCount(total: number, options: ProgressiveOptions = {}): number {
  const {initial, include} = options
  const whole = initial === undefined || !(initial >= 0)
  const first = whole ? 0 : Math.floor(initial)
  const step = Math.max(1, Math.floor(options.step !== undefined && options.step >= 1 ? options.step : first || 1))
  const [shown, setShown] = useState(first)
  const needed = include === undefined || !(include >= 0) ? 0 : Math.floor(include) + 1
  const count = whole ? total : Math.min(total, Math.max(shown, needed))
  useEffect(() => {
    if (count >= total) return
    const next = () => setShown(Math.min(total, count + step))
    if (typeof requestAnimationFrame === 'function') {
      const frame = requestAnimationFrame(next)
      return () => cancelAnimationFrame(frame)
    }
    const timer = setTimeout(next, 16)
    return () => clearTimeout(timer)
  }, [count, total, step])
  return count
}
