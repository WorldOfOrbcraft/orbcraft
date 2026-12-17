import {Suspense, type ReactNode} from 'react'
import {Link, NavLink, type LinkMatch} from './Link'
import {cx} from '../model/shared'

/** A link of the header's navigation. */
export interface NavItem {
  to: string
  label: ReactNode
  /** When it is the current page (`aria-current`): see `NavLink`. Default: the path starts with `to` ('/' only for itself). */
  match?: LinkMatch
}

/** The words of the shell, for a page that is not in English. */
export interface ShellLabels {
  /** The skip link. Default 'Skip to content'. */
  skip: string
  /** The name of the navigation. Default 'Main'. */
  navigation: string
  /** What Suspense shows while a route loads (the default `fallback`). Default 'Loading…'. */
  loading: string
}
const DEFAULT_LABELS: ShellLabels = {skip: 'Skip to content', navigation: 'Main', loading: 'Loading…'}

export interface SiteShellProps {
  /** The site's name or mark: a link to `home`. The mark and the words are the site's own. */
  brand: ReactNode
  /** Where the brand leads. Default '/'. */
  home?: string
  /** The header's navigation. */
  nav?: readonly NavItem[]
  /** Keep an empty navigation container while links load. Default false. */
  reserveNav?: boolean
  /** The search of the header (a `SearchBox`). */
  search?: ReactNode
  /** The language switch of the header (a `LanguageToggle`). */
  language?: ReactNode
  /** What else the header holds, after the language switch (a theme switch, a menu). */
  actions?: ReactNode
  /** The footer: the rights, sources and disclaimers of the site, which are its own text. */
  notice?: ReactNode
  /** What shows while a lazy route loads. Default a `role="status"` paragraph with `labels.loading`. */
  fallback?: ReactNode
  /** 'page' (default): a column of text; 'map': the main area is the whole window below the header; 'wide': no column. */
  layout?: 'page' | 'map' | 'wide'
  /** The `id` of the main area, which the skip link leads to. Default 'main'. */
  mainId?: string
  labels?: Partial<ShellLabels>
  className?: string
  children?: ReactNode
}

/**
 * The frame of a site: a skip link, the header (brand, navigation, search, language, actions), the main area, which is a
 * Suspense boundary for lazy routes, and the footer notice. It has no text of its own beyond `labels`, and nothing of any
 * work's look: the layout and a neutral look come from the `oc-shell*` classes and the `--oc-*` tokens (`styles/ui.css`).
 * What each template wrote in `main.tsx`.
 */
export function SiteShell({brand, home = '/', nav, reserveNav = false, search, language, actions, notice, fallback, layout = 'page', mainId = 'main', labels, className, children}: SiteShellProps) {
  const words = {...DEFAULT_LABELS, ...labels}
  return <div className={cx('oc-shell', className)} data-layout={layout}>
    <a className="oc-shell-skip" href={'#' + mainId}>{words.skip}</a>
    <header className="oc-shell-header">
      <Link to={home} className="oc-shell-brand">{brand}</Link>
      {(reserveNav || (nav && nav.length > 0)) && <nav className="oc-shell-nav" aria-label={words.navigation} aria-hidden={!nav?.length || undefined}>
        {nav?.map(item => <NavLink key={item.to} to={item.to} match={item.match}>{item.label}</NavLink>)}
      </nav>}
      {search && <div className="oc-shell-search">{search}</div>}
      {language && <div className="oc-shell-language">{language}</div>}
      {actions && <div className="oc-shell-actions">{actions}</div>}
    </header>
    <main id={mainId} className="oc-shell-main" tabIndex={-1}>
      <Suspense fallback={fallback ?? <p className="oc-shell-loading" role="status">{words.loading}</p>}>{children}</Suspense>
    </main>
    {notice && <footer className="oc-shell-notice">{notice}</footer>}
  </div>
}
