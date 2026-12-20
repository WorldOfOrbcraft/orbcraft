import type {ReactNode} from 'react'
import {Link} from './Link'
import {cx} from '../cx'

/** A step of the trail: a link, or the page itself (no `href`, or `current`). */
export interface Crumb {
  label: ReactNode
  href?: string
  /** This step is the page you are on (`aria-current="page"`). Default: the last step without an `href`. */
  current?: boolean
  /** The `lang` of the label, when it is not the page's. */
  lang?: string
}

export interface BreadcrumbsProps {
  items: readonly Crumb[]
  /** The name of the navigation. Default 'Breadcrumb'. */
  label?: string
  /**
   * The mark between steps. Default '›' drawn by CSS (`--oc-breadcrumb-separator`), not read out. A node given here is
   * drawn in a span hidden from readers.
   */
  separator?: ReactNode
  className?: string
}

/**
 * Where a page sits: a `nav` with an ordered list of links, the last step the page itself (`aria-current="page"`). The
 * separators are not read out. continent, megacity and toril `EntryPage` `.crumbs`, ochre, open-worlds and traveller.
 */
export function Breadcrumbs({items, label = 'Breadcrumb', separator, className}: BreadcrumbsProps) {
  if (!items.length) return null
  const explicit = items.some(item => item.current)
  return <nav className={cx('oc-breadcrumbs', className)} aria-label={label} data-separator={separator === undefined ? undefined : ''}>
    <ol>
      {items.map((item, index) => {
        const current = explicit ? !!item.current : index === items.length - 1 && !item.href
        return <li key={index} lang={item.lang}>
          {index > 0 && separator !== undefined && <span className="oc-breadcrumb-separator" aria-hidden="true">{separator}</span>}
          {item.href && !current ? <Link to={item.href}>{item.label}</Link>
            : item.href ? <Link to={item.href} aria-current="page">{item.label}</Link>
            : <span aria-current={current ? 'page' : undefined}>{item.label}</span>}
        </li>
      })}
    </ol>
  </nav>
}
