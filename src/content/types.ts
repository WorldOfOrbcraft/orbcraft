import type {Geometry, LineString, MultiLineString, MultiPolygon, Polygon} from '../core/geojson'
import type {LonLat} from '../core/types'

/** Bilingual reader text. Applications choose the language; English is required. */
export interface LocalizedText {en: string; zh?: string}

/**
 * Producer-qualified identity: `producer:type:id`, e.g. `evo:event:k-pg-extinction`.
 * Sites link through refs and external identifiers, never through shared database keys.
 */
export type ContentRef = string

export interface SameAs {wikidata?: string; pbdb?: number; col?: string; isogg?: string; glottocode?: string; [scheme: string]: string | number | undefined}

/** How a numerical age was obtained. Display code never changes the basis. */
export type AgeBasis =
  | 'radiometric' | 'calibrated-14c' | 'stratigraphic' | 'astrochronologic' | 'molecular-clock'
  | 'modelled' | 'historical' | 'editorial-window' | 'fictional'
  /** 0.17.0: the bounds only order the interval among eras of an `ordinal` calendar; differences between them mean nothing. */
  | 'ordinal'

/**
 * Canonical age interval in years before 1950 (a BP). `older >= younger`.
 * Negative values are years after 1950. Uncertainties are ± years at the stated level.
 */
export interface AgeInterval {
  older: number
  younger: number
  olderUncertainty?: number
  youngerUncertainty?: number
  uncertaintyLevel?: '1sigma' | '2sigma' | '95%' | 'range' | 'unstated'
  basis: AgeBasis
  /** Display hint: an Earth unit or the id of a calendar in the pack's time system. */
  display?: AgeUnit | string
  /** How firmly the bounds are known; changes wording, never the stored numbers. */
  qualifier?: DateQualifier
  /** The older or younger bound is open (unknown start or end); the stored number is the latest known limit. */
  openOlder?: boolean
  openYounger?: boolean
  /** Source calendar dates kept verbatim (ISO 8601, e.g. 2024-05-14) when known to the day. */
  dates?: {older?: string; younger?: string}
  /**
   * 0.17.0: the interval was stated relative to something else ("more than a thousand years
   * before the Sundering"). The stored bounds are its resolution (`resolveRelativeTime` of
   * `/content/model`); this keeps what the source said so that a later re-dating of the anchor
   * can be carried through (`resolveRelativeTimes`).
   */
  relative?: RelativeTime
  /**
   * 0.19.0: a span whose two ends are stated each relative to its own anchor ("from five hundred
   * years after the Cataclysm to the fall of Acheron"). `older` is the older bound of the reading
   * of `relativeOlder`, `younger` the younger bound of `relativeYounger` (widest readings; an open
   * far bound stays open). Either may be given alone; neither goes with `relative`.
   */
  relativeOlder?: RelativeTime
  relativeYounger?: RelativeTime
}
/**
 * How a source words a time relative to an anchor (0.17.0). `amount` is in axis units (years on
 * every built-in axis). `approx`: `exact` (the amount), `about` (± `tolerance`, default 10 % of
 * the amount), `more-than` (at least the amount; `upTo` bounds it, otherwise the far bound is
 * open), `less-than` (between none and the amount).
 */
export interface RelativeTime {
  /** An event or entity ref (its `time`), or an axis value (a narrative present). */
  anchor: ContentRef | {value: number}
  direction: 'before' | 'after'
  amount: number
  approx: 'exact' | 'about' | 'more-than' | 'less-than'
  tolerance?: number
  upTo?: number
  /**
   * 0.20.0: the far end (the older for `before`, the younger for `after`) is open: the reading's
   * far bound is the latest known limit, as `AgeInterval.openOlder` / `openYounger` say ("when the
   * world was young, some twelve thousand years before": `about` 11,500 ± 500 with `openFar`
   * gives 12,000–11,000 before the anchor, the older end open). With `more-than` and `upTo` the
   * known limit is `upTo`; `more-than` without `upTo` is open already. Not with `less-than`.
   */
  openFar?: boolean
  /** The source's own words, kept verbatim for display ("一千多年前"). */
  wording?: LocalizedText
}
export type AgeUnit = 'Ga' | 'Ma' | 'ka' | 'a BP' | 'BCE/CE'
export type DateQualifier = 'exact' | 'approximate' | 'before' | 'after' | 'disputed' | 'undated'
/** One of several published datings for the same thing (editions, retcons, competing studies). */
export interface Dating {
  id: string; label: LocalizedText; time: AgeInterval; version?: string; preferred?: boolean; claims: string[]
  /**
   * 0.26.0 (continent-atlas): how firm the editors take the date to be: `firm`, `conventional` (the commonly given
   * year) or `approximate` (`DATING_CONFIDENCE_LABELS`), or an id of the profile's own (`relabel.datingConfidences`).
   */
  confidence?: string
}

/**
 * A calendar shows axis values. `scaled`: value / factor (Ma, ka, a BP; larger is older).
 * `year-count`: year = epochOffset - value, with era labels (CE/BCE, IC, TA...).
 */
export type Calendar =
  | {id: string; kind: 'scaled'; label: LocalizedText; unit: LocalizedText; factor: number; digits?: number}
  | {id: string; kind: 'year-count'; label: LocalizedText; era: LocalizedText; eraBefore?: LocalizedText; epochOffset: number; noYearZero?: boolean; gregorianDays?: boolean
    /** 0.25.0: `false` writes years without digit groups ("1000 AS", not "1,000 AS"). Default grouped. */
    grouping?: boolean
    /**
     * 0.26.0 (open-worlds): the word order of a year per language, with `{era}` and `{year}` (the sign included when
     * there is no `eraBefore`). Default `{year} {era}` in English and `{era} {year} 年` in Chinese ("AS 1000 年");
     * `{zh: '{year} {era}'}` gives "1000 AS", `{zh: '{era}{year}年'}` "公元1000年".
     */
    yearFormat?: Partial<Record<keyof LocalizedText, string>>}
  | OrdinalCalendar
/**
 * Eras that have an order and no years (0.17.0): the five ages of the Gods' Time, "before the
 * Dawn". Each era takes a span of the axis chosen by the author only to order it (oldest first,
 * `older >= younger`, spans not overlapping); values show as the era's name, durations are not
 * shown, and intervals dated in it carry `basis: 'ordinal'`. It sits beside year-count calendars
 * of the same system (`preferred` picks it for values older than the first year).
 */
export interface OrdinalCalendar {id: string; kind: 'ordinal'; label: LocalizedText; eras: readonly OrdinalEra[]}
export interface OrdinalEra {id: string; name: LocalizedText; older: number; younger: number}
/** All calendars over one axis. Values are always "larger is older". */
export interface TimeSystem {
  id: string
  label: LocalizedText
  nature: 'earth' | 'fictional'
  calendars: Calendar[]
  /** Pick a calendar for a value; defaults to the first calendar. */
  preferred?: {calendar: string; olderThan?: number}[]
  note?: LocalizedText
}

/**
 * Time axis of a pack. Earth packs use a BP. Fictional settings declare their own calendar:
 * values are still stored as "larger is older" (`axis = epochOffset - year`), so every
 * interval, scale and ledger helper works unchanged, and nothing maps them to Earth ages.
 */
export type TimeAxis =
  | {kind: 'earth-bp'}
  | {kind: 'fictional'; id: string; label: LocalizedText; era: LocalizedText; eraBefore?: LocalizedText; epochOffset?: number; note?: LocalizedText}
  | {kind: 'system'; system: TimeSystem}

export interface SourceRecord {
  id: string
  /** The full title (a book's whole name): a detail, a tooltip, a bibliography. */
  title: string
  /**
   * 0.26.0 (teyvat, rune-world): the name a reader meets in a line of citations ("Archive of Fate"), a string or one
   * per language. `formatSourcePointer`, `NameCard`, `EvidenceList` and `sourceLabel` show it where there is one and
   * keep the full `title` for `title` attributes and `{short: false}`.
   */
  short?: string | LocalizedText
  authors?: string | string[]
  year?: number
  doi?: string
  url?: string
  publisher?: string
  locator?: string
  license?: string
  accessed?: string
}
export type ClaimRelation = 'supports' | 'contradicts' | 'contextualizes'
export interface ClaimLink {
  sourceId: string
  relation: ClaimRelation
  pages?: string
  table?: string
  figure?: string
  quote?: string
  /**
   * 0.17.0: where in the source, for sources that have no pages (a game, a wiki page, a map sheet). 0.25.0: or a
   * one-line string ("Map of Runeterra, Piltover"), read as a `note` locator (`citationLocator`).
   */
  locator?: CitationLocatorInput
}
/**
 * Where a thing is found in a source, without a claim (0.19.0): the one-line pointer of a
 * names-only site ("Universe page Piltover", "world map, sheet 3"). It says where to look, not
 * what the source supports: evidence stays in claims. On `ContentEntity.cites` and
 * `NameRecord.cites`; `source` is the id of a `SourceRecord` of the pack.
 */
export interface SourcePointer {
  source: string
  /** Where in the source; a string is the one-line shorthand (0.25.0, see `CitationLocatorInput`). */
  locator?: CitationLocatorInput
}
/** Built-in locator kinds (0.17.0, `note` 0.25.0); profiles add others (`ContentProfile.locatorKinds`). */
export type KnownLocatorKind = 'book' | 'game' | 'page' | 'url' | 'map' | 'note'
/**
 * Where in a work a claim is found (0.17.0), by kind: `book` volume/part/chapter/section/page,
 * `game` area/quest/item (and `version`), `page` a web or wiki page `title` with its `revision`
 * and `anchor`, `url` with `accessed`, `map` sheet and grid. `text` is a free, localised
 * pointer ("world map", "zone of the same name"); `checked` says the editors looked the place up
 * in the work (unset: listed, not checked). Custom kinds put their fields in `extra`.
 */
export interface CitationLocator {
  kind: KnownLocatorKind | (string & {})
  volume?: string
  part?: string
  chapter?: string
  section?: string
  page?: string
  area?: string
  quest?: string
  item?: string
  version?: string
  title?: string
  revision?: string
  anchor?: string
  url?: string
  accessed?: string
  sheet?: string
  grid?: string
  text?: LocalizedText
  checked?: boolean
  extra?: Record<string, string>
}
/**
 * A locator as a pack stores it (0.25.0): the object, or a one-line string, the shorthand of a site whose pointers are
 * free text ("ch. 14", "Map of Runeterra, Piltover"). A string reads as `{kind: 'note', text: {en: string}}` in every
 * language (`citationLocator`); the pack keeps the string as written.
 */
export type CitationLocatorInput = CitationLocator | string
/** Scientific data, authored settings and illustrative material stay distinct. */
export type ClaimNature = 'scientific' | 'editorial' | 'illustrative'
export type Confidence = 'high' | 'medium' | 'low' | 'contested'
/**
 * Where a value comes from (0.49): the source it was taken from (the id of a `SourceRecord` of the pack), when it was
 * taken or last checked (an ISO 8601 date: `2026`, `2026-12`, `2026-12-20`, or a date and time), how firmly the editors
 * hold it, and who recorded it (an editor, a tool, an import). Every field may be left out. It describes the record,
 * not the world: a claim's evidence stays in `claims`.
 */
export interface ProvenanceStamp {
  source?: string
  date?: string
  confidence?: Confidence
  by?: string
  note?: LocalizedText
}
/**
 * The provenance of an item and of its fields (0.49): the item's own stamp, and in `fields` stamps for fields that came
 * from elsewhere, keyed by the field's path in the item with dots (`name`, `name.zh`, `time`, `places.0`, `geometry`).
 * A field's provenance is its longest listed path, over the item's stamp (`provenanceOf`). Optional on entities,
 * events, relations, region layers and regions; a pack without it reads, validates and serializes as before.
 */
export interface Provenance extends ProvenanceStamp {
  fields?: Record<string, ProvenanceStamp>
}
export interface Claim {
  id: string
  /** What the claim is about: an entity, event, region... or a region layer as a whole (`regionLayerRef`). */
  subject: ContentRef
  statement: LocalizedText
  nature: ClaimNature
  confidence: Confidence
  links: ClaimLink[]
  /**
   * The statement is a verbatim quotation in the language it was written in (a line of the
   * story): it is not translated, and `auditContentPack` does not ask for a translation (0.16.0).
   */
  verbatim?: boolean
}

export type ChronoRank = 'eon' | 'era' | 'period' | 'subperiod' | 'epoch' | 'subepoch' | 'age' | 'subage'
export const chronoRanks: readonly ChronoRank[] = ['eon', 'era', 'period', 'subperiod', 'epoch', 'subepoch', 'age', 'subage']
export interface ChronoUnit {
  id: string
  parent: string | null
  rank: ChronoRank
  name: LocalizedText
  /** Older and younger bounds in a BP. */
  older: number
  younger: number
  olderUncertainty?: number | null
  color?: string
  abbreviation?: string
  boundary?: {kind: 'GSSP' | 'GSSA' | 'chronometric' | 'provisional'; ratified?: boolean; locator?: string}
}
/** One versioned scale. Parallel scales (ICS, MIS, regional archaeology) are separate objects, not mixed into one tree. */
export interface ChronoScale {
  id: string
  version: string
  title: LocalizedText
  nature: 'chronostratigraphic' | 'climatostratigraphic' | 'archaeological' | 'historical' | 'fictional' | (string & {})
  source: string
  units: ChronoUnit[]
}

/** Built-in event kinds. Worlds add their own through the registry; any string is accepted by type. */
export type KnownEventKind =
  | 'extinction' | 'bottleneck' | 'radiation' | 'origin' | 'climate' | 'volcanic' | 'impact'
  | 'sea-level' | 'admixture' | 'cultural-transition' | 'epidemic' | 'dispersal' | 'anoxia'
  | 'war' | 'battle' | 'campaign' | 'siege' | 'treaty' | 'founding' | 'fall' | 'cataclysm' | 'invasion'
  | 'reign' | 'migration' | 'release' | 'patch'
export type EventKind = KnownEventKind | (string & {})
export type KnownParticipantRole =
  | 'affected' | 'survivor' | 'radiated' | 'source' | 'target' | 'carrier' | 'context'
  | 'attacker' | 'defender' | 'ally' | 'belligerent' | 'commander' | 'victor' | 'defeated' | 'signatory' | 'publisher'
export type ParticipantRole = KnownParticipantRole | (string & {})
export interface Participant {ref: ContentRef; label?: LocalizedText; role: ParticipantRole; side?: string; claims?: string[]}
export interface Measure {
  /** Stable metric key, e.g. `genus-loss`, `species-loss`, `population-decline`, `duration`. */
  metric: string
  /** The 口径: population, dataset and taxonomic level the number refers to. */
  scope: LocalizedText
  value?: number
  low?: number
  high?: number
  unit: string
  method?: string
  claimId: string
}
export type HypothesisStatus = 'leading' | 'contributing' | 'contested' | 'rejected'
export interface Hypothesis {id: string; label: LocalizedText; status: HypothesisStatus; claims: ClaimLink[]}
export interface EventPhase {id: string; label: LocalizedText; time: AgeInterval; measures?: Measure[]}
export interface ContentEvent {
  id: string
  ref: ContentRef
  kind: EventKind
  title: LocalizedText
  summary?: LocalizedText
  time: AgeInterval
  /** Other published datings; `time` holds the one used for placement. */
  datings?: Dating[]
  phases?: EventPhase[]
  boundary?: {scale: string; unitId: string}
  footprint?: Geometry
  /** Frame of `footprint`; defaults to the world's primary frame. */
  frame?: string
  /** 0.17.0: how `footprint` was arrived at. */
  placement?: Placement
  regions?: string[]
  participants?: Participant[]
  /** Outcome per side or overall, e.g. "decisive victory" with its evidence. */
  outcome?: {label: LocalizedText; victor?: string; claims?: string[]}
  measures?: Measure[]
  causes?: Hypothesis[]
  recovery?: Measure[]
  claims: string[]
  sameAs?: SameAs
  /** 0.49: where the event and its fields come from. */
  provenance?: Provenance
}

/**
 * How a position or boundary was arrived at (0.17.0), the best founded first: `measured`
 * (surveyed, scientific), `stated` (the work gives it: a map, a coordinate, a description that
 * fixes it), `inferred` (the editors derived it from what the work says), `schematic` (only the
 * arrangement means something), `unverified` (placed, not yet checked). Profiles add bases
 * (`ContentProfile.placementBases`). Kept apart from `ClaimNature` and `WorldFrame.nature`, and
 * checked against them: a measured position needs a measured frame.
 */
export type KnownPlacementBasis = 'measured' | 'stated' | 'inferred' | 'schematic' | 'unverified'
export type PlacementBasis = KnownPlacementBasis | (string & {})
export interface Placement {
  basis: PlacementBasis
  note?: LocalizedText
  claims?: string[]
  /**
   * 0.20.0: how fine the placing is (`site`, `city`, `county`, `region`, `country`, `sea`,
   * `continent`, or a precision a profile adds: `ContentProfile.placementPrecisions`), beside how
   * it was arrived at (`basis`): fiction set in our world placed "somewhere in Arkham" is a city.
   */
  precision?: PlacementPrecision
  /**
   * 0.20.0: radius in metres of the area the position stands for (a coarse point drawn as a disc),
   * when it is known better than the precision's typical radius (`placementRadiusM`).
   */
  radiusM?: number
}
/** Built-in placement precisions, the finest first (0.20.0). */
export type KnownPlacementPrecision = 'site' | 'city' | 'county' | 'region' | 'country' | 'sea' | 'continent'
export type PlacementPrecision = KnownPlacementPrecision | (string & {})
/** A level of a place stacked on others at one position (0.17.0): 0 the ground, below negative, above positive. */
export interface PlaceLevel {index: number; label?: LocalizedText}
/** `frame` names a world frame (planet, plane, galaxy); omitted means the leg's or world's primary frame. */
export interface PlaceRef {
  kind: 'place'
  position: LonLat
  label?: LocalizedText
  ref?: ContentRef
  frame?: string
  /** 0.17.0: how the position was arrived at. */
  placement?: Placement
  /** 0.17.0: which level of a stacked place (an undercity below, a sky city above the same point). */
  level?: PlaceLevel
  /**
   * 0.19.0: the drawn shape of a place that is not a point (a mountain range, a river, a marsh),
   * in the coordinates of `frame`; `position` stays its anchor (where a marker or label goes) and
   * one `placement` covers the whole shape.
   */
  geometry?: PlaceGeometry
  /**
   * 0.24.0: placements of stretches of `geometry` that were placed otherwise than the whole (`placement`): a river whose
   * upper course the work's map gives (`stated`) and whose lower course the editors drew (`inferred`). Each covers
   * vertices `from` to `to` (inclusive; default the whole part) of part `part` (a line of a MultiLineString, a polygon
   * of a MultiPolygon; default 0). Where no section covers a vertex, `placement` holds (`placementAlong`).
   */
  sections?: PlaceSection[]
}
/** A stretch of a place's shape with its own placement (0.24.0, `PlaceRef.sections`). */
export interface PlaceSection {
  part?: number
  from?: number
  to?: number
  placement: Placement
}
/** Shapes a place may have beside its anchor point (0.19.0). */
export type PlaceGeometry = LineString | MultiLineString | Polygon | MultiPolygon
export interface AreaRef {kind: 'area'; geometry: Geometry; label?: LocalizedText; ref?: ContentRef; frame?: string; placement?: Placement}
/**
 * How much a leg's drawn path is worth: waypoints from evidence, an inferred path, a schematic
 * line, or `endpoints-only` (departure and arrival are evidenced, the path between is not drawn).
 */
export type RouteStatus = 'evidenced-waypoints' | 'inferred' | 'schematic' | 'endpoints-only'
/**
 * Coordinate frame of the stored positions: `present-day` Earth, a plate reconstruction for
 * display, or the id of a `WorldFrame` declared by the world (another planet, a flat map, a galaxy).
 */
export type ContentFrame = 'present-day' | {model: string; ageMa: number} | {world: string}

/**
 * A surface or space that positions live in. `sphere` positions are [lon, lat] degrees on a body
 * of `radiusM` (planetocentric directions are still usable when `radiusStatus` is `unknown`);
 * `plane` positions are [x, y] in `unit` within `extent` (west, south, east, north); `inertial`
 * is a non-rotating 3-D reference frame (`axes` such as ICRF or ECLIPJ2000, origin `center`)
 * that trajectories are referenced to through `EphemerisRef`s.
 */
export interface WorldFrame {
  id: string
  label: LocalizedText
  /**
   * 0.17.0 `schematic`: a diagram (the realms of a cosmology, the tiers of the sky). Positions are
   * [x, y] in diagram units that only arrange things: no distances, no projection, never drawn on
   * a map; its `nature` is `illustrative` and its positions' placement `schematic`.
   */
  shape: 'sphere' | 'plane' | 'inertial' | 'schematic'
  radiusM?: number
  /** `unknown` allows a body-centred sphere without a reliable radius; distances are then unavailable. */
  radiusStatus?: 'known' | 'unknown'
  /** Inertial frames: origin (a body ref or frame id) and axes. */
  center?: string
  axes?: 'ICRF' | 'J2000' | 'ECLIPJ2000' | (string & {})
  extent?: [number, number, number, number]
  unit?: string
  nature: 'measured' | 'editorial' | 'illustrative'
  /**
   * 0.20.0: `false` for a sphere or plane that keeps only relative directions, order and adjacency
   * (a dream-world sheet laid out from "north of", "in the valley of", "beyond"): positions may be
   * stated or inferred from the work (unlike a `schematic` frame, which takes schematic placements
   * only), but distances, areas and scales mean nothing there (`frameMetric` of `/content/frames`
   * says `directions`). Its nature is not `measured`, and it has no metric link to its parent.
   */
  metric?: boolean
  /**
   * Parent frame for nested frames (a planet inside a galaxy plane), with its position there and,
   * since 0.16.0, how positions of this frame map into the parent (`frameToParent` of
   * `/content/frames`). Without `link` the frame is a point of its parent at `position`.
   */
  parent?: {frame: string; position: LonLat; link?: FrameLink}
  claims?: string[]
}
/**
 * How a child frame lies in its parent frame (0.16.0, `/content/frames`).
 *
 * - `local-plane`: a plane child is an azimuthal projection of a sphere parent about `center`
 *   ([lon, lat] degrees on the parent): plane point `origin` (default [0, 0]) is the centre, a
 *   plane unit is `metresPerUnit` metres on the ground at the centre (the scale), and the plane's
 *   +y axis points at `rotation` degrees clockwise from north (default 0). Distances use the
 *   parent's `radiusM`. 0.25.0 (dune): `unitsPerDegree` in place of `metresPerUnit` gives the scale
 *   in degrees of arc (a plane unit is 1/`unitsPerDegree` of a degree of arc from the centre), so a
 *   chart of a sphere whose radius is unknown is a link too; no radius is read.
 * - `affine`: a plane child in a plane parent: the child's [0, 0] is at `origin` of the parent, a
 *   child unit is `scale` parent units, and the child's axes are turned `rotation` degrees
 *   counter-clockwise (default 0).
 * - `body`: the child is a body (a planet in a system plane) that is one point of the parent, at
 *   `position`; positions on it go up to that point and nothing comes down.
 * - `cylindrical` (0.19.0, #149): a plane child is a cylindrical chart of a sphere parent, true to
 *   scale along `standardParallel` (degrees, default 0): `equirectangular` (plate carrée,
 *   x = Δλ·cos φ1, y = φ), `mercator`, `equal-area` (Lambert, Behrmann, Gall–Peters by their
 *   parallel) or `miller`. Plane point `origin` (default [0, 0]) is `centralMeridian` (default 0)
 *   on the equator, and a plane unit is 1/`unitsPerDegree` of a degree of arc along the standard
 *   parallel (default 1: units are degrees, as a chart drawn in degrees of latitude); no radius is
 *   needed. Longitudes wrap round `centralMeridian`; Mercator has no counterpart at the poles.
 */
export type FrameLink =
  | ({kind: 'local-plane'; projection: 'azimuthal-equidistant' | 'orthographic' | 'azimuthal-equal-area' | 'stereographic' | 'gnomonic'; center: LonLat; origin?: LonLat; rotation?: number}
    & ({metresPerUnit: number; unitsPerDegree?: undefined} | {unitsPerDegree: number; metresPerUnit?: undefined}))
  | {kind: 'cylindrical'; projection: 'equirectangular' | 'mercator' | 'equal-area' | 'miller'; standardParallel?: number; centralMeridian?: number; origin?: LonLat; unitsPerDegree?: number}
  | {kind: 'affine'; origin: LonLat; scale: number; rotation?: number}
  | {kind: 'body'}

/**
 * Where a name comes from: `original` in the language the work was written in; `official` from
 * the rights holder's own translation or localisation; `published` from another published
 * translation; `customary` in common use without a single source; `editorial` coined by this
 * site's editors and found in no published source.
 */
export type NameStanding = 'original' | 'official' | 'published' | 'customary' | 'editorial'
/** Whether the editors have checked a name against its source (0.17.0); `unverified` shows as "to be checked" (待核). */
export type NameVerification = 'verified' | 'unverified'
/** One name of an entity in one language, with where it comes from. */
export interface NameRecord {
  /** The name as written. */
  text: string
  /** BCP 47 tag of the language of the name itself: `en`, `zh-Hans`, `zh-Hant`, `qya`. */
  language: string
  standing: NameStanding
  /** The edition, translation or localisation that uses the name. */
  edition?: LocalizedText
  note?: LocalizedText
  /** Claims that attest the name. An `official` or `published` name needs at least one. */
  claims: string[]
  /** 0.17.0: checked against the source or not; unset says nothing. */
  verification?: NameVerification
  /** 0.19.0: where the name is found, without a claim (see `SourcePointer`). */
  cites?: SourcePointer[]
}

/**
 * A realm (0.17.0): a place that is on no map (the Void, the spirit world, a plane of
 * Oblivion). `frame` names the frame its inside is drawn in, if any (usually `schematic`);
 * `within` the realm or place it belongs to, and `relation` how (inside, above, below, beyond,
 * parallel). Places of a realm entity are only in non-map frames (schematic frames, or none).
 */
export interface RealmInfo {
  frame?: string
  within?: ContentRef
  relation?: 'inside' | 'above' | 'below' | 'beyond' | 'parallel' | (string & {})
}

/** Open entity model: `type` comes from the world registry; `attributes` are validated by it. */
export interface ContentEntity {
  id: string
  ref: ContentRef
  type: string
  name: LocalizedText
  aliases?: LocalizedText[]
  /**
   * Names by language and origin, beside the display `name`: which edition uses which name and
   * which names the editors coined. `name` stays what pages show.
   */
  names?: NameRecord[]
  summary?: LocalizedText
  /** Reader text in Markdown, written for this site (never copied source text). */
  body?: LocalizedText
  time?: AgeInterval
  datings?: Dating[]
  places?: (PlaceRef & {time?: AgeInterval; claims?: string[]})[]
  /** 0.17.0: the entity is a realm off the map. */
  realm?: RealmInfo
  /** 0.19.0: where the entity is found in sources, without one claim per entity (see `SourcePointer`). */
  cites?: SourcePointer[]
  regions?: string[]
  attributes?: Record<string, AttributeValue>
  claims: string[]
  sameAs?: SameAs
  /** 0.49: where the entity and its fields come from. */
  provenance?: Provenance
}
export type AttributeValue = string | number | boolean | null | LocalizedText | ContentRef[] | AttributeValue[]
export interface ContentRelation {
  id: string
  type: string
  from: ContentRef
  to: ContentRef
  explanation?: LocalizedText
  time?: AgeInterval
  attributes?: Record<string, AttributeValue>
  claims: string[]
  /** 0.49: where the relation and its fields come from. */
  provenance?: Provenance
}

/** A seamless partition of a frame into region polygons (provinces, zones, sectors). */
/** Marks a layer whose boundaries were densified for display (`refineRegionLayer`): the added vertices are illustrative. */
export interface RegionRefinement {
  method: 'midpoint-displacement' | (string & {})
  seed: string
  maxSegment: number
  /** Id of the unrefined source layer. */
  source: string
  nature: 'illustrative'
}
/** Marks a layer whose boundaries were thinned for display (`simplifyRegionLayers`): vertices were removed, none moved or added. The source layer stays the record. */
export interface RegionSimplification {
  method: 'douglas-peucker' | (string & {})
  /** Largest distance in frame units between a source boundary and its simplified form. */
  tolerance: number
  /** Id of the source layer. */
  source: string
  nature: 'display'
}
export interface RegionLayer {
  id: string
  /** 0.17.0: how the boundaries were arrived at; a region's own `placement` overrides it. */
  placement?: Placement
  /**
   * Identity of the partition as a whole (0.16.0), for claims about all of it: a claim whose
   * `subject` is this ref (or, without one, `regionLayers/<id>`: `regionLayerRef`) is about the
   * layer, and `auditContentPack` counts it as defined.
   */
  ref?: ContentRef
  title: LocalizedText
  frame?: string
  refinement?: RegionRefinement
  simplification?: RegionSimplification
  /** Version or period the partition describes. */
  time?: AgeInterval
  regions: Region[]
  /** Declared neighbours, checked against shared edges. */
  adjacency?: Record<string, string[]>
  claims: string[]
  /** 0.49: where the layer and its fields come from. */
  provenance?: Provenance
}
export interface Region {
  id: string
  ref?: ContentRef
  name: LocalizedText
  parent?: string
  kind?: 'land' | 'water' | 'space' | (string & {})
  geometry: import('../core/geojson').Polygon | import('../core/geojson').MultiPolygon
  /** 0.17.0: how this region's boundary was arrived at (else the layer's). */
  placement?: Placement
  attributes?: Record<string, AttributeValue>
  claims?: string[]
  /** 0.49: where the region and its fields come from (its boundary: `fields.geometry`). */
  provenance?: Provenance
}
/** Who holds or what state a region is in over time (ownership, control, devastation). */
export interface RegionAssignment {id: string; layer: string; region: string; holder: ContentRef; role?: string; time: AgeInterval; claims: string[]}
export interface DispersalLeg {
  id: string
  from: PlaceRef | AreaRef
  to: PlaceRef | AreaRef
  time: AgeInterval
  via?: PlaceRef[]
  route?: LineString
  routeStatus: RouteStatus
  /** Trajectory reference (id of an `EphemerisRef` in the pack) for real spacecraft or body paths. */
  ephemeris?: string
  corridorKm?: number
  mode?: 'overland' | 'coastal' | 'maritime' | 'portal' | 'space' | 'unknown' | (string & {})
  frame: ContentFrame
  claims: string[]
}
export type DispersalSubjectKind = 'taxon' | 'population' | 'ancestry' | 'haplogroup' | 'language' | 'culture' | 'technology' | 'army' | 'faction' | 'person' | (string & {})
export interface Dispersal {
  id: string
  ref: ContentRef
  title: LocalizedText
  subject: ContentRef
  subjectKind: DispersalSubjectKind
  legs: DispersalLeg[]
  claims: string[]
}

export type LineageKind = 'phylogeny' | 'y-haplogroup' | 'mt-haplogroup' | 'language-family' | 'family' | 'dynasty' | 'succession' | (string & {})
export interface LineageNode {
  id: string
  parent: string | null
  label: string
  name?: LocalizedText
  age?: AgeInterval
  ageKind?: 'tmrca' | 'formed' | 'divergence' | 'first-appearance'
  ref?: ContentRef
  claims: string[]
}
export interface LineageTree {
  id: string
  ref: ContentRef
  kind: LineageKind
  title: LocalizedText
  version?: string
  nodes: LineageNode[]
  /** Competing topologies as extra parent→child edges with their evidence. */
  alternatives?: {id: string; label?: LocalizedText; edges: [string, string][]; claims: string[]}[]
}

export const CONTENT_PACK_FORMAT = 'orbcraft.content/v1'
export interface ContentPack {
  format: typeof CONTENT_PACK_FORMAT
  id: string
  version: string
  producer: string
  generatedAt: string
  license?: string
  title?: LocalizedText
  /** Defaults to Earth years BP. */
  timeAxis?: TimeAxis
  sources: SourceRecord[]
  claims: Claim[]
  events?: ContentEvent[]
  dispersals?: Dispersal[]
  trees?: LineageTree[]
  scales?: ChronoScale[]
  entities?: ContentEntity[]
  relations?: ContentRelation[]
  frames?: WorldFrame[]
  ephemerides?: EphemerisRef[]
  regionLayers?: RegionLayer[]
  regionAssignments?: RegionAssignment[]
  /** World this pack belongs to (see `defineWorld`). */
  world?: string
  /** Set on a pack whose items may be in outline form (see `outlineContentPack`). */
  outline?: PackOutline
  /** 0.17.0: what reader text the pack may carry; unset, any. */
  textPolicy?: PackTextPolicy
}
/**
 * A pack that carries names only (0.17.0): a map-only atlas. Validation and the audit report
 * every reader text (entity `summary` and `body`, event `summary`, relation `explanation`, name
 * record `note`, placement `note`, quoted claims) and any name, title, label, alias or text
 * attribute longer than one line of `maxLine` characters (default 80) or with a line break.
 * Claim statements may be longer (notes on how the map was drawn) but must be one line.
 *
 * 0.25.0 (sagan4), stricter by default: events (a chronicle) and lineage trees are reported, a
 * name, title or label that reads like a sentence (`readsLikeSentence`) is reported, and an
 * object attribute must be a text by language (its keys language tags: a `{note: …}` is not).
 * `allow` lifts each of these: `allow: ['events', 'trees', 'sentences', 'attribute-objects']` is
 * the 0.24 policy.
 */
export interface PackTextPolicy {mode: 'names-only'; maxLine?: number; allow?: readonly NamesOnlyAllowance[]}
/** What a names-only policy may let through that 0.25.0 forbids by default (`PackTextPolicy.allow`). */
export type NamesOnlyAllowance = 'events' | 'trees' | 'sentences' | 'attribute-objects'
/**
 * Marks a pack whose items are carried to be listed, searched, placed and dated, without their
 * evidence and long text. Nothing follows from what such an item lacks: an empty `claims` list
 * there means "not carried", never "unsupported". The full items are in the pack named by `of`.
 */
export interface PackOutline {
  /** Id of the pack the outline was made from. */
  of: string
}

/** Time scales for instants: civil UTC, atomic TAI, terrestrial TT and barycentric dynamical TDB (ephemerides). */
export type InstantScale = 'UTC' | 'TAI' | 'TT' | 'TDB'
/**
 * A reference to an external ephemeris (a SPICE SPK kernel, a Horizons query, a TLE set). The
 * library records and validates the reference and its coverage; it does not read kernels.
 */
export interface EphemerisRef {
  id: string
  kind: 'spk' | 'horizons' | 'tle' | (string & {})
  /** NAIF id or name of the target and the centre. */
  target: string
  center: string
  /** Id of an `inertial` frame of the world. */
  frame: string
  url?: string
  file?: string
  sha256?: string
  /** ISO instants in `scale` (SPK coverage is usually TDB). */
  coverage: {start: string; end: string; scale: InstantScale}
  claims: string[]
}
