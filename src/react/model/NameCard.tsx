import type {CSSProperties, ReactNode} from 'react'
import {NAME_STANDING_LABELS, NAME_STANDINGS, nameStandingLabel} from '../../content/names'
import {findSource, sourceLabel, sourcePointers} from '../../content/model'
import type {ContentRegistry} from '../../content/registry'
import type {Claim, ContentEntity, LocalizedText, NameRecord, NameStanding, SourceRecord} from '../../content/types'
import {LocatorCite} from './Locator'
import {PlacementBadge} from './Placement'
import {cx, say, type Lang} from './shared'
import {VerificationMark} from './Verification'

export const nameCardLabels = {
  names: {en: 'Names', zh: '名称'},
  places: {en: 'Placed', zh: '位置'},
  realm: {en: 'Realm', zh: '界域'},
  level: {en: 'level', zh: '层'},
  /** 0.25.0: the heading of the source pointers (`cites`). */
  cites: {en: 'Sources', zh: '出处'},
  /** `NAME_STANDING_LABELS` of `./content` (0.23.0; the same object). */
  standing: NAME_STANDING_LABELS as Record<NameStanding, LocalizedText>,
}

export interface NameCardProps {
  entity: Pick<ContentEntity, 'ref' | 'type' | 'name' | 'names' | 'places' | 'realm'> & Partial<Pick<ContentEntity, 'cites' | 'claims'>>
  language?: Lang
  /** Placement bases and (0.25.0) locator kinds a profile adds, and (0.24.0) the profiles' wording of bases, standings and verifications. */
  registry?: Pick<ContentRegistry, 'placementBases' | 'relabel'> & Partial<Pick<ContentRegistry, 'locatorKinds'>>
  /**
   * 0.25.0: show where the entity is found in its sources (`sourcePointers`: the entity's own `cites`, its names'
   * `cites` and, with `claims`, the located links of its claims), each as the source's title and `LocatorCite`. A
   * locator may be the one-line string shorthand. Default true; nothing shows for an entity without pointers.
   */
  showCites?: boolean
  /** 0.25.0: the pack's sources, for the titles of the pointers (else the source id shows). */
  sources?: ReadonlyMap<string, SourceRecord> | readonly SourceRecord[]
  /** 0.26.0: show a source's short name (`SourceRecord.short`) in the line, its full title as the tooltip. Default true; false the full title. */
  shortSources?: boolean
  /** 0.25.0: the claims (an index or the pack's list) whose located links are pointers too. */
  claims?: ReadonlyMap<string, Claim> | readonly Claim[]
  /** The type's label ("City"); default none. */
  typeLabel?: ReactNode
  /** Heading level of the name, 2–6. Default 3. */
  headingLevel?: 2 | 3 | 4 | 5 | 6
  /**
   * 0.27.0 (paradox-atlas): a second line of the heading, in the heading's own line after the name: the name in another
   * language, a native spelling, a short epithet. Inside the heading, so it is part of the card's accessible name.
   * Wins over `subtitleLanguage`.
   */
  subtitle?: ReactNode
  /**
   * 0.27.0: show the entity's name in this language as the subtitle (with its own `lang`), when it differs from the
   * card's `language` and from the name shown — a page that shows both languages' names side by side.
   */
  subtitleLanguage?: Lang
  /**
   * 0.27.0 (warhammer-atlas): the title is left out (a page that already shows the name): no heading is drawn, the card
   * keeps its name for screen readers (`aria-label`) and ignores `subtitle`.
   */
  hideTitle?: boolean
  /**
   * 0.27.0 (warhammer-atlas): the dense form for a list or a side panel: `data-compact`, the terms ("Names", "Placed")
   * are kept for screen readers and not shown, and the marks are glyph only.
   */
  compact?: boolean
  /** Link of the heading (the entry's page). */
  href?: string
  /** Show the places with their placement and level. Default true. */
  showPlaces?: boolean
  /**
   * 0.28.0 (snaiad-atlas): a schematic map's places line keeps how each place was placed but not where: the coordinates
   * (the fallback when a place has no label) are not written, and the placement shows as glyph and basis word even in a
   * `compact` card (the word is what the line says then). A place's label and level are kept; a place left with nothing
   * to show is dropped. Default true; `showPlaces={false}` still hides the line altogether.
   */
  showPosition?: boolean
  /**
   * 0.28.0 (nirn-atlas): for use inside another box (a `MapCard`, a drawer, a panel): `data-bare` on the card, which then
   * draws no border, background or padding of its own (the `.oc-name-card[data-bare]` rule of the stylesheet). Nothing else
   * changes: the same heading, list and accessible name. Default false.
   */
  bare?: boolean
  labels?: Partial<Omit<typeof nameCardLabels, 'standing'>> & {standing?: Partial<Record<NameStanding, LocalizedText>>}
  /** The claims behind a name or a placement. */
  renderClaim?: (claimId: string) => ReactNode
  /** How the ref a realm lies within shows (a link to its entry); default the ref. */
  renderRef?: (ref: string) => ReactNode
  /** Anything else for the card (a map link, a "show on map" button). */
  children?: ReactNode
  className?: string
  style?: CSSProperties
}

const rank = (name: NameRecord) => {const i = NAME_STANDINGS.indexOf(name.standing); return i < 0 ? NAME_STANDINGS.length : i}

/**
 * The entry card of a names-only pack (0.18.0): the display name, every recorded name with its standing, edition and
 * whether it was checked (待核 / 已核), the places with how each was placed and its level, and the realm an entity is
 * if it is one. It never shows `summary` or `body`: a names-only site renders the same card whatever the pack holds.
 * An `<article>` labelled by its heading; each name carries its own `lang`.
 */
export function NameCard({entity, language = 'en', registry, typeLabel, headingLevel = 3, subtitle, subtitleLanguage, hideTitle, compact, href, showPlaces = true, showPosition = true, bare, showCites = true, sources, shortSources, claims, labels, renderClaim, renderRef, children, className, style}: NameCardProps) {
  const words = {...nameCardLabels, ...labels}
  const id = `oc-card-${entity.ref.replace(/[^A-Za-z0-9_-]/g, '_')}`
  const Heading = `h${headingLevel}` as 'h3'
  const title = say(entity.name, language) ?? entity.ref
  const names = (entity.names ?? []).map((name, i) => ({name, i})).sort((a, b) => rank(a.name) - rank(b.name) || a.i - b.i)
  const places = (showPlaces ? entity.places ?? [] : []).filter(place => showPosition || Boolean(say(place.label, language) || place.level || place.placement))
  const pointers = showCites ? sourcePointers({cites: entity.cites, names: entity.names, claims: entity.claims ?? [], places: entity.places}, claims) : []
  const other = subtitle === undefined && subtitleLanguage && subtitleLanguage !== language ? say(entity.name, subtitleLanguage) : undefined
  const second = subtitle !== undefined ? subtitle : other && other !== title ? <span lang={subtitleLanguage}>{other}</span> : undefined
  const term = 'oc-name-card-term'
  return <article className={cx('oc-name-card', className)} aria-labelledby={hideTitle ? undefined : id} aria-label={hideTitle ? title : undefined} data-ref={entity.ref} data-type={entity.type} data-compact={compact || undefined} data-bare={bare || undefined} style={style}>
    {!hideTitle && <Heading id={id} className="oc-name-card-title">{href ? <a href={href}>{title}</a> : title}{second !== undefined && second !== null && second !== false && <>{' '}<span className="oc-name-card-subtitle">{second}</span></>}</Heading>}
    {typeLabel !== undefined && <p className="oc-name-card-type">{typeLabel}</p>}
    {(names.length > 0 || places.length > 0 || entity.realm || pointers.length > 0) && <dl className="oc-name-card-list">
      {names.length > 0 && <><dt className={term}>{say(words.names, language)}</dt>
        {names.map(({name, i}) => <dd key={i} data-standing={name.standing} data-verification={name.verification}>
          <span lang={name.language}>{name.text}</span>{' '}
          <small>{say(labels?.standing?.[name.standing], language) ?? nameStandingLabel(name.standing, language, registry)}{name.edition ? ` · ${say(name.edition, language)}` : ''}</small>
          {name.verification && <>{' '}<VerificationMark verification={name.verification} language={language} registry={registry} compact={compact} /></>}
          {renderClaim && name.claims.map(claim => <span key={claim}>{renderClaim(claim)}</span>)}
        </dd>)}
      </>}
      {places.length > 0 && <><dt className={term}>{say(words.places, language)}</dt>
        {places.map((place, i) => <dd key={i} data-frame={place.frame}>
          {say(place.label, language) ?? (showPosition ? `${place.position[0]}, ${place.position[1]}` : '')}
          {place.level && <small> · {say(place.level.label, language) ?? `${say(words.level, language)} ${place.level.index}`}</small>}
          {place.placement && <>{' '}<PlacementBadge placement={place.placement} language={language} registry={registry} renderClaim={renderClaim} compact={compact && showPosition} /></>}
        </dd>)}
      </>}
      {entity.realm && <><dt className={term}>{say(words.realm, language)}</dt><dd data-relation={entity.realm.relation}>
        {entity.realm.relation ?? ''}{entity.realm.relation && entity.realm.within ? ' ' : ''}{entity.realm.within && (renderRef ? renderRef(entity.realm.within) : entity.realm.within)}
        {!entity.realm.relation && !entity.realm.within && '—'}</dd></>}
      {pointers.length > 0 && <><dt className={term}>{say(words.cites, language)}</dt>
        {pointers.map((pointer, i) => <dd key={i} className="oc-name-card-cite" data-source={pointer.source} data-pointer={pointer.from}>
          <SourceName source={findSource(sources, pointer.source)} id={pointer.source} language={language} short={shortSources} />
          {pointer.locator !== undefined && <>{language === 'zh' ? '，' : ', '}<LocatorCite locator={pointer.locator} language={language} registry={registry as Pick<ContentRegistry, 'locatorKinds' | 'relabel'> | undefined} /></>}
        </dd>)}
      </>}
    </dl>}
    {children}
  </article>
}

/** A source's name in a line of citations: its short name with the full title as a tooltip, else the title as plain text. */
function SourceName({source, id, language, short}: {source: SourceRecord | undefined; id: string; language: 'en' | 'zh'; short?: boolean}) {
  const label = sourceLabel(source, language, {short, fallback: id})
  return source?.title && label !== source.title ? <span className="oc-source-short" title={source.title}>{label}</span> : <>{label}</>
}
