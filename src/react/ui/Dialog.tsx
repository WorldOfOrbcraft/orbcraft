import {useEffect, useId, useRef, type ReactNode} from 'react'
import {trapTabKey} from '../a11y/focus'
import {cx} from '../cx'

export interface DialogProps {
  open: boolean
  /** Called for the close button, Escape and (with `dismissible`) a click on the backdrop. */
  onClose(): void
  /** The heading; it names the dialog. Without it give `label`. */
  title?: ReactNode
  /** The name when there is no visible `title`. */
  label?: string
  /** A line under the title that describes the dialog (`aria-describedby`). */
  description?: ReactNode
  /** The heading's level. Default 2. */
  headingLevel?: 2 | 3 | 4
  /** The close button's name. Default 'Close'. Null: no close button (the body has its own). */
  closeLabel?: string | null
  /** A click on the backdrop closes. Default true. */
  dismissible?: boolean
  /** Buttons at the foot. */
  footer?: ReactNode
  /** What takes the focus on open: a selector inside the dialog. Default the first `[autofocus]`, else the dialog's first control. */
  initialFocus?: string
  /** 'center' (default) or a sheet from the bottom on narrow screens ('sheet'). */
  placement?: 'center' | 'sheet'
  className?: string
  children?: ReactNode
}

/**
 * A modal dialog on the browser's own `<dialog>` (`showModal`): the page behind is inert and the focus stays inside,
 * Escape closes, the focus returns to where it was. A title or `label` names it. Rendered without a browser it is a
 * closed `<dialog>`. solar's CommandPalette and FirstRunGuide, evo's GlobalSearch overlay.
 */
export function Dialog({open, onClose, title, label, description, headingLevel = 2, closeLabel = 'Close', dismissible = true, footer, initialFocus, placement = 'center', className, children}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null), before = useRef<HTMLElement | null>(null), id = useId()
  const latest = useRef(onClose)
  latest.current = onClose
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      before.current = document.activeElement as HTMLElement | null
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
      const target = (initialFocus && dialog.querySelector<HTMLElement>(initialFocus)) || dialog.querySelector<HTMLElement>('[autofocus], [data-autofocus]')
      target?.focus()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open, initialFocus])
  useEffect(() => {
    if (open) return
    const back = before.current
    before.current = null
    if (back && back.isConnected && document.activeElement !== back) back.focus({preventScroll: true})
  }, [open])
  useEffect(() => () => {
    // Unmounted while open: the browser closes it; give the focus back.
    const back = before.current
    if (back && back.isConnected) back.focus({preventScroll: true})
  }, [])
  const Heading = `h${headingLevel}` as 'h2'
  return <dialog ref={ref} className={cx('oc-dialog', className)} data-placement={placement}
    aria-labelledby={title ? `${id}-title` : undefined} aria-label={title ? undefined : label} aria-describedby={description ? `${id}-description` : undefined}
    // Escape: the browser fires `cancel`; the page decides (it may keep the dialog open by not changing `open`).
    onCancel={event => {event.preventDefault(); latest.current()}}
    // Chromium lets Tab leave a modal dialog for the browser's own controls; keep it in the dialog.
    onKeyDown={event => trapTabKey(event, event.currentTarget)}
    onClick={event => {
      if (!dismissible || event.target !== event.currentTarget) return
      const box = event.currentTarget.getBoundingClientRect()
      const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom
      if (!inside) latest.current()
    }}>
    {open && <div className="oc-dialog-frame">
      {(title || closeLabel !== null) && <header className="oc-dialog-header">
        {title && <Heading id={`${id}-title`} className="oc-dialog-title">{title}</Heading>}
        {closeLabel !== null && <button type="button" className="oc-dialog-close" aria-label={closeLabel} title={closeLabel} onClick={() => latest.current()}><span aria-hidden="true">×</span></button>}
      </header>}
      {description && <p id={`${id}-description`} className="oc-dialog-description">{description}</p>}
      <div className="oc-dialog-body">{children}</div>
      {footer && <footer className="oc-dialog-footer">{footer}</footer>}
    </div>}
  </dialog>
}
