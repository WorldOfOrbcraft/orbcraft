import type {Geometry, LineString} from 'geojson'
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
}
export type AgeUnit = 'Ga' | 'Ma' | 'ka' | 'a BP' | 'BCE/CE'
export type DateQualifier = 'exact' | 'approximate' | 'before' | 'after' | 'disputed' | 'undated'
/** One of several published datings for the same thing (editions, retcons, competing studies). */
export interface Dating {id: string; label: LocalizedText; time: AgeInterval; version?: string; preferred?: boolean; claims: string[]}

/**
 * A calendar shows axis values. `scaled`: value / factor (Ma, ka, a BP; larger is older).
 * `year-count`: year = epochOffset - value, with era labels (CE/BCE, IC, TA...).
 */
export type Calendar =
  | {id: string; kind: 'scaled'; label: LocalizedText; unit: LocalizedText; factor: number; digits?: number}
  | {id: string; kind: 'year-count'; label: LocalizedText; era: LocalizedText; eraBefore?: LocalizedText; epochOffset: number; noYearZero?: boolean; gregorianDays?: boolean}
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
  title: string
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
export interface ClaimLink {sourceId: string; relation: ClaimRelation; pages?: string; table?: string; figure?: string; quote?: string}
/** Scientific data, authored settings and illustrative material stay distinct. */
export type ClaimNature = 'scientific' | 'editorial' | 'illustrative'
export type Confidence = 'high' | 'medium' | 'low' | 'contested'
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
  regions?: string[]
  participants?: Participant[]
  /** Outcome per side or overall, e.g. "decisive victory" with its evidence. */
  outcome?: {label: LocalizedText; victor?: string; claims?: string[]}
  measures?: Measure[]
  causes?: Hypothesis[]
  recovery?: Measure[]
  claims: string[]
  sameAs?: SameAs
}

/** `frame` names a world frame (planet, plane, galaxy); omitted means the leg's or world's primary frame. */
export interface PlaceRef {kind: 'place'; position: LonLat; label?: LocalizedText; ref?: ContentRef; frame?: string}
export interface AreaRef {kind: 'area'; geometry: Geometry; label?: LocalizedText; ref?: ContentRef; frame?: string}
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
  shape: 'sphere' | 'plane' | 'inertial'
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
 *   parent's `radiusM`.
 * - `affine`: a plane child in a plane parent: the child's [0, 0] is at `origin` of the parent, a
 *   child unit is `scale` parent units, and the child's axes are turned `rotation` degrees
 *   counter-clockwise (default 0).
 * - `body`: the child is a body (a planet in a system plane) that is one point of the parent, at
 *   `position`; positions on it go up to that point and nothing comes down.
 */
export type FrameLink =
  | {kind: 'local-plane'; projection: 'azimuthal-equidistant' | 'orthographic' | 'azimuthal-equal-area' | 'stereographic' | 'gnomonic'; center: LonLat; origin?: LonLat; metresPerUnit: number; rotation?: number}
  | {kind: 'affine'; origin: LonLat; scale: number; rotation?: number}
  | {kind: 'body'}

/**
 * Where a name comes from: `original` in the language the work was written in; `official` from
 * the rights holder's own translation or localisation; `published` from another published
 * translation; `customary` in common use without a single source; `editorial` coined by this
 * site's editors and found in no published source.
 */
export type NameStanding = 'original' | 'official' | 'published' | 'customary' | 'editorial'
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
  regions?: string[]
  attributes?: Record<string, AttributeValue>
  claims: string[]
  sameAs?: SameAs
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
}
export interface Region {
  id: string
  ref?: ContentRef
  name: LocalizedText
  parent?: string
  kind?: 'land' | 'water' | 'space' | (string & {})
  geometry: import('geojson').Polygon | import('geojson').MultiPolygon
  attributes?: Record<string, AttributeValue>
  claims?: string[]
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
}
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
