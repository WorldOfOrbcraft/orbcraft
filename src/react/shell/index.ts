// `@dajiaohuang/orbcraft/react/shell` (0.27.0): the frame of a site, which ten templates wrote the same way and a dozen
// others wrote alike: a small router (`Link`, `navigate`, `usePath`), the header with its brand, navigation, search and
// language switch (`SiteShell`, `LanguageToggle`, `SearchBox`), and the lists of entries (`EntryCard`, `SearchHits`, `Chips`).
// Each component is its own export, so a site pays for the ones it imports. No text of its own beyond `labels`, no mark
// of any work: the look is `oc-shell*` / `oc-search*` / `oc-entry*` classes over the `--oc-*` tokens (`styles/ui.css`).
export {navigate, usePath, useSearch, useSearchParams, setSearchParams, LocationProvider, type NavigateOptions, type ShellLocation} from './nav'
export {Link, NavLink, isCurrentPath, type LinkProps, type NavLinkProps, type LinkMatch} from './Link'
export {SiteShell, type SiteShellProps, type NavItem, type ShellLabels} from './SiteShell'
export {useLanguage, LanguageToggle, type LanguageOption, type LanguageToggleProps, type LanguageToggleLabels, type UseLanguageOptions} from './Language'
export {SearchBox, SearchHits, type SearchBoxProps, type SearchBoxLabels, type SearchHit, type SearchHitsProps} from './Search'
export {EntryCard, type EntryCardProps} from './EntryCard'
export {Chips, type Chip, type ChipsProps} from './Chips'
// 0.49: the rest of a header and of a page's frame, each its own export (look: `styles/kit.css`): a breadcrumb trail,
// the navigation of a phone, the colour theme kept like the language, a share link, and the page's keyboard shortcuts.
export {Breadcrumbs, type BreadcrumbsProps, type Crumb} from './Breadcrumbs'
export {NavMenu, type NavMenuProps, type NavMenuLabels} from './NavMenu'
export {applyTheme, THEME_MODES, themeScript, ThemeToggle, useTheme, type ThemeMode, type ThemeToggleLabels, type ThemeToggleProps, type UseThemeOptions} from './Theme'
export {ShareButton, shareLink, type ShareButtonProps, type ShareData, type ShareLabels, type ShareOutcome} from './Share'
export {KeyboardShortcuts, type KeyboardShortcutsLabels, type KeyboardShortcutsProps} from './Shortcuts'
