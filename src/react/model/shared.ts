import type {CSSProperties} from 'react'
import type {LocalizedText} from '../../content/types'

/** The languages the built-in labels are written in; a missing language falls back to English. */
export type Lang = keyof LocalizedText

/** Text that is read out by screen readers and not shown (the usual clip pattern). */
export const SR_ONLY: CSSProperties = {position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0}

/** A label in a language: the language, else English, else the first text there is. */
export function say(text: LocalizedText | undefined, language: Lang): string | undefined {
  if (!text) return undefined
  return text[language] ?? text.en ?? Object.values(text).find(value => typeof value === 'string' && value !== '')
}

/** Class names joined, without empty parts. */
export const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ')
