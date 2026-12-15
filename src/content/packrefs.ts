import type {
  Claim, ContentEntity, ContentEvent, ContentRelation, Dispersal, EphemerisRef, LineageTree, RegionAssignment, RegionLayer, WorldFrame,
} from './types'

/**
 * Internal walker over the id references a pack item makes to supporting items (claims,
 * sources, frames, ephemerides, region layers). Shared by the audit and the splitter so both
 * agree on what "referenced" means. Callbacks run in a fixed order for a given item.
 */
export interface PackRefVisitor {
  claim(id: string): void
  source(id: string): void
  frame(id: string): void
  ephemeris(id: string): void
  layer(id: string): void
}

function claims(ids: readonly string[] | undefined, v: PackRefVisitor) {
  if (ids) for (let i = 0; i < ids.length; i++) v.claim(ids[i])
}

export function visitClaim(claim: Claim, v: PackRefVisitor): void {
  for (const link of claim.links) v.source(link.sourceId)
}

export function visitEvent(event: ContentEvent, v: PackRefVisitor): void {
  claims(event.claims, v)
  for (const dating of event.datings ?? []) claims(dating.claims, v)
  for (const phase of event.phases ?? []) for (const m of phase.measures ?? []) v.claim(m.claimId)
  for (const m of event.measures ?? []) v.claim(m.claimId)
  for (const m of event.recovery ?? []) v.claim(m.claimId)
  for (const p of event.participants ?? []) claims(p.claims, v)
  claims(event.outcome?.claims, v)
  for (const cause of event.causes ?? []) for (const link of cause.claims) v.source(link.sourceId)
  if (event.frame !== undefined) v.frame(event.frame)
  claims(event.placement?.claims, v)
}

export function visitEntity(entity: ContentEntity, v: PackRefVisitor): void {
  claims(entity.claims, v)
  for (const dating of entity.datings ?? []) claims(dating.claims, v)
  for (const name of entity.names ?? []) {
    claims(name.claims, v)
    // 0.19.0: source pointers without a claim.
    if (name.cites) for (const pointer of name.cites) v.source(pointer.source)
  }
  if (entity.cites) for (const pointer of entity.cites) v.source(pointer.source)
  for (const place of entity.places ?? []) {
    claims(place.claims, v)
    if (place.frame !== undefined) v.frame(place.frame)
    claims(place.placement?.claims, v)
    if (place.sections) for (const section of place.sections) claims(section?.placement?.claims, v)
  }
  if (entity.realm?.frame !== undefined) v.frame(entity.realm.frame)
}

export function visitRelation(relation: ContentRelation, v: PackRefVisitor): void {
  claims(relation.claims, v)
}

export function visitDispersal(dispersal: Dispersal, v: PackRefVisitor): void {
  claims(dispersal.claims, v)
  for (const leg of dispersal.legs) {
    claims(leg.claims, v)
    if (leg.from.frame !== undefined) v.frame(leg.from.frame)
    if (leg.to.frame !== undefined) v.frame(leg.to.frame)
    for (const via of leg.via ?? []) if (via.frame !== undefined) v.frame(via.frame)
    claims(leg.from.placement?.claims, v); claims(leg.to.placement?.claims, v)
    for (const via of leg.via ?? []) claims(via.placement?.claims, v)
    if (typeof leg.frame === 'object' && 'world' in leg.frame) v.frame(leg.frame.world)
    if (leg.ephemeris !== undefined) v.ephemeris(leg.ephemeris)
  }
}

export function visitTree(tree: LineageTree, v: PackRefVisitor): void {
  for (const node of tree.nodes) claims(node.claims, v)
  for (const alternative of tree.alternatives ?? []) claims(alternative.claims, v)
}

export function visitLayer(layer: RegionLayer, v: PackRefVisitor): void {
  claims(layer.claims, v)
  claims(layer.placement?.claims, v)
  for (const region of layer.regions) {claims(region.claims, v); claims(region.placement?.claims, v)}
  if (layer.frame !== undefined) v.frame(layer.frame)
}

export function visitAssignment(assignment: RegionAssignment, v: PackRefVisitor): void {
  claims(assignment.claims, v)
  v.layer(assignment.layer)
}

export function visitFrame(frame: WorldFrame, v: PackRefVisitor): void {
  claims(frame.claims, v)
  if (frame.parent) v.frame(frame.parent.frame)
}

export function visitEphemeris(ephemeris: EphemerisRef, v: PackRefVisitor): void {
  claims(ephemeris.claims, v)
  v.frame(ephemeris.frame)
}
