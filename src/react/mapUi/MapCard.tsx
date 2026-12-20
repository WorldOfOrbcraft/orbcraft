import {useEffect, useId, useRef, type KeyboardEvent, type ReactNode} from 'react'
import {MapPopup} from '../MapPopup'
import type {OverlayOptions} from '../../overlays/layout'
import type {Pixel, Viewport} from '../../core/types'
import {cx} from '../cx'
import {MapButton} from './MapButton'
import {trapTabKey} from '../a11y/focus'

export interface MapCardProps {
  title?: ReactNode
  /** The heading's level, 2 to 6. Default 3. */
  headingLevel?: 2 | 3 | 4 | 5 | 6
  /** Shows a close button (and answers Escape from inside the card). */
  onClose?(): void
  /** The name of the close button. Default 'Close'. */
  closeLabel?: string
  /**
   * 0.28.0: the close button floats in the card's corner (`data-floating-close` on the card, `oc-map-card-close-floating` on
   * the button, the first child) instead of sitting in a header row; no header is drawn without a `title`, so a body with
   * a heading of its own (a `NameCard`) starts at the top. With a `title` the header holds the title alone. Needs
   * `onClose`; default false (the close button is in the header row, as before).
   */
  floatingClose?: boolean
  /**
   * In the flow of the page instead of floating over the map: under a phone-wide map the card lies below it
   * (the templates' `.map-card.static`).
   */
  static?: boolean
  /**
   * A card at a point of the map: with the map's `viewport`, it is placed by `MapPopup` beside the pixel `anchor`
   * (kept inside the map; `options` as `placeMapOverlay` takes them) and has `data-placement`.
   */
  anchor?: Pixel
  viewport?: Viewport
  options?: OverlayOptions
  /** Where an unanchored card floats on its map (the map's box is `position: relative`). Default 'bottom-left'. */
  position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  id?: string
  /** 0.49: the card's name for screen readers when it has no `title` (a card at a point is a dialog, which needs one). */
  label?: string
  className?: string
  children?: ReactNode
  footer?: ReactNode
}
/**
 * A closable card over a map: a title, a close button, the body the site fills (an entry, a place's name and
 * citations), a footer. At a point it is a `MapPopup`; otherwise it floats at a corner, or lies in the flow (`static`).
 * Not a modal: it does not take the focus; Escape inside it closes. The `.map-card` of ten templates, `FeatureCard`,
 * `.entity-card` and `.glass-panel`.
 */
export function MapCard({title, headingLevel = 3, onClose, closeLabel = 'Close', floatingClose, static: inFlow, anchor, viewport, options, position = 'bottom-left', id, label, className, children, footer}: MapCardProps) {
  const heading = useId(), Heading = `h${headingLevel}` as 'h3'
  const keys = (event: KeyboardEvent<HTMLElement>) => {if (event.key === 'Escape' && onClose) {event.stopPropagation(); onClose()}}
  const floating = Boolean(floatingClose && onClose)
  const body = <>
    {floating && <MapButton label={closeLabel} className="oc-map-card-close oc-map-card-close-floating" onClick={onClose}>×</MapButton>}
    {(title || (onClose && !floating)) && <header className="oc-map-card-header">
      {title && <Heading id={heading} className="oc-map-card-title">{title}</Heading>}
      {onClose && !floating && <MapButton label={closeLabel} className="oc-map-card-close" onClick={onClose}>×</MapButton>}
    </header>}
    <div className="oc-map-card-body">{children}</div>
    {footer && <footer className="oc-map-card-footer">{footer}</footer>}
  </>
  const common = {id, className: cx('oc-map-card', className), 'aria-labelledby': title ? heading : undefined, 'aria-label': title ? undefined : label, onKeyDown: keys, 'data-static': inFlow ? '' : undefined, 'data-floating-close': floating ? '' : undefined, 'data-position': anchor ? 'anchored' : position}
  if (anchor && viewport && !inFlow) return <MapPopup {...common} role="dialog" anchor={anchor} viewport={viewport} options={options}>{body}</MapPopup>
  return <section {...common}>{body}</section>
}

export interface DrawerProps {
  open: boolean
  onClose(): void
  title?: ReactNode
  /** Which edge it slides from: 'end' (right in a left-to-right page, default), 'start' or 'bottom'. */
  side?: 'start' | 'end' | 'bottom'
  /**
   * True: a dialog over the page with a backdrop, the focus kept inside it and restored on close. False (default): a
   * panel beside the map that leaves the page usable (the detail panels of arda, azeroth, warhammer, homo and evo).
   */
  modal?: boolean
  /** The `id` the opening button names in `aria-controls` (a `MapButton` with `expanded`). */
  id: string
  closeLabel?: string
  /** 0.49: the panel's name for screen readers when it has no `title` (a region or dialog without a name is not announced). */
  label?: string
  className?: string
  children?: ReactNode
}
/**
 * A side panel that opens and closes: it stays in the page, `hidden` while closed (so `aria-controls` finds it), and
 * holds its children only while open. Escape closes it from inside; closing returns the focus to where it was.
 */
export function Drawer({open, onClose, title, side = 'end', modal, id, closeLabel = 'Close', label, className, children}: DrawerProps) {
  const ref = useRef<HTMLElement>(null), before = useRef<Element | null>(null), heading = useId()
  useEffect(() => {
    if (!open) return
    before.current = document.activeElement
    ref.current?.focus()
    return () => {
      const back = before.current as HTMLElement | null
      before.current = null
      if (back && typeof back.focus === 'function' && back.isConnected) back.focus()
    }
  }, [open])
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {event.stopPropagation(); onClose(); return}
    if (modal && ref.current) trapTabKey(event, ref.current)
  }
  return <>
    {modal && open && <div className="oc-drawer-backdrop" onClick={onClose} aria-hidden="true" />}
    <aside ref={ref} id={id} hidden={!open} tabIndex={-1} className={cx('oc-drawer', className)} data-side={side} data-modal={modal ? '' : undefined}
      role={modal ? 'dialog' : 'region'} aria-modal={modal ? true : undefined} aria-labelledby={title ? heading : undefined} aria-label={title ? undefined : label} onKeyDown={keys}>
      {open && <>
        <header className="oc-drawer-header">
          {title && <h2 id={heading} className="oc-drawer-title">{title}</h2>}
          <MapButton label={closeLabel} className="oc-drawer-close" onClick={onClose}>×</MapButton>
        </header>
        <div className="oc-drawer-body">{children}</div>
      </>}
    </aside>
  </>
}
