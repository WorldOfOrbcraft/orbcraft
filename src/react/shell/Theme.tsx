import {useEffect} from 'react'
import {useKeptChoice} from './kept'
import {useMediaQuery} from '../a11y/motion'
import {cx} from '../cx'

// 0.49 ui: the colour theme of a page. The tokens (`styles/tokens.css`) follow the system's light or dark setting and
// `data-oc-theme` on <html> forces one; this is the switch that sets the attribute and keeps the choice.

/** 'system' follows `prefers-color-scheme`; the others force a set of tokens. */
export type ThemeMode = 'light' | 'dark' | 'system'
export const THEME_MODES: readonly ThemeMode[] = ['light', 'dark', 'system']

export interface UseThemeOptions {
  /** `localStorage` key that keeps the choice; none: not kept. */
  storageKey?: string
  /** Where nothing is kept. Default 'system'. */
  initial?: ThemeMode
  /** Write `data-oc-theme` (and `color-scheme`) on <html>. Default true. */
  apply?: boolean
}

/** Sets the theme on an element (default <html>): `data-oc-theme` for light or dark, none for 'system'. */
export function applyTheme(mode: ThemeMode, element: HTMLElement | null = typeof document === 'object' ? document.documentElement : null): void {
  if (!element) return
  if (mode === 'system') element.removeAttribute('data-oc-theme')
  else element.setAttribute('data-oc-theme', mode)
}

/**
 * A script for the page's <head>, before any stylesheet: it sets the kept theme before the first paint, so a page in
 * the dark theme does not flash light while React loads. Inline it (`<script>{themeScript('atlas-theme')}</script>`,
 * or as text in index.html); a page with a strict CSP gives it a hash.
 */
export function themeScript(storageKey: string): string {
  return `try{var t=localStorage.getItem(${JSON.stringify(storageKey)});if(t==='light'||t==='dark')document.documentElement.setAttribute('data-oc-theme',t)}catch(e){}`
}

/**
 * The page's theme: the mode chosen (kept with `storageKey`), and the scheme in effect (`light` or `dark`: the mode,
 * or the system's for 'system'). Writes `data-oc-theme` on <html>. Every component with the same key shares one value.
 */
export function useTheme(options: UseThemeOptions = {}): [mode: ThemeMode, setMode: (next: ThemeMode) => void, scheme: 'light' | 'dark'] {
  const initial = options.initial ?? 'system'
  const [mode, set] = useKeptChoice<ThemeMode>({values: THEME_MODES, storageKey: options.storageKey, store: '\0theme', resolve: () => initial, server: initial})
  const dark = useMediaQuery('(prefers-color-scheme: dark)')
  useEffect(() => {if (options.apply !== false) applyTheme(mode)}, [mode, options.apply])
  return [mode, set, mode === 'system' ? (dark ? 'dark' : 'light') : mode]
}

export interface ThemeToggleLabels {
  light: string
  dark: string
  system: string
  /** The name of the group. Default 'Theme'. */
  group: string
}
const DEFAULT_LABELS: ThemeToggleLabels = {light: 'Light', dark: 'Dark', system: 'System', group: 'Theme'}
const GLYPHS: Record<ThemeMode, string> = {light: '☀', dark: '☾', system: '◐'}

export interface ThemeToggleProps {
  value: ThemeMode
  onChange(next: ThemeMode): void
  /** The modes offered. Default all three; with two (`['light', 'dark']`) it is one button that switches. */
  modes?: readonly ThemeMode[]
  labels?: Partial<ThemeToggleLabels>
  /** Show the glyphs only (the words stay as the buttons' names). Default false. */
  compact?: boolean
  className?: string
}

/**
 * The theme switch of a header: a group of buttons with `aria-pressed` (light, dark, system), or one button for two
 * modes, which is pressed while the second is on. Keep the choice with `useTheme`.
 */
export function ThemeToggle({value, onChange, modes = THEME_MODES, labels, compact = false, className}: ThemeToggleProps) {
  const words = {...DEFAULT_LABELS, ...labels}
  if (modes.length < 2) return null
  const face = (mode: ThemeMode) => <><span className="oc-theme-glyph" aria-hidden="true">{GLYPHS[mode]}</span>{!compact && <span className="oc-theme-word">{words[mode]}</span>}</>
  if (modes.length === 2) {
    const on = value === modes[1]
    return <button type="button" className={cx('oc-theme', className)} data-compact={compact ? '' : undefined} aria-pressed={on}
      aria-label={compact ? words[modes[1]] : undefined} title={compact ? words[modes[1]] : undefined} onClick={() => onChange(on ? modes[0] : modes[1])}>{face(modes[1])}</button>
  }
  return <div role="group" aria-label={words.group} className={cx('oc-theme', className)} data-compact={compact ? '' : undefined}>
    {modes.map(mode => <button key={mode} type="button" aria-pressed={mode === value} aria-label={compact ? words[mode] : undefined} title={compact ? words[mode] : undefined}
      onClick={() => onChange(mode)}>{face(mode)}</button>)}
  </div>
}
