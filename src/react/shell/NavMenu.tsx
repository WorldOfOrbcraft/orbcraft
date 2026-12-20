import {useEffect, useId, useRef, useState, type ReactNode} from 'react'
import {useFocusTrap} from '../a11y/focus'
import {useMediaQuery} from '../a11y/motion'
import {NavLink} from './Link'
import {usePath} from './nav'
import type {NavItem} from './SiteShell'
import {cx} from '../cx'

export interface NavMenuLabels {
  /** The button that opens the menu. Default 'Menu'. */
  open: string
  /** The close button. Default 'Close menu'. */
  close: string
  /** The name of the navigation inside. Default 'Main'. */
  navigation: string
}
const DEFAULT_LABELS: NavMenuLabels = {open: 'Menu', close: 'Close menu', navigation: 'Main'}

export interface NavMenuProps {
  /** The links: the same list as the header's `nav`. */
  items: readonly NavItem[]
  /** More of the header for the panel: the search, the language and theme switches. */
  children?: ReactNode
  /**
   * The width below which the header's links give way to this menu. It must match the stylesheet's (`kit.css` uses
   * 40rem); above it the menu closes. Default '(max-width: 40rem)'.
   */
  query?: string
  /** Which edge the panel comes from. Default 'start'. */
  side?: 'start' | 'end'
  labels?: Partial<NavMenuLabels>
  className?: string
}

/**
 * The header's navigation on a phone: a button (`aria-expanded`) that opens a modal panel with the links and what else
 * the header holds, the focus kept inside, Escape and a link closing it, the focus back on the button. Put it in
 * `SiteShell`'s `menu`; the shell then hides its row of links under the same width. homo `.menu-button`, solar
 * `AppShell`'s "more" menu, evo's mobile panels.
 */
export function NavMenu({items, children, query = '(max-width: 40rem)', side = 'start', labels, className}: NavMenuProps) {
  const words = {...DEFAULT_LABELS, ...labels}, id = useId()
  const [open, setOpen] = useState(false)
  const narrow = useMediaQuery(query, true)
  const panel = useRef<HTMLDivElement>(null)
  const path = usePath()
  // A move of the page (a link of the panel) and a window grown past the width close the menu.
  const first = useRef(true)
  useEffect(() => {if (first.current) {first.current = false; return} setOpen(false)}, [path])
  useEffect(() => {if (!narrow) setOpen(false)}, [narrow])
  useFocusTrap(panel, {active: open, onEscape: () => setOpen(false)})
  return <div className={cx('oc-nav-menu', className)} data-open={open ? '' : undefined}>
    <button type="button" className="oc-nav-menu-button" aria-expanded={open} aria-controls={`${id}-panel`} onClick={() => setOpen(true)}>
      <span className="oc-nav-menu-icon" aria-hidden="true" /><span className="oc-nav-menu-word">{words.open}</span>
    </button>
    {open && <div className="oc-nav-menu-backdrop" aria-hidden="true" onClick={() => setOpen(false)} />}
    <div ref={panel} id={`${id}-panel`} className="oc-nav-menu-panel" data-side={side} role="dialog" aria-modal="true" aria-label={words.open} tabIndex={-1} hidden={!open}>
      {open && <>
        <div className="oc-nav-menu-head">
          <button type="button" className="oc-nav-menu-close" aria-label={words.close} title={words.close} onClick={() => setOpen(false)}><span aria-hidden="true">×</span></button>
        </div>
        <nav aria-label={words.navigation} className="oc-nav-menu-links">
          {items.map(item => <NavLink key={item.to} to={item.to} match={item.match} onClick={() => setOpen(false)}>{item.label}</NavLink>)}
        </nav>
        {children && <div className="oc-nav-menu-extra">{children}</div>}
      </>}
    </div>
  </div>
}
