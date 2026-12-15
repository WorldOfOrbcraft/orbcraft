import type {ButtonHTMLAttributes, KeyboardEvent, ReactNode} from 'react'
import {cx} from '../model/shared'
import {focusables} from './focus'

export interface MapButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'aria-pressed' | 'aria-expanded' | 'aria-controls'> {
  /** What the button is called (the icon or glyph has no text): the accessible name, and the tooltip. */
  label: string
  /** A toggle: `aria-pressed`. */
  pressed?: boolean
  /** A button that opens something (a panel, a drawer): `aria-expanded`, and `controls` is that thing's `id`. */
  expanded?: boolean
  controls?: string
  children?: ReactNode
}
/** A button of a map's tools: 44 px square at least (`--oc-tap`), named by `label`, with `aria-pressed` or `aria-expanded` when it toggles. */
export function MapButton({label, pressed, expanded, controls, className, children, type = 'button', ...rest}: MapButtonProps) {
  return <button {...rest} type={type} className={cx('oc-map-button', className)} aria-label={label} title={rest.title ?? label}
    aria-pressed={pressed} aria-expanded={expanded} aria-controls={controls}>{children}</button>
}

export interface MapToolbarProps {
  /** The name of the toolbar. Default 'Map tools'. */
  label?: string
  /** Default 'vertical' (zoom buttons); the arrow keys of the direction move between the buttons. */
  orientation?: 'vertical' | 'horizontal'
  /** Where it floats on its map (the map's box must be `position: relative`); 'static': in the flow. Default 'static'. */
  position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'static'
  className?: string
  children?: ReactNode
}
/**
 * A group of the tools of a map (`role="toolbar"`): its buttons are reached by Tab and by the arrow keys of its
 * direction, Home and End. A `ZoomControls`, a `FullscreenButton` and the site's own `MapButton`s go in it.
 */
export function MapToolbar({label = 'Map tools', orientation = 'vertical', position = 'static', className, children}: MapToolbarProps) {
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight', before = orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft'
    if (event.key !== next && event.key !== before && event.key !== 'Home' && event.key !== 'End') return
    const items = focusables(event.currentTarget)
    if (items.length < 2) return
    const at = items.indexOf(document.activeElement as HTMLElement)
    const to = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (at + (event.key === next ? 1 : -1) + items.length) % items.length
    event.preventDefault()
    items[to].focus()
  }
  return <div role="toolbar" aria-label={label} aria-orientation={orientation} className={cx('oc-map-toolbar', className)} data-position={position} onKeyDown={keys}>{children}</div>
}
