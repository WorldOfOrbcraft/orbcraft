/**
 * Barycentric J2000 state vectors for every natural Solar body at one TDB epoch.
 *
 * Inputs are read only from a Solar checkout (SOLAR_ROOT, default
 * D:/repo/solar-clean): its full ephemeris manifest, the SPK files it names and
 * the Solar content pack. Evaluation uses Solar's own DAF/SPK reader
 * (`SpkKernel`) and Solar's pool resolver (`createKernelResolver`) to choose
 * the source segment chain. Each chain link is then evaluated with that same
 * reader and summed in the SPK's own J2000 frame, so no ecliptic round trip
 * is introduced. Every kernel byte stream is checked against the manifest
 * SHA-256 before it is parsed.
 *
 * Usage: rtk bun tools/solar/states/build.ts [--epoch-jd 2461041.5]
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bodyGravity } from '../../../src/geodesy/bodyGravity.ts'

const SOLAR_ROOT = resolve(process.env.SOLAR_ROOT ?? 'D:/repo/solar-clean')
const here = dirname(fileURLToPath(import.meta.url))
const ORBCRAFT = resolve(here, '../../..')
const OUT_DIR = join(ORBCRAFT, 'public/packs/solar/states')
const LOCAL_DIR = join(ORBCRAFT, '.local/solar-source/states')

const { SpkKernel } = await import(join(SOLAR_ROOT, 'src/engine/ephemeris/spk.ts'))
const { createKernelResolver, toEcliptic } = await import(join(SOLAR_ROOT, 'src/engine/ephemeris/kernelPool.ts'))

const args = process.argv.slice(2)
const epochArg = args.indexOf('--epoch-jd')
const EPOCH_JD = epochArg >= 0 ? Number(args[epochArg + 1]) : 2461041.5
if (!Number.isFinite(EPOCH_JD)) throw new Error('Invalid --epoch-jd')
// TDB Julian date -> TDB seconds past J2000 (JD 2451545.0 TDB). Exact for
// half-day epochs; no leap-second or UTC conversion is involved.
const ET = (EPOCH_JD - 2451545.0) * 86400
if (!Number.isSafeInteger(ET)) throw new Error('Epoch must map to an integral ET second for exact reproduction')

// NAIF ECLIPJ2000 (frame 17) is J2000 rotated about +X by the IAU 1976
// obliquity at J2000, 84381.448 arcsec. Applied only when a selected segment
// is stored in frame 17.
const OBLIQUITY = (84381.448 / 3600) * Math.PI / 180
const toJ2000 = (v: number[], frame: number) => {
  if (frame === 1) return v
  if (frame !== 17) throw new Error(`Unsupported SPK frame ${frame}`)
  const c = Math.cos(OBLIQUITY), s = Math.sin(OBLIQUITY)
  return [v[0], c * v[1] - s * v[2], s * v[1] + c * v[2]]
}

type ManifestFile = {
  id: string; path: string; sha256: string; bytes: number; targets: number[]
  startEt: number; endEt: number; source: string; sourceIdentity?: unknown
  dependencyOnly?: boolean; solutionKernelIds?: string[]; solution?: string
  supplementalSource?: unknown; sourceBoundary?: unknown
}

const git = (...a: string[]) => execFileSync('git', ['-C', SOLAR_ROOT, ...a], { encoding: 'utf8' }).trim()
const solarCommit = git('rev-parse', 'HEAD')
const solarBranch = git('rev-parse', '--abbrev-ref', 'HEAD')
const solarDirty = git('status', '--porcelain', '--untracked-files=no') !== ''
if (solarDirty && !process.env.ALLOW_DIRTY_SOLAR) throw new Error('Solar checkout has tracked modifications; refusing to build')

const sha256File = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')
const manifestPath = join(SOLAR_ROOT, 'src/data/ephemeris-manifest-full.json')
const packPath = join(SOLAR_ROOT, 'public/packs/solar.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { id: string; profile: string; schemaVersion: number; contract: string; files: ManifestFile[] }
const pack = JSON.parse(readFileSync(packPath, 'utf8'))

// Load every manifest kernel in manifest order after verifying its bytes.
const loaded: { id: string; kernel: any; sha256: string; solutionKernelIds?: string[]; dependencyOnly?: boolean }[] = []
const fileById = new Map<string, ManifestFile>()
for (const file of manifest.files) {
  const bytes = readFileSync(join(SOLAR_ROOT, 'public/data/ephemerides', file.path))
  if (bytes.byteLength !== file.bytes) throw new Error(`${file.id}: size ${bytes.byteLength} != manifest ${file.bytes}`)
  const digest = createHash('sha256').update(bytes).digest('hex')
  if (digest !== file.sha256) throw new Error(`${file.id}: SHA-256 mismatch`)
  const kernel = new SpkKernel(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  fileById.set(file.id, file)
  loaded.push({ id: file.id, kernel, sha256: digest, solutionKernelIds: file.solutionKernelIds, dependencyOnly: file.dependencyOnly })
}
const kernelById = new Map(loaded.map(k => [k.id, k]))
const resolver = createKernelResolver(loaded, ET)

const covers = (k: typeof loaded[number], target: number) => k.kernel.segments.some((s: any) => s.target === target && s.startEt <= ET && s.endEt >= ET)
/** Same root selection as Solar's resolver: last non-dependency file covering the target. */
const rootFor = (target: number, list = loaded) => {
  for (let i = list.length - 1; i >= 0; i--) if (!list[i].dependencyOnly && covers(list[i], target)) return list[i]
  return undefined
}
const legacyIds = loaded.filter(k => !k.dependencyOnly && k.solutionKernelIds === undefined).map(k => k.id)
const poolKeyFor = (root: typeof loaded[number] | undefined) => !root || root.solutionKernelIds === undefined ? 'legacy' : `root:${root.id}`
const pools: Record<string, string[]> = {}
const registerPool = (key: string) => {
  if (pools[key]) return
  pools[key] = key === 'legacy' ? legacyIds : [...kernelById.get(key.slice(5))!.solutionKernelIds!, key.slice(5)]
}

/** Sum the resolver's selected chain in J2000, link by link. */
function chainState(chain: readonly any[]) {
  const p = [0, 0, 0], v = [0, 0, 0]
  const links: { p: number[]; v: number[] }[] = []
  for (const link of chain) {
    const k = kernelById.get(link.kernelId)!
    const s = k.kernel.evaluate(link.target, ET)
    if (!s || s.center !== link.center || s.frame !== link.frame) throw new Error(`Chain link ${link.kernelId}/${link.target} does not reproduce`)
    const dp = toJ2000([s.position.x, s.position.y, s.position.z], s.frame)
    const dv = toJ2000([s.velocity.x, s.velocity.y, s.velocity.z], s.frame)
    for (let i = 0; i < 3; i++) { p[i] += dp[i]; v[i] += dv[i] }
    links.push({ p: dp, v: dv })
  }
  return { p, v, links }
}

// NAIF small-body systems (NAIF IDs Required Reading; CSPICE N0067 built-in names 20065803 DIDYMOS
// BARYCENTER / 920065803 DIDYMOS / 120065803 DIMORPHOS and 20000617 PATROCLUS BARYCENTER / 920000617
// PATROCLUS / 120000617 MENOETIUS; gm_de440 headers "primary Haumea= 920136108"): 9XXXXXXXX is the
// primary body, the 8-digit XXXXXXXX (2XXXXXXX or 5XXXXXXX) is the system barycentre and 1XXXXXXXX,
// 2XXXXXXXX, ... are satellites. The JPL kernels agree: every system segment table stores 9XXXXXXXX and
// the satellites relative to XXXXXXXX, and only XXXXXXXX relative to the Sun. 1-9 are planetary system
// barycentres. An 8-digit code is a system barycentre only when its 9-prefixed primary exists, here
// shown by a loaded segment 9XXXXXXXX -> XXXXXXXX or by a gm_de440 key (the library's bodyGravity).
const segmentLinks = new Set<string>()
for (const k of loaded) for (const s of k.kernel.segments) segmentLinks.add(`${s.target}>${s.center}`)
type SystemRole = { role: 'body' | 'primary' | 'system-barycentre'; bodyNaif: number; systemNaif?: number; evidence: string[] }
function systemRole(naif: number): SystemRole {
  if (naif >= 1 && naif <= 9) return { role: 'system-barycentre', bodyNaif: naif, systemNaif: naif, evidence: ['NAIF planetary system barycentre'] }
  if (naif >= 900_000_000 && naif < 1_000_000_000) {
    const system = naif - 900_000_000
    const evidence = ['NAIF rule: 9XXXXXXXX is the primary']
    if (segmentLinks.has(`${naif}>${system}`)) evidence.push(`SPK segment ${naif} -> ${system}`)
    if (bodyGravity(naif)?.kind === 'minor-planet-primary') evidence.push(`gm_de440 BODY${naif}_GM`)
    return { role: 'primary', bodyNaif: naif, systemNaif: system, evidence }
  }
  if (naif >= 20_000_001 && naif < 100_000_000) {
    const primary = 900_000_000 + naif
    const evidence: string[] = []
    if (segmentLinks.has(`${primary}>${naif}`)) evidence.push(`SPK segment ${primary} -> ${naif}`)
    if (bodyGravity(naif)?.kind === 'system-barycenter') evidence.push(`gm_de440 defines primary BODY${primary}_GM`)
    if (evidence.length) return { role: 'system-barycentre', bodyNaif: primary, systemNaif: naif, evidence }
  }
  return { role: 'body', bodyNaif: naif, evidence: [] }
}

const entityById = new Map<string, any>(pack.entities.map((e: any) => [e.id, e]))
const records: any[] = []
const gaps: any[] = []
const identityCorrections: any[] = []
const systems: any[] = []
const nonBodyFrames: any[] = []
const manifestIdentities: any[] = []
let ecliptic = 0
let usedFrame17 = 0
/** A pack body without sameAs.naif may still be named by a manifest kernel
 * whose recorded Horizons header carries the body's name and SPK target. */
function manifestIdentity(entity: any) {
  const name = entity?.name?.en
  if (!name) return undefined
  const hits = manifest.files.filter((f: any) => Number.isSafeInteger(f.sourceIdentity?.target) && typeof f.sourceIdentity?.solution === 'string' &&
    new RegExp(`^JPL/HORIZONS\\s+${String(f.sourceIdentity.designation ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+${name}\\b`, 'm').test(f.sourceIdentity.solution))
  const targets = [...new Set(hits.map((f: any) => f.sourceIdentity.target as number))]
  return targets.length === 1 ? { naif: targets[0], files: hits.map((f: any) => f.id) } : undefined
}
for (const frame of pack.frames) {
  const entity = entityById.get(frame.id)
  if (!entity && frame.shape === 'inertial') { nonBodyFrames.push({ id: frame.id, center: frame.center, axes: frame.axes, reason: 'SPK reference frame, not a physical body' }); continue }
  if (entity?.type === 'spacecraft') continue
  let packNaif: number
  if (!entity || entity.sameAs?.naif == null) {
    const found = manifestIdentity(entity)
    if (!found) { gaps.push({ id: frame.id, reason: 'no-naif-identity', detail: 'The pack gives no NAIF identity and no manifest kernel names this body; no SPK target can be chosen.' }); continue }
    manifestIdentities.push({ id: frame.id, naif: found.naif, files: found.files, reason: 'Pack entity has no sameAs.naif; the manifest Horizons source header names this body with this SPK target.' })
    packNaif = found.naif
  } else packNaif = Number(entity.sameAs.naif)
  const identity = entity?.sameAs?.naif == null ? 'manifest-horizons-header' : 'pack-sameAs'
  const role = systemRole(packNaif)
  if (packNaif >= 1 && packNaif <= 9) throw new Error(`${frame.id}: pack names planetary system barycentre ${packNaif} as a body`)
  const bodyNaif = role.bodyNaif
  const systemNaif = role.systemNaif
  if (bodyNaif !== packNaif) {
    if (role.role !== 'system-barycentre' || packNaif <= 9) throw new Error(`${frame.id}: unexpected identity ${packNaif}`)
    identityCorrections.push({ id: frame.id, packNaif, bodyNaif, evidence: role.evidence, reason: `Pack sameAs ${packNaif} is the system barycentre; the body itself is the primary ${bodyNaif}.` })
  }
  // Evaluate the body itself. Only when no loaded kernel has the body at all is the system barycentre
  // given, and then it is marked as such, never as the body.
  let naif = bodyNaif
  let target: 'body' | 'system-barycentre' = 'body'
  if (!rootFor(bodyNaif) && systemNaif !== undefined && systemNaif > 9 && rootFor(systemNaif) && !loaded.some(k => k.kernel.segments.some((s: any) => s.target === bodyNaif))) {
    naif = systemNaif
    target = 'system-barycentre'
  }
  const root = rootFor(naif)
  if (!root) {
    const anywhere = loaded.filter(k => k.kernel.segments.some((s: any) => s.target === naif))
    gaps.push({ id: frame.id, naif, ...(systemNaif !== undefined && systemNaif !== naif ? { systemNaif } : {}), ...(packNaif !== naif ? { packNaif } : {}), reason: anywhere.length ? 'no-segment-at-epoch' : 'no-spk-target', detail: anywhere.length ? `SPK segments exist only outside ET ${ET}: ${anywhere.map(k => k.id).join(', ')}` : `No file in ${manifest.id} contains NAIF ${naif}${systemNaif !== undefined && systemNaif !== naif ? ` or its system barycentre ${systemNaif}` : ''}.` })
    continue
  }
  const chain = resolver.sourceChain(naif)
  if (!chain || !chain.length || chain[chain.length - 1].center !== 0) {
    gaps.push({ id: frame.id, naif, reason: 'chain-does-not-reach-ssb', detail: `Selected root ${root.id} has no complete center chain to the SSB in its declared pool.` })
    continue
  }
  const poolKey = poolKeyFor(root)
  registerPool(poolKey)
  const { p, v, links } = chainState(chain)
  if (role.role === 'primary' && target === 'body') {
    // The primary must hang off its own system barycentre in the same kernel.
    if (chain[0].center !== systemNaif || chain.length < 2 || chain[1].target !== systemNaif || chain[1].kernelId !== chain[0].kernelId)
      throw new Error(`${frame.id}: primary ${naif} is not stored relative to ${systemNaif} in one kernel`)
    systems.push({ id: frame.id, primary: naif, system: systemNaif, kernel: chain[0].kernelId, offsetKm: links[0].p, offsetKmS: links[0].v })
  }
  if (chain.some((l: any) => l.frame === 17)) usedFrame17++
  // Internal consistency: Solar's own barycentric result is in ECLIPJ2000.
  const solar = resolver.barycentric(naif)
  const pe = toEcliptic({ x: p[0], y: p[1], z: p[2] }, 1)
  const d = Math.hypot(pe.x - solar.position.x, pe.y - solar.position.y, pe.z - solar.position.z)
  ecliptic = Math.max(ecliptic, d)
  const rootFile = fileById.get(root.id)!
  records.push({
    id: frame.id,
    naif,
    target,
    ...(bodyNaif !== naif ? { bodyNaif } : {}),
    ...(systemNaif !== undefined ? { systemNaif } : {}),
    ...(packNaif !== bodyNaif ? { packNaif } : {}),
    identity,
    type: entity.type,
    name: entity.name?.en,
    positionKm: p,
    velocityKmS: v,
    source: {
      root: root.id,
      ...(rootFile.solution ? { solution: rootFile.solution } : {}),
      pool: poolKey,
      chain: chain.map((l: any) => ({ kernel: l.kernelId, target: l.target, center: l.center, frame: l.frame === 1 ? 'J2000' : l.frame === 17 ? 'ECLIPJ2000' : l.frame, spkType: l.type, segmentEt: [l.startEt, l.endEt] })),
    },
  })
}

// Kernels referenced by any record chain or pool.
const usedKernelIds = new Set<string>()
for (const r of records) for (const l of r.source.chain) usedKernelIds.add(l.kernel)
const chainKernels = Object.fromEntries([...usedKernelIds].sort().map(id => {
  const f = fileById.get(id)!
  return [id, { path: `public/data/ephemerides/${f.path}`, sha256: f.sha256, bytes: f.bytes, source: f.source, ...(f.sourceIdentity ? { sourceIdentity: f.sourceIdentity } : {}), ...(f.solution ? { solution: f.solution } : {}), coverageEt: [f.startEt, f.endEt] }]
}))

// Alternative source solutions that also cover a target: evaluate each in its
// own declared pool by making it the last (highest-priority) root. The spread
// is a solution-to-solution difference, not an error bound.
const alternatives: any[] = []
for (const r of records) {
  const roots = loaded.filter(k => !k.dependencyOnly && covers(k, r.naif) && k.id !== r.source.root)
  for (const alt of roots) {
    const list = [...loaded.filter(k => k.id !== alt.id), alt]
    const res = createKernelResolver(list, ET)
    const chain = res.sourceChain(r.naif)
    if (!chain) { alternatives.push({ id: r.id, naif: r.naif, root: alt.id, status: 'no-complete-chain' }); continue }
    const { p, v } = chainState(chain)
    alternatives.push({ id: r.id, naif: r.naif, root: alt.id, solution: fileById.get(alt.id)!.solution ?? null,
      deltaPositionKm: Math.hypot(p[0] - r.positionKm[0], p[1] - r.positionKm[1], p[2] - r.positionKm[2]),
      deltaVelocityKmS: Math.hypot(v[0] - r.velocityKmS[0], v[1] - r.velocityKmS[1], v[2] - r.velocityKmS[2]) })
  }
}

const solarFileSha = (rel: string) => ({ path: rel, sha256: sha256File(join(SOLAR_ROOT, rel)) })
const catalog = {
  format: 'orbcraft.solar.states/v2',
  epochJd: EPOCH_JD,
  epochEt: ET,
  epochIso: 'TDB ' + new Date(Date.UTC(2000, 0, 1, 12) + ET * 1000).toISOString().replace('.000Z', ''),
  timeScale: 'TDB',
  frame: 'J2000',
  center: 0,
  centerName: 'Solar System Barycenter',
  units: { position: 'km', velocity: 'km/s' },
  correction: 'NONE (geometric states, no light-time or aberration)',
  provenance: {
    solarRepository: git('remote', 'get-url', 'origin'),
    solarBranch, solarCommit,
    manifest: { ...solarFileSha('src/data/ephemeris-manifest-full.json'), id: manifest.id, profile: manifest.profile, contract: manifest.contract },
    pack: { ...solarFileSha('public/packs/solar.json'), id: pack.id, version: pack.version },
    evaluator: [solarFileSha('src/engine/ephemeris/spk.ts'), solarFileSha('src/engine/ephemeris/spkType21.ts'), solarFileSha('src/engine/ephemeris/spkType17.ts'), solarFileSha('src/engine/ephemeris/kernelPool.ts')],
    method: 'Solar createKernelResolver selects the source root and center chain (last covering non-dependency kernel; explicit solution pools). Each chain link is evaluated with Solar SpkKernel.evaluate and summed in J2000. All manifest kernels pass SHA-256 before parsing.',
    builder: 'tools/solar/states/build.ts',
    verifier: 'tools/solar/states/verify.py (CSPICE via spiceypy)',
  },
  caveats: [
    'Different source solutions (DE440S, DE441, DE442, satellite and small-body fits) are combined per body through their declared dependency pools; the set is not one global dynamical fit.',
    'No numerical error bounds are claimed. Source coverage windows are not accuracy statements; see verification.json for solution-to-solution spreads where more than one source covers a body.',
    'NAIF small-body systems: 9XXXXXXXX is the primary body and the 8-digit XXXXXXXX the system barycentre (NAIF IDs; CSPICE N0067 names; gm_de440; the JPL segment tables). A record evaluates the body itself (target "body"). Only Didymos, whose Horizons kernel has no primary segment, is given as its system barycentre, with target "system-barycentre", bodyNaif and systemNaif.',
    'Several system kernels (Eris, Quaoar, Orcus, Salacia, Kagara, 1999 OJ4, 2003 UN284, 1998 WW31, 2001 QW322) store the primary at a zero offset from the barycentre; see systems[].offsetKm. That is the source model, not a measured offset, even where gm_de440 gives the satellite a non-zero GM (Quaoar, Orcus).',
  ],
  coverage: { packFrames: pack.frames.length, systemBarycentreRecords: records.filter(r => r.target === 'system-barycentre').length, systemPrimaries: systems.length, nonBodyFrames: nonBodyFrames.length, spacecraftFrames: pack.frames.filter((f: any) => entityById.get(f.id)?.type === 'spacecraft').length, naturalBodies: records.length + gaps.length, records: records.length, gaps: gaps.length },
  kernels: chainKernels,
  pools: Object.fromEntries(Object.entries(pools).map(([k, ids]) => [k, ids])),
  identityCorrections,
  systems,
  manifestIdentities,
  gaps,
  nonBodyFrames,
  records,
}

const verificationSeed = {
  epochEt: ET,
  internal: { maxEclipticDifferenceKm: ecliptic, recordsWithFrame17Links: usedFrame17, note: 'Max |R_ecl * x_J2000 - Solar barycentric(ECLIPJ2000)| over all records; checks the J2000 link sum against Solar\'s own resolver output.' },
  alternatives,
}

mkdirSync(OUT_DIR, { recursive: true })
mkdirSync(LOCAL_DIR, { recursive: true })
writeFileSync(join(OUT_DIR, 'catalog.json'), JSON.stringify(catalog, null, 1) + '\n')
writeFileSync(join(LOCAL_DIR, 'build-internal.json'), JSON.stringify(verificationSeed, null, 1) + '\n')
console.log(`records ${records.length}, gaps ${gaps.length}, identity corrections ${identityCorrections.length}, system primaries ${systems.length}, kernels ${usedKernelIds.size}, pools ${Object.keys(pools).length}, alternatives ${alternatives.length}, max ecliptic diff ${ecliptic.toExponential(3)} km, frame17 ${usedFrame17}`)
