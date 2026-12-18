/**
 * Builds src/solar/records.ts, the compact offline Solar System catalog shared by
 * Solar and Doomsday (see docs/solar-catalog.md).
 *
 *   rtk bun tools/solar/catalog.ts            # write src/solar/records.ts
 *   rtk bun tools/solar/catalog.ts --check    # rebuild in memory, fail unless byte-identical
 *
 * Inputs are only read:
 *   - Solar pack public/packs/solar.json from a clean Solar checkout (SOLAR_ROOT,
 *     default D:/repo/solar-clean, branch orbcraft-0.10, pinned by SHA-256);
 *   - Orbcraft public/packs/solar/{states,physical-parameters,moon-elements,small-bodies}/catalog.json.
 *
 * Body NAIF identities, system barycentres and state vectors come only from the states
 * catalog (tools/solar/states/build.ts), which evaluates every body, including the
 * 9XXXXXXXX primaries of small-body systems, as one SPK chain. This generator does not
 * evaluate kernels and does not reinterpret NAIF codes.
 *
 * Values already present in the library (gm_de440 GMs in src/geodesy/bodyGravity.ts and
 * pck00011 radii in src/geodesy/bodies.ts) are NOT copied: the generated rows store only
 * the NAIF key under which src/solar/catalog.ts looks them up at run time. Nothing is
 * estimated: a value absent from every source stays null.
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bodyGravity } from '../../src/geodesy/bodyGravity.ts'
import { bodyPresets } from '../../src/geodesy/bodies.ts'

const here = dirname(fileURLToPath(import.meta.url))
const ORBCRAFT = resolve(here, '../..')
const SOLAR_ROOT = resolve(process.env.SOLAR_ROOT ?? 'D:/repo/solar-clean')
const OUT = join(ORBCRAFT, 'src/solar/records.ts')
const CHECK = process.argv.includes('--check')

/** Solar pack pinned by the existing Orbcraft solar catalogs (states, moon-elements, small-bodies). */
const PACK_SHA256 = 'f6c30ff4a121dad184942b2046309300c870e34afd93e26f076a6bf20cc78e6e'
const PACK_COMMIT = 'f4d3a4fec6fef83ccd087704b2f7402a457f8de1'

const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
const readPinned = (path: string) => { const bytes = readFileSync(path); return { bytes, sha256: sha256(bytes), json: JSON.parse(bytes.toString('utf8')) } }

const packFile = readPinned(join(SOLAR_ROOT, 'public/packs/solar.json'))
if (packFile.sha256 !== PACK_SHA256) throw new Error(`Solar pack SHA-256 ${packFile.sha256} is not the pinned ${PACK_SHA256}`)
const pack = packFile.json
const rel = (p: string) => `public/packs/solar/${p}/catalog.json`
const statesFile = readPinned(join(ORBCRAFT, rel('states')))
const physFile = readPinned(join(ORBCRAFT, rel('physical-parameters')))
const moonFile = readPinned(join(ORBCRAFT, rel('moon-elements')))
const sbdbFile = readPinned(join(ORBCRAFT, rel('small-bodies')))
const states = statesFile.json, phys = physFile.json, moons = moonFile.json, sbdb = sbdbFile.json
for (const [name, c] of [['states', states.provenance?.pack], ['moon-elements', moons.solarInput], ['small-bodies', sbdb.solar]] as const)
  if (c?.sha256 !== PACK_SHA256) throw new Error(`${name} catalog was not built from the pinned Solar pack`)
if (states.format !== 'orbcraft.solar.states/v2') throw new Error(`Unexpected states format ${states.format}`)
if (states.epochJd !== 2461041.5 || states.frame !== 'J2000' || states.center !== 0 || states.timeScale !== 'TDB') throw new Error('Unexpected states epoch/frame')

// ---------------------------------------------------------------- identities
const NATURAL = new Set(['star', 'planet', 'moon', 'dwarf-planet', 'asteroid', 'comet'])
const KIND = { star: 0, planet: 1, 'dwarf-planet': 2, moon: 3, asteroid: 4, comet: 5 } as const
const entities = new Map<string, any>(pack.entities.filter((e: any) => NATURAL.has(e.type)).map((e: any) => [e.id, e]))
const refToId = new Map<string, string>(pack.entities.map((e: any) => [e.ref, e.id]))
const frames = pack.frames.filter((f: any) => f.shape === 'sphere')
const inertial = pack.frames.filter((f: any) => f.shape !== 'sphere')
if (frames.length !== 663 || inertial.length !== 9) throw new Error(`Expected 663 body frames and 9 inertial frames, got ${frames.length}/${inertial.length}`)
if (inertial.some((f: any) => f.shape !== 'inertial')) throw new Error('Unexpected non-sphere frame shape')
const parentOf = new Map<string, string>()
for (const r of pack.relations) if (r.type === 'orbits') parentOf.set(refToId.get(r.from)!, refToId.get(r.to)!)

/** A Solar frame id that names the same physical body as another frame. */
const ALIASES: Record<string, string> = { 'asteroid:136472': 'makemake' }
/** Evidence-backed corrections to pack identity labels. */
const CORRECTIONS: Record<string, { en?: string; zh?: string; kind?: keyof typeof KIND; parentId?: string; note: string }> = {
  'naif:120000617': {
    en: 'Menoetius', zh: 'Menoetius', kind: 'moon', parentId: 'naif:920000617',
    note: 'Pack labels it "Manoetius", type asteroid orbiting the Sun. NAIF 120000617 is the first satellite of the (617) Patroclus system (NAIF ID rules; small-bodies catalog resolution "satellite-probe"): reclassified as the moon Menoetius of Patroclus.',
  },
}

const statesById = new Map<string, any>(states.records.map((r: any) => [r.id, r]))
const gapsById = new Map<string, any>(states.gaps.map((g: any) => [g.id, g]))
const correctionsById = new Map<string, any>(states.identityCorrections.map((c: any) => [c.id, c]))
const physByName = new Map<string, any>(phys.bodies.filter((b: any) => b.kind !== 'satellite').map((b: any) => [b.name.toLowerCase(), b]))
const moonById = new Map<string, any>(moons.records.map((r: any) => [r.id, r]))
const sbdbById = new Map<string, any>(sbdb.records.map((r: any) => [r.id, r]))

// gm_de440 / pck00011 keys: NAIF numbering rules make 2000000+n and 20000000+n the same numbered
// asteroid n. Where a 9XXXXXXXX primary exists, 2XXXXXXX is the system barycentre and the states
// catalog has already moved the body to the primary code.
const numberedForms = (n: number): number[] => {
  if (n >= 2_000_001 && n <= 2_999_999) return [n, n - 2_000_000 + 20_000_000]
  if (n >= 20_000_001 && n <= 22_999_999) return [n, n - 20_000_000 + 2_000_000]
  return [n]
}
const presetByNaif = new Map(bodyPresets().map(p => [p.naif, p]))
/** Galileo-era NAIF codes that pck00011 still uses for two numbered asteroids (NAIF ID list: 2431010 IDA, 9511010 GASPRA). */
const PCK_LEGACY: Record<number, number> = { 20000243: 2431010, 20000951: 9511010 }
const pckKey = (naif: number | null) => naif == null ? 0 : PCK_LEGACY[naif] ?? numberedForms(naif).find(k => presetByNaif.has(k)) ?? 0
function gmKey(naif: number | null): { key: number; excluded?: string } {
  if (naif == null) return { key: 0 }
  for (const k of numberedForms(naif)) {
    const g = bodyGravity(k)
    if (!g) continue
    if (g.kind === 'system-barycenter') return { key: 0, excluded: `gm_de440 key ${k} is a system barycentre` }
    if (g.status === 'kernel-zero') return { key: 0, excluded: `gm_de440 key ${k} is an explicit model zero` }
    if (g.status === 'system-assigned') return { key: 0, excluded: `gm_de440 key ${k} carries the system GM allocated to the primary` }
    return { key: k }
  }
  return { key: 0 }
}

// ---------------------------------------------------------------- physical values
// Value tuple: [value, source code, sigma?]. Source codes are defined in records.ts SOURCE_CODES.
type Val = [number, number, number?] | 0
const S_PLANET = 0, S_SAT = 1, S_SBDB = 2, S_PACK = 3
const decimal = (s: string | null | undefined) => s == null || s === '' ? undefined : Number(s)
const scaled = (s: string | null | undefined, e: number) => (s == null || s === '' || !/^[+-]?\d/.test(s)) ? undefined : Number(`${s}e${e}`)
/** Published decimal days × 24 in exact decimal arithmetic, so 0.1631 d reads 3.9144 h, not 3.9143999999999997. */
function daysToHours(text: string) {
  const m = /^([+-]?)(\d*)\.?(\d*)$/.exec(text.trim())
  if (!m) throw new Error(`Bad decimal ${text}`)
  const digits = BigInt((m[2] || '0') + m[3]) * 24n
  const scale = m[3].length
  const str = digits.toString().padStart(scale + 1, '0')
  return Number(`${m[1]}${str.slice(0, str.length - scale)}.${str.slice(str.length - scale) || '0'}`)
}
const UNIT_KG: Record<string, number> = { '10^24 kg': 24, '10^18 kg': 18 }
const val = (v: number | undefined, src: number, sigma?: number): Val => v === undefined || !Number.isFinite(v) ? 0 : sigma === undefined || !Number.isFinite(sigma) ? [v, src] : [v, src, sigma]

function physical(id: string, kind: string, naif: number | null, notes: string[]) {
  let radius: Val = 0, gm: Val = 0, mass: Val = 0, rotation: Val = 0
  const planet = (kind === 'planet' || kind === 'dwarf-planet') ? physByName.get(id) : undefined
  const moon = moonById.get(id)
  const small = sbdbById.get(id)
  if (planet) {
    const m = planet.measurements
    radius = val(scaled(m.meanRadius?.value, 3), S_PLANET, scaled(m.meanRadius?.sigma, 3))
    const e = UNIT_KG[m.mass?.unit]
    if (m.mass && e === undefined) throw new Error(`${id}: unexpected mass unit ${m.mass.unit}`)
    if (m.mass) mass = val(scaled(m.mass.value, e), S_PLANET, scaled(m.mass.sigma, e))
    const days = decimal(m.siderealRotationPeriod?.value)
    if (days !== undefined) rotation = [daysToHours(m.siderealRotationPeriod.value), S_PLANET]
  }
  if (moon) {
    if (radius === 0 && moon.meanRadiusM != null) radius = val(moon.meanRadiusM, S_SAT, moon.radiusSigmaM)
    if (moon.gmM3S2 != null && moon.gmM3S2 > 0) gm = val(moon.gmM3S2, S_SAT, moon.gmSigmaM3S2)
    else if (moon.physical?.gmUpperLimitM3S2 != null) notes.push(`JPL lists only an upper limit GM < ${moon.physical.gmUpperLimitM3S2} m^3/s^2; not used as a value.`)
  }
  if (small && small.status === 'matched') {
    if (radius === 0 && small.diameterM != null) radius = val(small.diameterM / 2, S_SBDB, small.diameterSigmaM != null ? small.diameterSigmaM / 2 : undefined)
    if (small.gmM3S2 != null) {
      const system = (small.satellitesInSolar?.length ?? 0) > 0 || /binary/i.test(small.gmSource?.notes ?? '')
      if (system) notes.push(`SBDB GM ${small.gmM3S2} m^3/s^2 may be a system value (satellites or binary noted); not assigned to the body.`)
      else gm = val(small.gmM3S2, S_SBDB, small.gmSigmaM3S2)
    }
    if (rotation === 0 && small.rotationHours != null) rotation = [small.rotationHours, S_SBDB]
  }
  return { radius, gm, mass, rotation }
}

// ---------------------------------------------------------------- rows
type BodyRow = [string, number | null, number, string, string, string | null, number, number, Val, Val, Val, Val, number | null, string[]]
const bodyRows: BodyRow[] = []
const stateRows: [string, number, number, number, number, number, number, number, number][] = []
const stateGaps: { id: string; reason: string }[] = []
const primaryOffsets: any[] = []
const aliasRows: [string, string][] = []
const counts = { frames: frames.length, inertialFrames: inertial.length, aliases: 0, bodies: 0, states: 0, statesPrimaryOffset: 0, statesSystemBarycentre: 0, radius: 0, radii: 0, gm: 0, gmFromGmDe440: 0, mass: 0, massDerived: 0, rotation: 0 }

for (const frame of frames) {
  const id: string = frame.id
  const e = entities.get(id)
  if (!e) throw new Error(`Frame ${id} has no natural entity`)
  if (ALIASES[id]) {
    const target = ALIASES[id]
    const te = entities.get(target)
    if (!te || te.name.en !== e.name.en) throw new Error(`Alias ${id} -> ${target} does not share a name`)
    const s1 = statesById.get(id), s2 = statesById.get(target)
    if (!s1 || !s2 || s1.naif !== s2.naif) throw new Error(`Alias ${id} -> ${target} does not share an SPK target`)
    aliasRows.push([id, target]); counts.aliases++; continue
  }
  const fix = CORRECTIONS[id]
  const notes: string[] = []
  if (fix) notes.push(fix.note)
  const kind = fix?.kind ?? e.type
  const parentId = fix?.parentId ?? (kind === 'star' ? null : parentOf.get(id) ?? null)
  if (kind !== 'star' && !parentId) {
    if (id !== 'borisov') throw new Error(`${id}: no parent`)
    notes.push('Interstellar object: the pack gives no orbits relation, so parentId is null.')
  }
  const state = statesById.get(id)
  const gap = gapsById.get(id)
  if (!state === !gap) throw new Error(`${id}: expected exactly one states record or gap`)
  let naif: number | null = e.sameAs?.naif ?? null
  if (naif == null && state) { naif = state.naif; notes.push(`NAIF ${naif} from the Solar ephemeris manifest identity (${state.identity}); the pack entity gives none.`) }
  const correction = correctionsById.get(id)
  if (correction) {
    if (correction.packNaif !== naif) throw new Error(`${id}: identity correction does not start from the pack NAIF`)
    notes.push(`Pack NAIF ${naif} is the system barycentre under the NAIF rules (${correction.evidence.join('; ')}); the body uses the primary code ${correction.bodyNaif}.`)
    naif = correction.bodyNaif
  }
  const statesBodyNaif = state ? state.bodyNaif ?? state.naif : gap.naif ?? null
  if (statesBodyNaif !== naif) throw new Error(`${id}: body NAIF ${naif} differs from the states catalog ${statesBodyNaif}`)
  const systemNaif: number | null = (state ?? gap).systemNaif ?? null
  const { radius, gm, mass, rotation } = physical(id, kind, naif, notes)
  const g = gmKey(naif)
  if (g.excluded) notes.push(`${g.excluded}; not assigned to the body.`)
  const gmFinal: Val = g.key ? 0 : gm
  let radiusFinal = radius
  const pck = pckKey(naif)
  if (radiusFinal === 0 && !pck && frame.radiusStatus === 'known') radiusFinal = [frame.radiusM, S_PACK]
  bodyRows.push([id, naif, KIND[kind as keyof typeof KIND], fix?.en ?? e.name.en, fix?.zh ?? e.name.zh, parentId, pck, g.key, radiusFinal, gmFinal, mass, rotation, systemNaif, notes])
  counts.bodies++
  if (radiusFinal !== 0 || pck) counts.radius++
  if (pck) counts.radii++
  if (g.key || gmFinal !== 0) counts.gm++
  if (g.key) counts.gmFromGmDe440++
  if (mass !== 0) counts.mass++; else if (g.key || gmFinal !== 0) counts.massDerived++
  if (rotation !== 0) counts.rotation++

  if (!state) { stateGaps.push({ id, reason: gap.detail }); continue }
  const p = state.positionKm as number[], v = state.velocityKmS as number[]
  let basis = 0
  if (state.target === 'system-barycentre') {
    notes.push(`No kernel in the Solar manifest has a segment for the primary ${naif}; the state is the system barycentre ${state.naif}.`)
    basis = 2; counts.statesSystemBarycentre++
  } else if (systemNaif != null) {
    // The primary's chain runs through its system barycentre (9XXXXXXXX -> XXXXXXXX -> Sun) in one kernel.
    const sys = states.systems.find((x: any) => x.id === id)
    if (!sys || sys.primary !== naif || sys.system !== systemNaif || state.source.chain[0].center !== systemNaif) throw new Error(`${id}: unexpected system chain`)
    primaryOffsets.push({ id, primary: naif, system: systemNaif, kernel: sys.kernel, sha256: states.kernels[sys.kernel].sha256, offsetKm: sys.offsetKm, offsetKmS: sys.offsetKmS })
    basis = 1; counts.statesPrimaryOffset++
  } else if (state.target !== 'body') throw new Error(`${id}: unknown state target ${state.target}`)
  const target = state.naif
  stateRows.push([id, target, p[0], p[1], p[2], v[0], v[1], v[2], basis])
  counts.states++
}
if (counts.bodies + counts.aliases !== 663) throw new Error('Frame accounting failed')

// ---------------------------------------------------------------- emit
const solarGit = (() => {
  try { return execFileSync('git', ['-C', SOLAR_ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() } catch { return null }
})()
if (solarGit !== null && solarGit !== PACK_COMMIT) console.warn(`warning: Solar checkout is at ${solarGit}, pack pinned at commit ${PACK_COMMIT} (SHA-256 matches)`)

const num = (x: number) => Object.is(x, -0) ? '-0' : String(x)
const json = (x: unknown): string => typeof x === 'number' ? num(x) : Array.isArray(x) ? `[${x.map(json).join(',')}]` : JSON.stringify(x)
const header = {
  format: 'orbcraft.solar.catalog/v1',
  epochJd: states.epochJd, epochIso: states.epochIso, timeScale: 'TDB', frame: 'J2000', centerNaif: 0,
  pack: { path: 'public/packs/solar.json', repository: states.provenance.solarRepository, branch: states.provenance.solarBranch, commit: PACK_COMMIT, sha256: PACK_SHA256, version: pack.version },
  catalogs: {
    states: { path: rel('states'), sha256: statesFile.sha256 },
    physicalParameters: { path: rel('physical-parameters'), sha256: physFile.sha256 },
    moonElements: { path: rel('moon-elements'), sha256: moonFile.sha256 },
    smallBodies: { path: rel('small-bodies'), sha256: sbdbFile.sha256 },
  },
  generator: 'tools/solar/catalog.ts',
}
const lines = [
  '// GENERATED by tools/solar/catalog.ts. Do not edit; rebuild with `rtk bun tools/solar/catalog.ts`.',
  '// Compact rows for src/solar/catalog.ts. gm_de440 GMs and pck00011 radii are referenced by NAIF key, not copied.',
  '/* eslint-disable */',
  '',
  '/** [value, source code, sigma?]: 0 when no source gives the value. */',
  'export type Val = readonly [value: number, source: 0 | 1 | 2 | 3, sigma?: number] | 0',
  '/** [id, naif, kind code, en, zh, parentId, pck00011 key, gm_de440 key, radiusM, gmM3S2, massKg, rotationHours, systemNaif, notes] */',
  'export type BodyRow = readonly [string, number | null, 0 | 1 | 2 | 3 | 4 | 5, string, string, string | null, number, number, Val, Val, Val, Val, number | null, readonly string[]]',
  '/** [id, SPK target, x, y, z (km), vx, vy, vz (km/s), basis: 0 body chain, 1 primary chain through its system barycentre, 2 system barycentre only]; all copied from the states catalog */',
  'export type StateRow = readonly [string, number, number, number, number, number, number, number, 0 | 1 | 2]',
  '',
  `export const HEADER = ${JSON.stringify(header, null, 2)} as const`,
  '',
  `export const COUNTS = ${JSON.stringify(counts)} as const`,
  '',
  `export const ALIASES: readonly (readonly [alias: string, id: string])[] = ${JSON.stringify(aliasRows)}`,
  '',
  `export const STATE_GAPS: readonly {readonly id: string, readonly reason: string}[] = ${JSON.stringify(stateGaps, null, 1)}`,
  '',
  `export const PRIMARY_OFFSETS: readonly {readonly id: string, readonly primary: number, readonly system: number, readonly kernel: string, readonly sha256: string, readonly offsetKm: readonly number[], readonly offsetKmS: readonly number[]}[] = ${JSON.stringify(primaryOffsets, null, 1)}`,
  '',
  `export const BODY_ROWS: readonly BodyRow[] = [\n${bodyRows.map(r => json(r)).join(',\n')}\n]`,
  '',
  `export const STATE_ROWS: readonly StateRow[] = [\n${stateRows.map(r => json(r)).join(',\n')}\n]`,
  '',
]
const text = lines.join('\n')

if (CHECK) {
  const current = readFileSync(OUT, 'utf8')
  if (current !== text) { console.error('src/solar/records.ts is stale or edited: rebuild with rtk bun tools/solar/catalog.ts'); process.exit(1) }
  console.log(`records.ts reproduces byte-for-byte (sha256 ${sha256(text)})`)
} else {
  writeFileSync(OUT, text)
  console.log(`wrote ${OUT} (${text.length} bytes, sha256 ${sha256(text)})`)
}
console.log(JSON.stringify(counts))
