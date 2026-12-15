import type {StellarisClassId} from './catalog'
import {names, stellarisLocales} from './localisation-data'

export {stellarisLocales, stellarisNameSource} from './localisation-data'
export type StellarisLocale = keyof typeof stellarisLocales

/** Fall back to the English name, then to the stable game key. */
export function stellarisDisplayName(id: StellarisClassId, locale: StellarisLocale = 'en'): string {
  return names[locale]?.[id] ?? names.en[id] ?? id
}
