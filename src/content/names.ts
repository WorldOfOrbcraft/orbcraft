import {relabelled, type ContentRegistry} from './registry'
import {localizedOptional} from './evidence'
import type {ClaimNature, ContentEntity, LocalizedText, NameRecord, NameStanding, NameVerification} from './types'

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
/**
 * How each verification state of a name reads (0.24.0, `NameRecord.verification`): whether the editors checked the
 * name against its source. The one table beside `NAME_STANDING_LABELS`; `verificationLabels` of `./react/model`
 * (`VerificationMark`, `NameCard`) and `NameList` of `./react/content` show it, and it is this object.
 */
export const NAME_VERIFICATION_LABELS: Record<NameVerification, LocalizedText> = {
  verified: {en: 'Checked', zh: '已核'},
  unverified: {en: 'To be checked', zh: '待核'},
}
/**
 * The label of a name standing in a language (0.24.0): a profile's wording (`ContentProfile.relabel.nameStandings`),
 * else `NAME_STANDING_LABELS`, else the id.
 */
export function nameStandingLabel(standing: string, language: keyof LocalizedText = 'en', registry?: Pick<ContentRegistry, 'relabel'>): string {
  return localizedOptional(relabelled((NAME_STANDING_LABELS as Record<string, LocalizedText | undefined>)[standing], registry?.relabel?.nameStandings?.[standing]), language) ?? standing
}
/**
 * The label of a name's verification state in a language (0.24.0): a profile's wording
 * (`ContentProfile.relabel.nameVerifications`), else `NAME_VERIFICATION_LABELS`, else the id.
 */
export function nameVerificationLabel(verification: string, language: keyof LocalizedText = 'en', registry?: Pick<ContentRegistry, 'relabel'>): string {
  return localizedOptional(relabelled((NAME_VERIFICATION_LABELS as Record<string, LocalizedText | undefined>)[verification], registry?.relabel?.nameVerifications?.[verification]), language) ?? verification
}
/**
 * How each `Claim.nature` reads (0.25.0, open-worlds): scientific data, the work's own setting (editorial) and
 * illustration kept apart for a reader. The one table beside `NAME_STANDING_LABELS`; `ClaimBadge` of
 * `./react/content` shows it. A site's own words go through `ContentProfile.relabel.claimNatures`.
 */
export const CLAIM_NATURE_LABELS: Record<ClaimNature, LocalizedText> = {
  scientific: {en: 'Scientific', zh: '科学'},
  editorial: {en: 'Editorial', zh: '编辑设定'},
  illustrative: {en: 'Illustrative', zh: '示意'},
}
/**
 * The label of a claim nature in a language (0.25.0): a profile's wording (`ContentProfile.relabel.claimNatures`),
 * else `CLAIM_NATURE_LABELS`, else the id.
 */
export function claimNatureLabel(nature: string, language: keyof LocalizedText = 'en', registry?: Pick<ContentRegistry, 'relabel'>): string {
  return localizedOptional(relabelled((CLAIM_NATURE_LABELS as Record<string, LocalizedText | undefined>)[nature], registry?.relabel?.claimNatures?.[nature]), language) ?? nature
}
/**
 * How firm a dating is taken to be (0.26.0, `Dating.confidence`): the editors' own scale, kept apart from the date's
 * `qualifier` (what the source says). A profile adds levels or rewords them through `relabel.datingConfidences`.
 */
export const DATING_CONFIDENCE_LABELS: Readonly<Record<string, LocalizedText>> = {
  firm: {en: 'Firm', zh: '确定'},
  conventional: {en: 'Commonly given', zh: '通常说法'},
  approximate: {en: 'Approximate', zh: '大约'},
}
/** The label of a dating confidence in a language (0.26.0): a profile's wording, else `DATING_CONFIDENCE_LABELS`, else the id. */
export function datingConfidenceLabel(confidence: string, language: keyof LocalizedText = 'en', registry?: Pick<ContentRegistry, 'relabel'>): string {
  return localizedOptional(relabelled(DATING_CONFIDENCE_LABELS[confidence], registry?.relabel?.datingConfidences?.[confidence]), language) ?? confidence
}
function rankOf(list: readonly string[]) {return new Map<string, number>(list.map((standing, i) => [standing, i]))}
const RANK = /* @__PURE__ */ rankOf(NAME_STANDINGS)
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
