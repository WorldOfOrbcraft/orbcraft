import type {CSSProperties, ElementType, ReactNode} from 'react'
import {SR_ONLY} from '../srOnly'

// 0.49 ui: what is read out and not shown. `announce` writes to one live region of the page (made on first use), so a
// status that has no place on the screen ("Link copied", "12 results") is still heard; `VisuallyHidden` is text for
// screen readers only, the clip pattern of `SR_ONLY` as a component.

const regions = new Map<'polite' | 'assertive', HTMLElement>()
let timer: ReturnType<typeof setTimeout> | undefined

/**
 * Reads `message` out through a live region of the page (`polite` waits for the reader to pause, `assertive` does
 * not). The region is a visually hidden element appended to the body once and kept; the same message twice is read
 * twice. Without a browser it does nothing.
 */
export function announce(message: string, politeness: 'polite' | 'assertive' = 'polite'): void {
  if (typeof document !== 'object' || !document.body) return
  let region = regions.get(politeness)
  if (!region || !region.isConnected) {
    region = document.createElement('div')
    region.setAttribute('aria-live', politeness)
    region.setAttribute('aria-atomic', 'true')
    region.setAttribute('role', politeness === 'assertive' ? 'alert' : 'status')
    region.dataset.ocAnnouncer = politeness
    Object.assign(region.style, {position: 'absolute', width: '1px', height: '1px', padding: '0', margin: '-1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: '0'})
    document.body.append(region)
    regions.set(politeness, region)
  }
  const target = region
  // Emptied first, then written on the next task: a reader announces a change, and the same words twice are a change.
  target.textContent = ''
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {target.textContent = message}, 30)
}

export interface VisuallyHiddenProps {
  children?: ReactNode
  /** Default 'span'. */
  as?: ElementType
  id?: string
  style?: CSSProperties
}
/** Text that screen readers read and the page does not show: a label of an icon, the unit of a number. */
export function VisuallyHidden({children, as: Tag = 'span', id, style}: VisuallyHiddenProps) {
  return <Tag id={id} className="oc-sr-only" style={{...SR_ONLY, ...style}}>{children}</Tag>
}
