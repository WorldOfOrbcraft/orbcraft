import {useEffect, useMemo} from 'react'
import {useKeptChoice} from './kept'
import {cx} from '../cx'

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

/** The browser's first language the page offers (`navigator.languages`, by the start of the tag), else `fallback`. */
const detected = <L extends string>(options: UseLanguageOptions<L>, fallback: L): L => {
  const ids = options.languages.map(language => language.id) as string[]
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
  const fallback = options.initial ?? options.languages[0].id
  const [language, set] = useKeptChoice<L>({values: options.languages.map(language => language.id), storageKey: options.storageKey, store: '\0language',
    resolve: () => detected(options, fallback), server: fallback})
  useEffect(() => {
    const lang = options.htmlLang === false ? undefined : options.languages.find(option => option.id === language)
    if (lang && typeof document === 'object') document.documentElement.lang = lang.lang ?? lang.id
  }, [language, options.languages, options.htmlLang])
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
