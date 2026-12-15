import type {AnchorHTMLAttributes, MouseEvent} from 'react'
import {navigate, usePath} from './nav'
import {cx} from '../model/shared'

/** How a link decides that it is the page you are on: the path is `to`, starts with it, or a function says so. */
export type LinkMatch = 'exact' | 'prefix' | ((path: string) => boolean)

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: string
  /** Replace the history entry in place of adding one. */
  replace?: boolean
  /** Scroll to the top after the move. Default true (false for `replace`). */
  scroll?: boolean
}

/** An address that is not of this page's own site: a scheme (`https:`, `mailto:`) or `//host`. */
const OUTSIDE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i

/**
 * An anchor that moves the page with `navigate` (no load) on a plain click, and leaves a click with a modifier key, a
 * middle click, a link that opens elsewhere (`target`, `download`) and an address outside the site to the browser.
 */
export function Link({to, replace, scroll, children, onClick, target, download, ...rest}: LinkProps) {
  const handle = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    if ((target && target !== '_self') || download !== undefined || OUTSIDE.test(to)) return
    event.preventDefault()
    navigate(to, {replace, scroll})
  }
  return <a {...rest} href={to} target={target} download={download} onClick={handle}>{children}</a>
}

export interface NavLinkProps extends LinkProps {
  /** Default 'prefix' for a path other than '/', 'exact' for '/'. */
  match?: LinkMatch
  /** Class added while the link is the page (`aria-current="page"` and `data-active` are set too). */
  activeClassName?: string
}
/** The path with its trailing slashes taken off ('/' stays). */
const clean = (path: string) => path.length > 1 ? path.replace(/\/+$/, '') || '/' : path

/** Whether the page at `path` is the one a link to `to` names. */
export function isCurrentPath(path: string, to: string, match?: LinkMatch): boolean {
  if (typeof match === 'function') return match(path)
  const here = clean(path), there = clean(to.split(/[?#]/)[0])
  if ((match ?? (there === '/' ? 'exact' : 'prefix')) === 'exact') return here === there
  return here === there || here.startsWith(there + '/')
}

/** A `Link` that knows when it is the page you are on: `aria-current="page"`, `data-active`, `activeClassName`. */
export function NavLink({match, activeClassName, className, ...rest}: NavLinkProps) {
  const current = isCurrentPath(usePath(), rest.to, match)
  return <Link {...rest} className={cx(className, current && activeClassName) || undefined} aria-current={current ? 'page' : undefined} data-active={current ? '' : undefined} />
}
