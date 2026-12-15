import {useCallback, useEffect, useMemo, useSyncExternalStore} from 'react'
import {cx} from '../model/shared'

/** A language a page offers. */
export interface LanguageOption<L extends string = string> {
  id: L
  /** What the button shows: 'EN', '中文'. */
  label: string
  /** What is read out for it ('English'); default `label`. */
  name?: string
  /** The `lang` attribute of the label and of the page in this language; default `id`. */
  lang?: string
}

export interface UseLanguageOptions<L extends string> {
  languages: readonly LanguageOption<L>[]
  /** `localStorage` key that keeps the choice; none: not kept. */
  storageKey?: string
  /** The language where nothing is chosen, kept or told by the browser, and the one a render without a browser has. Default the first of `languages`. */
  initial?: L
  /** Take the first of the browser's languages (`navigator.languages`, by the start of the tag: 'zh-Hans' is 'zh') that the page offers, when none is kept. Default true. */
  detect?: boolean
  /** Write the language to `<html lang>` (the option's `lang`). Default true. */
  htmlLang?: boolean
}

interface Store {
  value: string | undefined
  listeners: Set<() => void>
}
const stores = new Map<string, Store>()
const storeFor = (key: string) => {
  let store = stores.get(key)
  if (!store) stores.set(key, store = {value: undefined, listeners: new Set()})
  return store
}
const kept = (key: string | undefined): string | null => {
  try {return key ? localStorage.getItem(key) : null} catch {return null}
}
/** The kept language, else the browser's, else `fallback`. */
const resolve = <L extends string>(options: UseLanguageOptions<L>, fallback: L): L => {
  const ids = options.languages.map(language => language.id) as string[]
  const saved = kept(options.storageKey)
  if (saved && ids.includes(saved)) return saved as L
  if (options.detect !== false && typeof navigator === 'object') {
    for (const tag of navigator.languages?.length ? navigator.languages : [navigator.language]) {
      const found = ids.find(id => tag?.toLowerCase().startsWith(id.toLowerCase()))
      if (found) return found as L
    }
  }
  return fallback
}

/**
 * The language of a page, kept (when `storageKey` is given) and told to `<html lang>`: what each template wrote as
 * `initialLang` and an effect. A render without a browser, and the first render of a page that hydrates, have `initial`;
 * the kept or detected language follows at once. Every component that uses the same `storageKey` shares one value.
 */
export function useLanguage<L extends string>(options: UseLanguageOptions<L>): [language: L, setLanguage: (next: L) => void] {
  const fallback = options.initial ?? options.languages[0].id, key = options.storageKey ?? '\0language'
  const store = storeFor(key)
  const latest = options
  const subscribe = useCallback((listener: () => void) => {
    store.listeners.add(listener)
    const onStorage = (event: StorageEvent) => {if (event.key === options.storageKey) {store.value = undefined; listener()}}
    if (typeof window === 'object') window.addEventListener('storage', onStorage)
    return () => {
      store.listeners.delete(listener)
      if (typeof window === 'object') window.removeEventListener('storage', onStorage)
    }
  }, [store, options.storageKey])
  const language = useSyncExternalStore(subscribe, () => {
    if (store.value === undefined || !options.languages.some(language => language.id === store.value)) store.value = resolve(latest, fallback)
    return store.value as L
  }, () => fallback)
  useEffect(() => {
    const lang = options.htmlLang === false ? undefined : options.languages.find(option => option.id === language)
    if (lang && typeof document === 'object') document.documentElement.lang = lang.lang ?? lang.id
  }, [language, options.languages, options.htmlLang])
  const set = useCallback((next: L) => {
    store.value = next
    try {if (options.storageKey) localStorage.setItem(options.storageKey, next)} catch { /* storage unavailable */ }
    for (const listener of [...store.listeners]) listener()
  }, [store, options.storageKey])
  return [language, set]
}

export interface LanguageToggleLabels<L extends string> {
  /** The name the switch button has, for the language it switches to. Default `Switch language: <name>`. */
  switchTo?(language: LanguageOption<L>): string
  /** The name of the group of buttons of three or more languages. Default `Language`. */
  group?: string
}
export interface LanguageToggleProps<L extends string> {
  languages: readonly LanguageOption<L>[]
  value: L
  onChange(next: L): void
  labels?: LanguageToggleLabels<L>
  className?: string
}
/**
 * The language switch of a page's header: with two languages one button that shows the other; with more, a group of
 * buttons with `aria-pressed`. Each label has its `lang`. Keep the choice with `useLanguage`.
 */
export function LanguageToggle<L extends string>({languages, value, onChange, labels, className}: LanguageToggleProps<L>) {
  const next = useMemo(() => languages.find(language => language.id !== value), [languages, value])
  if (languages.length < 2) return null
  if (languages.length === 2 && next) {
    const name = next.name ?? next.label
    return <button type="button" className={cx('oc-language', className)} onClick={() => onChange(next.id)}
      aria-label={labels?.switchTo ? labels.switchTo(next) : `Switch language: ${name}`} lang={next.lang ?? next.id}>{next.label}</button>
  }
  return <div role="group" className={cx('oc-language', className)} aria-label={labels?.group ?? 'Language'}>
    {languages.map(language => <button key={language.id} type="button" aria-pressed={language.id === value} aria-label={language.name} lang={language.lang ?? language.id}
      onClick={() => onChange(language.id)}>{language.label}</button>)}
  </div>
}
