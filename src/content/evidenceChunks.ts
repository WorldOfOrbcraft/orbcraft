import {sha256Hex} from '../data/sha256'
import {serializeContentPack} from './pack'
import {CONTENT_PACK_FORMAT, type Claim, type ContentPack, type ContentRef, type SourceRecord} from './types'

/**
 * `/content/evidence-chunks` (0.19.0): the evidence of a pack (its claims and their sources)
 * beside an outline, in chunks a page fetches by claim id or by subject. An outline
 * (`outlineContentPack`) leaves claims out; a page that shows "where is this name from" needs a
 * few claims at a time, not the whole evidence file.
 *
 * The default scheme needs no index: a claim's chunk is `fnv1a32(claim id) mod buckets` (FNV-1a,
 * 32 bits, over the UTF-16 code units of the id; `evidenceBucket`), so the manifest holds only the
 * number of buckets and each chunk's digest. Extension point: `chunkOf` groups claims any other way
 * (by subject, by source, by page); the manifest then carries the claim index. Each chunk is a
 * content pack named `<pack id>#evidence-<chunk>` with its claims and the sources they cite, so it
 * validates on its own and `fillContentOutline` merges it into the outline like any other chunk.
 * Nothing here modifies its input.
 */

export const EVIDENCE_MANIFEST_FORMAT = 'orbcraft.evidence-manifest/v1'
/** Id of the chunk of shared sources (0.20.0). */
const SOURCES_CHUNK = 'sources'

export interface EvidenceSplitOptions {
  /** Buckets of the hash scheme; default enough for `targetClaims` claims each (at least 1). */
  buckets?: number
  /** Claims per bucket the default number of buckets aims at. Default 400. */
  targetClaims?: number
  /** Another grouping: the chunk id of each claim (then the manifest carries `claims`, the index). */
  chunkOf?: (claim: Claim) => string
  /** With true, the manifest carries `subjects`: for each subject ref, the chunks with claims about it. */
  subjects?: boolean
  /**
   * 0.20.0: `inline` (default) repeats in each chunk the sources its claims cite, so that each
   * validates alone; `shared` writes the cited sources once, in a chunk of their own
   * (`manifest.sources`, id `sources`), and the claim chunks carry none: the chunks together are
   * no larger than one evidence file, and a page fetches the sources chunk once.
   */
  sources?: 'inline' | 'shared'
}
export interface EvidenceChunkEntry {
  id: string
  claims: number
  sources: number
  /** UTF-8 bytes and SHA-256 of `serializeContentPack(chunk)`. */
  bytes: number
  sha256: string
}
export interface EvidenceManifest {
  format: typeof EVIDENCE_MANIFEST_FORMAT
  pack: {id: string; version: string}
  /** `hash`: the chunk of a claim is `String(evidenceBucket(id, buckets))`; `index`: look it up in `claims`. */
  scheme: 'hash' | 'index'
  buckets?: number
  chunks: EvidenceChunkEntry[]
  claims?: Record<string, string>
  subjects?: Record<ContentRef, string[]>
  /** 0.20.0: the chunk of the sources, when they are shared (`sources: 'shared'`). */
  sources?: EvidenceChunkEntry
}

/** FNV-1a (32 bits) of a string's UTF-16 code units, modulo `buckets`: the chunk of a claim id in the hash scheme. */
export function evidenceBucket(id: string, buckets: number): number {
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193)}
  return (h >>> 0) % buckets
}

const own = (record: Record<string, unknown>, key: string, value: unknown) => Object.defineProperty(record, key, {value, enumerable: true, writable: true, configurable: true})

/**
 * Splits the evidence of a pack into chunks and writes their manifest (0.19.0). Chunks are keyed
 * and ordered by chunk id (hash buckets by number); claims keep pack order and each chunk carries
 * the sources its claims cite (in pack order). Every claim is in exactly one chunk. Buckets that
 * get no claim are left out of `chunks` (a lookup that lands on one finds nothing).
 */
export async function splitEvidence(pack: ContentPack, options: EvidenceSplitOptions = {}): Promise<{chunks: Map<string, ContentPack>; manifest: EvidenceManifest}> {
  const claims = pack.claims ?? []
  const buckets = options.chunkOf ? undefined : Math.max(1, Math.floor(options.buckets ?? Math.ceil(claims.length / Math.max(1, options.targetClaims ?? 400))))
  const groups = new Map<string, Claim[]>()
  const index: Record<string, string> | undefined = options.chunkOf ? {} : undefined
  const subjects = options.subjects ? new Map<ContentRef, Set<string>>() : undefined
  for (const claim of claims) {
    const id = options.chunkOf ? options.chunkOf(claim) : String(evidenceBucket(claim.id, buckets!))
    const group = groups.get(id)
    if (group) group.push(claim); else groups.set(id, [claim])
    if (index && !Object.hasOwn(index, claim.id)) own(index, claim.id, id)
    if (subjects) {let set = subjects.get(claim.subject); if (!set) subjects.set(claim.subject, set = new Set()); set.add(id)}
  }
  const ids = [...groups.keys()].sort(buckets ? (a, b) => +a - +b : (a, b) => a < b ? -1 : a > b ? 1 : 0)
  const sourceAt = new Map<string, number>()
  ;(pack.sources ?? []).forEach((s, i) => {if (!sourceAt.has(s.id)) sourceAt.set(s.id, i)})
  const shared = options.sources === 'shared'
  if (shared && groups.has(SOURCES_CHUNK)) throw new RangeError(`splitEvidence: chunk id ${SOURCES_CHUNK} is kept for the shared sources`)
  const chunks = new Map<string, ContentPack>(), entries: EvidenceChunkEntry[] = []
  const encoder = new TextEncoder()
  const all = shared ? new Set<number>() : undefined
  const write = async (id: string, sources: SourceRecord[], list: Claim[]) => {
    const chunk: ContentPack = {
      format: CONTENT_PACK_FORMAT, id: `${pack.outline?.of ?? pack.id}#evidence-${id}`, version: pack.version, producer: pack.producer, generatedAt: pack.generatedAt,
      ...(pack.world !== undefined ? {world: pack.world} : {}), ...(pack.license !== undefined ? {license: pack.license} : {}),
      sources, claims: list,
    }
    chunks.set(id, chunk)
    const bytes = encoder.encode(serializeContentPack(chunk))
    return {id, claims: list.length, sources: sources.length, bytes: bytes.length, sha256: await sha256Hex(bytes)}
  }
  for (const id of ids) {
    const list = groups.get(id)!
    const wanted = all ?? new Set<number>()
    for (const claim of list) for (const link of claim.links) {const at = sourceAt.get(link.sourceId); if (at !== undefined) wanted.add(at)}
    entries.push(await write(id, shared ? [] : [...wanted].sort((a, b) => a - b).map(i => pack.sources[i]), list))
  }
  const sourcesEntry = all ? await write(SOURCES_CHUNK, [...all].sort((a, b) => a - b).map(i => pack.sources[i]), []) : undefined
  const manifest: EvidenceManifest = {format: EVIDENCE_MANIFEST_FORMAT, pack: {id: pack.outline?.of ?? pack.id, version: pack.version}, scheme: buckets ? 'hash' : 'index', chunks: entries}
  if (buckets) manifest.buckets = buckets
  if (index) manifest.claims = index
  if (sourcesEntry) manifest.sources = sourcesEntry
  if (subjects) {
    const record: Record<string, string[]> = {}
    for (const ref of [...subjects.keys()].sort((a, b) => a < b ? -1 : a > b ? 1 : 0)) own(record, ref, [...subjects.get(ref)!].sort((a, b) => buckets ? +a - +b : a < b ? -1 : a > b ? 1 : 0))
    manifest.subjects = record
  }
  return {chunks, manifest}
}

/** The chunk holding a claim by the manifest's scheme, or undefined when no chunk holds it. */
export function evidenceChunkOf(manifest: EvidenceManifest, claimId: string): EvidenceChunkEntry | undefined {
  const id = manifest.scheme === 'hash' ? String(evidenceBucket(claimId, manifest.buckets ?? 1)) : manifest.claims && Object.hasOwn(manifest.claims, claimId) ? manifest.claims[claimId] : undefined
  return id === undefined ? undefined : manifest.chunks.find(c => c.id === id)
}

export interface Evidence {
  claims: Claim[]
  /** The sources those claims cite, each once. */
  sources: SourceRecord[]
  /** Ids asked for that no chunk holds. */
  missing: string[]
}
export interface EvidenceLoader {
  /** The claims of these ids and their sources; each chunk is fetched once (concurrent calls share it). */
  claims(ids: readonly string[]): Promise<Evidence>
  /** Every claim about a subject (needs a manifest written with `subjects: true`). */
  about(ref: ContentRef): Promise<Evidence>
  /** Chunks fetched so far. */
  readonly loaded: ReadonlyMap<string, ContentPack>
}

/**
 * Evidence on demand from a manifest (0.19.0). `fetchChunk` gets the chunk entry (its id and
 * SHA-256, e.g. for a content-addressed URL) and returns the chunk pack; a chunk whose fetch fails
 * is forgotten so that a later call tries again.
 */
export function createEvidenceLoader(manifest: EvidenceManifest, fetchChunk: (entry: EvidenceChunkEntry) => Promise<ContentPack>): EvidenceLoader {
  if (manifest?.format !== EVIDENCE_MANIFEST_FORMAT) throw new TypeError(`not an evidence manifest: ${manifest?.format}`)
  const pending = new Map<string, Promise<ContentPack>>(), loaded = new Map<string, ContentPack>()
  const byId = new Map<string, Map<string, Claim>>(), sourceById = new Map<string, SourceRecord>()
  const chunk = (entry: EvidenceChunkEntry) => {
    let p = pending.get(entry.id)
    if (!p) {
      p = fetchChunk(entry).then(pack => {
        loaded.set(entry.id, pack); byId.set(entry.id, new Map(pack.claims.map(c => [c.id, c])))
        for (const s of pack.sources) if (!sourceById.has(s.id)) sourceById.set(s.id, s)
        return pack
      })
      p.catch(() => pending.delete(entry.id))
      pending.set(entry.id, p)
    }
    return p
  }
  const collect = (claims: Claim[], missing: string[]): Evidence => {
    const sources: SourceRecord[] = [], seen = new Set<string>()
    for (const claim of claims) for (const link of claim.links) {
      if (seen.has(link.sourceId)) continue
      seen.add(link.sourceId)
      const s = sourceById.get(link.sourceId)
      if (s) sources.push(s)
    }
    return {claims, sources, missing}
  }
  return {
    loaded,
    async claims(ids) {
      const where = ids.map(id => ({id, entry: evidenceChunkOf(manifest, id)}))
      const entries = new Set(where.flatMap(w => w.entry ? [w.entry] : []))
      if (manifest.sources && entries.size) entries.add(manifest.sources)
      await Promise.all([...entries].map(chunk))
      const claims: Claim[] = [], missing: string[] = []
      for (const {id, entry} of where) {const c = entry && byId.get(entry.id)?.get(id); if (c) claims.push(c); else missing.push(id)}
      return collect(claims, missing)
    },
    async about(ref) {
      if (!manifest.subjects) throw new Error('the evidence manifest has no subject index (write it with subjects: true)')
      const ids = Object.hasOwn(manifest.subjects, ref) ? manifest.subjects[ref] : []
      const entries = ids.flatMap(id => manifest.chunks.filter(c => c.id === id))
      const packs = await Promise.all(entries.map(chunk))
      if (manifest.sources && entries.length) await chunk(manifest.sources)
      return collect(packs.flatMap(p => p.claims.filter(c => c.subject === ref)), [])
    },
  }
}
