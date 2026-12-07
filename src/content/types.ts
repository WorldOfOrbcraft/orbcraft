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
  display?: AgeUnit
}
export type AgeUnit = 'Ga' | 'Ma' | 'ka' | 'a BP' | 'BCE/CE'

/**
 * Time axis of a pack. Earth packs use a BP. Fictional settings declare their own calendar:
 * values are still stored as "larger is older" (`axis = epochOffset - year`), so every
 * interval, scale and ledger helper works unchanged, and nothing maps them to Earth ages.
 */
export type TimeAxis =
  | {kind: 'earth-bp'}
  | {kind: 'fictional'; id: string; label: LocalizedText; era: LocalizedText; eraBefore?: LocalizedText; epochOffset?: number; note?: LocalizedText}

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
  subject: ContentRef
  statement: LocalizedText
  nature: ClaimNature
  confidence: Confidence
  links: ClaimLink[]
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
  nature: 'chronostratigraphic' | 'climatostratigraphic' | 'archaeological' | 'historical'
  source: string
  units: ChronoUnit[]
}

export type EventKind =
  | 'extinction' | 'bottleneck' | 'radiation' | 'origin' | 'climate' | 'volcanic' | 'impact'
  | 'sea-level' | 'admixture' | 'cultural-transition' | 'epidemic' | 'dispersal' | 'anoxia'
export type ParticipantRole = 'affected' | 'survivor' | 'radiated' | 'source' | 'target' | 'carrier' | 'context'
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
  phases?: EventPhase[]
  boundary?: {scale: string; unitId: string}
  footprint?: Geometry
  regions?: string[]
  participants?: {ref: ContentRef; label?: LocalizedText; role: ParticipantRole}[]
  measures?: Measure[]
  causes?: Hypothesis[]
  recovery?: Measure[]
  claims: string[]
  sameAs?: SameAs
}

export interface PlaceRef {kind: 'place'; position: LonLat; label?: LocalizedText; ref?: ContentRef}
export interface AreaRef {kind: 'area'; geometry: Geometry; label?: LocalizedText; ref?: ContentRef}
export type RouteStatus = 'evidenced-waypoints' | 'inferred' | 'schematic'
/** Coordinate frame of the stored positions. Deep-time legs name the reconstruction used for display. */
export type ContentFrame = 'present-day' | {model: string; ageMa: number}
export interface DispersalLeg {
  id: string
  from: PlaceRef | AreaRef
  to: PlaceRef | AreaRef
  time: AgeInterval
  via?: PlaceRef[]
  route?: LineString
  routeStatus: RouteStatus
  corridorKm?: number
  mode?: 'overland' | 'coastal' | 'maritime' | 'unknown'
  frame: ContentFrame
  claims: string[]
}
export type DispersalSubjectKind = 'taxon' | 'population' | 'ancestry' | 'haplogroup' | 'language' | 'culture' | 'technology'
export interface Dispersal {
  id: string
  ref: ContentRef
  title: LocalizedText
  subject: ContentRef
  subjectKind: DispersalSubjectKind
  legs: DispersalLeg[]
  claims: string[]
}

export type LineageKind = 'phylogeny' | 'y-haplogroup' | 'mt-haplogroup' | 'language-family'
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
}
