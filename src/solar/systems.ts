// Gravitational parameters for orbits in the Solar catalog (`@dajiaohuang/orbcraft/solar/systems`), 0.50.
//
// The catalog's `gmM3S2` is the GM of a body alone and stays null where no source gives one (Eris and six binary
// primaries, whose gm_de440 keys carry the whole system's GM). A relative two-body orbit does not need the body's own
// GM: a satellite about its primary moves with μ = G(m_primary + m_satellite), which for a binary is exactly the system
// GM that gm_de440 publishes at the system barycentre key. This module states that μ and where each term comes from,
// without assigning the system value to the primary.
import {bodyGravity} from '../geodesy/bodyGravity'
import {solarBodies, solarBody, type SolarBody} from './catalog'

/** GM of a whole system (a body and its satellites) as gm_de440 gives it at the system barycentre key. */
export interface SolarSystemGm {
  /** Catalog id of the system's primary (or planet). */
  readonly primaryId: string
  /** gm_de440 key of the system barycentre: 1–9 for a planetary system, the 8-digit code for a small-body system. */
  readonly systemNaif: number
  readonly gmM3S2: number
  /** Catalog ids of the primary and every catalog body whose parent chain reaches it. */
  readonly members: readonly string[]
  readonly ref: string
}

/**
 * How μ of an orbit was assembled. 'sum': GM of the parent plus GM of the body. 'parent': the body's GM is unknown
 * and left out (a satellite much lighter than its parent). 'system': the parent's own GM is unknown, so μ is the
 * gm_de440 GM of the parent's system, which for a binary equals G(m_parent + m_body) and for a system with more
 * satellites also contains them.
 */
export type SolarOrbitGmBasis = 'sum' | 'parent' | 'system'

export interface SolarOrbitGm {
  readonly bodyId: string
  readonly parentId: string
  /** μ for the relative two-body orbit of the body about its parent (m³/s²). */
  readonly gmM3S2: number
  readonly basis: SolarOrbitGmBasis
  /** Each term of the sum, with its catalog or gm_de440 reference. */
  readonly terms: readonly {readonly of: string; readonly gmM3S2: number; readonly ref: string}[]
  /** Other catalog bodies included in a 'system' value. */
  readonly includes: readonly string[]
}

let childrenOf: Map<string, string[]> | undefined
const children = (id: string) => {
  if (!childrenOf) {
    childrenOf = new Map()
    for (const body of solarBodies) if (body.parentId) childrenOf.set(body.parentId, [...(childrenOf.get(body.parentId) ?? []), body.id])
  }
  return childrenOf.get(id) ?? []
}
const descendants = (id: string): string[] => children(id).flatMap(child => [child, ...descendants(child)])

/** The gm_de440 system-barycentre key of a body: its small-body system, or 1–9 for a planet (NAIF X99). */
function systemKey(body: SolarBody): number | undefined {
  if (body.systemNaif !== null) return body.systemNaif
  if (body.naif !== null && body.naif >= 199 && body.naif <= 999 && body.naif % 100 === 99) return Math.floor(body.naif / 100)
  return undefined
}

/** The system GM of a primary or planet, when gm_de440 gives one. Undefined for a body that heads no system. */
export function solarSystemGm(idOrNaif: string | number): SolarSystemGm | undefined {
  const body = solarBody(idOrNaif)
  if (!body) return undefined
  const key = systemKey(body)
  const gravity = key === undefined ? undefined : bodyGravity(key)
  if (!gravity || !(gravity.gmM3S2 > 0) || gravity.kind !== 'system-barycenter') return undefined
  return Object.freeze({
    primaryId: body.id, systemNaif: gravity.naif, gmM3S2: gravity.gmM3S2,
    members: Object.freeze([body.id, ...descendants(body.id)]), ref: `gm_de440:BODY${gravity.naif}_GM`,
  })
}

/**
 * μ for the two-body orbit of a body about its catalog parent. Undefined for the Sun, for a body without a parent,
 * and where neither the parent's GM nor its system's GM is known (Patroclus, whose system has no gm_de440 key).
 */
export function solarOrbitGm(idOrNaif: string | number): SolarOrbitGm | undefined {
  const body = solarBody(idOrNaif)
  if (!body?.parentId) return undefined
  const parent = solarBody(body.parentId)
  if (!parent) return undefined
  const term = (of: SolarBody) => ({of: of.id, gmM3S2: of.gmM3S2!, ref: of.provenance.gmM3S2?.ref ?? ''})
  if (parent.gmM3S2 !== null && parent.gmM3S2 > 0) {
    const terms = body.gmM3S2 !== null && body.gmM3S2 > 0 ? [term(parent), term(body)] : [term(parent)]
    return Object.freeze({
      bodyId: body.id, parentId: parent.id, gmM3S2: terms.reduce((sum, t) => sum + t.gmM3S2, 0),
      basis: terms.length === 2 ? 'sum' : 'parent', terms: Object.freeze(terms), includes: Object.freeze([]),
    })
  }
  const system = solarSystemGm(parent.id)
  if (!system) return undefined
  return Object.freeze({
    bodyId: body.id, parentId: parent.id, gmM3S2: system.gmM3S2, basis: 'system',
    terms: Object.freeze([{of: `system:${system.systemNaif}`, gmM3S2: system.gmM3S2, ref: system.ref}]),
    includes: Object.freeze(system.members.filter(id => id !== parent.id && id !== body.id)),
  })
}
