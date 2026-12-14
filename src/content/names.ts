import type {ContentEntity, LocalizedText, NameRecord, NameStanding} from './types'

/** Name standings, the best attested first. */
export const NAME_STANDINGS: readonly NameStanding[] = ['original', 'official', 'published', 'customary', 'editorial']
/**
 * How each standing reads (0.23.0, docs/interact-0230.md): the one table `NameList` (`nameStandingLabels`) and
 * `NameCard` (`nameCardLabels.standing`) show; both names are this object. Pages pass their own words through the
 * components' `labels` rather than changing it.
 */
export const NAME_STANDING_LABELS: Record<NameStanding, LocalizedText> = {
  original: {en: 'Original', zh: '原名'},
  official: {en: 'Official translation', zh: '官方译名'},
  published: {en: 'Published translation', zh: '出版译名'},
  customary: {en: 'Customary', zh: '通行译名'},
  editorial: {en: 'Coined by this site', zh: '本站自拟'},
}
const RANK = new Map<string, number>(NAME_STANDINGS.map((standing, i) => [standing, i]))
/** A BCP 47 tag as far as its shape goes: `en`, `zh-Hans`, `zh-Hant-TW`, `x-fan`. */
export const LANGUAGE_TAG = /^[A-Za-z]{1,8}(-[A-Za-z0-9]{1,8})*$/

/** Whether tag `language` is `wanted` or one of its narrower forms: `zh-Hans` is `zh`, `zh` is not `zh-Hans`. */
export function languageMatches(language: string, wanted: string): boolean {
  const a = language.toLowerCase(), b = wanted.toLowerCase()
  return a === b || (a.length > b.length && a.startsWith(b) && a.charCodeAt(b.length) === 45)
}

/** Compared as a reader sees them: Unicode-normalized, without outer or repeated spaces. Case is kept. */
const same = (a: string, b: string): boolean => a === b || a.normalize('NFC').trim().replace(/\s+/g, ' ') === b.normalize('NFC').trim().replace(/\s+/g, ' ')

/**
 * The recorded names of an entity in a language (`zh` also gives `zh-Hans` and `zh-Hant`),
 * the best attested first: original, official, published, customary, editorial. Names of
 * equal standing keep their order. `standing` keeps only some standings.
 */
export function namesIn(entity: Pick<ContentEntity, 'names'>, language: string, options: {standing?: readonly NameStanding[]} = {}): NameRecord[] {
  const out: NameRecord[] = []
  for (const name of entity.names ?? []) {
    if (languageMatches(name.language, language) && (!options.standing || options.standing.includes(name.standing))) out.push(name)
  }
  return out.map((name, i) => ({name, i})).sort((a, b) => (RANK.get(a.name.standing) ?? 99) - (RANK.get(b.name.standing) ?? 99) || a.i - b.i).map(entry => entry.name)
}

/**
 * How the display name of an entity in a language is attested: the best standing among the
 * recorded names of that language that spell it the same way, or `undefined` when no record
 * does (the entity has no name records, or the display name is none of them). A page can mark
 * a name its editors coined (`editorial`) without keeping a list of its own.
 */
export function displayNameStanding(entity: Pick<ContentEntity, 'name' | 'names'>, language: keyof LocalizedText | (string & {})): NameStanding | undefined {
  const shown = (entity.name as unknown as Record<string, string | undefined>)[language]
  if (!shown) return undefined
  let best: NameStanding | undefined
  for (const name of entity.names ?? []) {
    if (!languageMatches(name.language, language) || !same(name.text, shown)) continue
    if (best === undefined || (RANK.get(name.standing) ?? 99) < (RANK.get(best) ?? 99)) best = name.standing
  }
  return best
}

/** Entities whose display name in a language was coined by the editors, in pack order. */
export function editorialNames<E extends Pick<ContentEntity, 'name' | 'names'>>(entities: readonly E[], language: keyof LocalizedText | (string & {})): E[] {
  return entities.filter(entity => displayNameStanding(entity, language) === 'editorial')
}
