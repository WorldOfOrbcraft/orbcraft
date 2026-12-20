import {useId, useState, type ReactNode} from 'react'
import {cx} from '../cx'

export interface DisclosureProps {
  /** The button's words. */
  summary: ReactNode
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?(open: boolean): void
  /** Keep the content in the page while closed (hidden). Default true, so find-in-page and anchors reach it. */
  keepMounted?: boolean
  className?: string
  children?: ReactNode
}

/**
 * A button that shows and hides a part of the page (`aria-expanded`, `aria-controls`): a panel of settings, more
 * options, a long note. Use `<details>` where its look is wanted; this is for a button that must look like the
 * page's buttons. hyborian and lovecraft `MapPage` `.more` settings, homo's settings and layers panels.
 */
export function Disclosure({summary, open, defaultOpen = false, onOpenChange, keepMounted = true, className, children}: DisclosureProps) {
  const id = useId()
  const [inner, setInner] = useState(defaultOpen)
  const shown = open ?? inner
  return <div className={cx('oc-disclosure', className)} data-open={shown ? '' : undefined}>
    <button type="button" className="oc-disclosure-button" aria-expanded={shown} aria-controls={`${id}-content`} onClick={() => {setInner(!shown); onOpenChange?.(!shown)}}>
      <span className="oc-disclosure-marker" aria-hidden="true" />{summary}
    </button>
    {(shown || keepMounted) && <div id={`${id}-content`} className="oc-disclosure-content" hidden={!shown}>{children}</div>}
  </div>
}
