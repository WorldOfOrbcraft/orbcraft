import {useEffect, useState, useSyncExternalStore, type RefObject} from 'react'
import {MapButton} from './MapButton'

/** The element that goes full screen: a ref, a function that finds it, or the element. */
export type FullscreenTarget = RefObject<HTMLElement | null> | (() => HTMLElement | null) | HTMLElement | null
const find = (target: FullscreenTarget | undefined) => !target ? null : typeof target === 'function' ? target() : 'current' in target ? target.current : target

export interface FullscreenButtonProps {
  /** The map's box: the element that goes full screen. */
  target: FullscreenTarget
  /** Called when the box goes full screen or leaves it, by this button or by Escape. */
  onChange?(active: boolean): void
  /**
   * Where the browser has no Fullscreen API for an element (iPhone Safari): fill the window instead, by setting
   * `data-oc-expanded` on the target (`styles/ui.css` fixes it to the window). Default true; false hides the button there.
   */
  fallback?: boolean
  labels?: {enter: string; exit: string}
  className?: string
}
const DEFAULT_LABELS = {enter: 'Full screen', exit: 'Leave full screen'}
const subscribe = (listener: () => void) => {
  document.addEventListener('fullscreenchange', listener)
  return () => document.removeEventListener('fullscreenchange', listener)
}
/**
 * A toggle that takes a map's box full screen (`requestFullscreen`) and back, `aria-pressed` while it is. The page's
 * Escape key leaves it. Where the browser cannot, the box fills the window (`fallback`). Not shown without a browser.
 */
export function FullscreenButton({target, onChange, fallback = true, labels, className}: FullscreenButtonProps) {
  const words = labels ?? DEFAULT_LABELS
  const native = useSyncExternalStore(subscribe, () => document.fullscreenElement !== null && document.fullscreenElement === find(target), () => false)
  const can = useSyncExternalStore(() => () => {}, () => document.fullscreenEnabled === true, () => false)
  const [expanded, setExpanded] = useState(false)
  const active = native || expanded
  useEffect(() => {onChange?.(active)}, [active]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!expanded) return
    const element = find(target)
    element?.setAttribute('data-oc-expanded', '')
    const escape = (event: KeyboardEvent) => {if (event.key === 'Escape') setExpanded(false)}
    document.addEventListener('keydown', escape)
    return () => {element?.removeAttribute('data-oc-expanded'); document.removeEventListener('keydown', escape)}
  }, [expanded, target])
  if (!can && !fallback) return null
  const toggle = () => {
    const element = find(target)
    if (!element) return
    if (can) {
      if (document.fullscreenElement === element) void document.exitFullscreen()
      else void element.requestFullscreen().catch(() => setExpanded(true))
    } else setExpanded(now => !now)
  }
  return <MapButton label={active ? words.exit : words.enter} pressed={active} className={className} onClick={toggle}>{active ? '⤡' : '⤢'}</MapButton>
}
