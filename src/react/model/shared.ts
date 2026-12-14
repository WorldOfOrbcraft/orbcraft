import type {CSSProperties} from 'react'
import type {LocalizedText} from '../../content/types'
export {localizedOptional as say} from '../../content/evidence'

/** The languages the built-in labels are written in; a missing language falls back to English. */
export type Lang = keyof LocalizedText

/** Text that is read out by screen readers and not shown (the usual clip pattern). */
export const SR_ONLY: CSSProperties = {position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0}

// `say` (a label in a language: the language, else English, else the first text there is) is an internal alias of
// `localizedOptional` of content/evidence (0.23.0), kept so the components read as before.

/** Class names joined, without empty parts. */
export const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ')
