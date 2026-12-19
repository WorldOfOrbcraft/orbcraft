import type {LocalizedText} from '../../content/types'
export {localizedOptional as say} from '../../content/evidence'

/** The languages the built-in labels are written in; a missing language falls back to English. */
export type Lang = keyof LocalizedText

// `say` (a label in a language: the language, else English, else the first text there is) is an internal alias of
// `localizedOptional` of content/evidence (0.23.0), kept so the components read as before.

// 0.35.0: `cx` and `SR_ONLY` have their own modules; the shell, the map controls and the content components import
// them there, and this module re-exports both for the model components and existing imports.
export {cx} from '../cx'
export {SR_ONLY} from '../srOnly'
