// The registry of projections beyond the core five, apart from createProjection and the core definitions: a module that
// only registers a projection (`register()` of `/projections/<id>`, a worker that registers one) bundles this and
// none of the core five. The core definitions mark themselves as such (`markCore`, a pure call that a bundler drops
// with them where nothing reads them), so that registering a core id here needs no table of them: whoever holds a core
// definition has evaluated that table.
import {projectionFrames, registerProjectionFrame, type ProjectionFrame} from './frames'
import {coreProjectionIds} from './projectionIds'
import type {ProjectionDefinition} from './projection'
import type {ProjectionId} from './types'

/**
 * The definitions registered beyond the core five, by id (internal: the package exports no way to it but these functions
 * and the `register()` of each `/projections/<id>`, which sets its own entry here as registerProjection would). Entries
 * are taken out only by the undo that registerProjection returns (0.48).
 */
export const registered = new Map<string, ProjectionDefinition>()
let core: readonly ProjectionDefinition[] = []
/** The core definitions, marked as such; `coreProjectionDefinitions` is made by this. */
export function markCore(definitions: readonly ProjectionDefinition[]): readonly ProjectionDefinition[] {return core = definitions}
const isCoreId = (id: string) => (coreProjectionIds as readonly string[]).includes(id)

// The range of the last kind asked for: invertPoint runs once per raster pixel. An unregistered kind keeps the
// whole sphere, as any kind but Mercator did before the catalogue.
let rangeKind = ''
export let rangeSouth = -90, rangeNorth = 90
export const MERCATOR_LATITUDE_LIMIT = 85.0511287798066
/** The latitude range of a core kind (only Mercator has one; a unit test holds this to coreProjectionDefinitions). */
export const mercatorRange = [-MERCATOR_LATITUDE_LIMIT, MERCATOR_LATITUDE_LIMIT] as const
/** Sets `rangeSouth` and `rangeNorth` to the camera latitudes of a kind. */
export function latitudeRange(kind: ProjectionId): void {
  if (kind === rangeKind) return
  // The core ranges without their definitions, so that the camera functions bring no projection to a bundle.
  const range = kind === 'mercator' ? mercatorRange : isCoreId(kind) ? undefined : registered.get(kind)?.latitudeRange
  rangeKind = kind; rangeSouth = range?.[0] ?? -90; rangeNorth = range?.[1] ?? 90
}

/** Local-only declaration so browser source integrations do not need Node ambient types. */
export type BuildProcess = {env:{NODE_ENV?:string}}
declare const process: BuildProcess

/**
 * Whether a bundler wrote `process.env.NODE_ENV` where the realm has no `process` (Vite's dev server in the browser);
 * shared by the projection and overlay development guards (docs/cull-dev-0156.md).
 */
export function nodeEnvWritten(): boolean {
  try {
    return typeof process.env.NODE_ENV === 'string'
  } catch {
    return false
  }
}

/** Make a projection known to createProjection and the functions that take a ProjectionId. */
// The messages of the errors of the projection functions are written for a build for development only (0.15.9, #59): the
// test `(typeof process !== 'undefined' || nodeEnvWritten()) && process.env.NODE_ENV !== 'production'` of the culling's
// warning (docs/cull-dev-0156.md), which a production build folds to false with the message and the call of
// nodeEnvWritten. Without a bundler the message is the id alone. Keep the probe with the registry so direct
// registration remains independent of overlays.
//
// 0.48: returns the undo. It takes out the definition and the frame this call added; a definition or frame that was
// registered already (by an earlier call or a `register()`), and a core id, stay. Projections made before the undo keep
// working; createProjection of the id throws again after it.
export function registerProjection(definition: ProjectionDefinition): () => void {
  const id = definition.id, reserved = isCoreId(id), added = !reserved && !registered.has(id)
  const frame = definition.frame, framed = !!frame && !projectionFrames.includes(frame)
  registerEntry(definition, reserved ? core : undefined)
  return () => {
    if (added && registered.get(id) === definition) registered.delete(id)
    if (framed) {const at = projectionFrames.indexOf(frame!); if (at >= 0) (projectionFrames as ProjectionFrame[]).splice(at, 1)}
    forgetRange()
  }
}

// The catalogue's ids are disjoint from the core. The package build inlines this
// function in each lazy entry so a page draws its first map without a registrar.
export function registerEntry(definition: ProjectionDefinition, reserved?: readonly ProjectionDefinition[]): void {
  const id = definition.id, existing = registered.get(id)
  if (reserved ? !reserved.includes(definition) : existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? `Projection ${id} is already registered` : id)
  if (!reserved) registered.set(id, definition)
  if (definition.frame) registerProjectionFrame(definition.frame)
  forgetRange()
}
/** Forgets the range of the last kind asked for, after a registration (the `register()` of `/projections/<id>`). */
export function forgetRange(): void {rangeKind = ''}
/** The ids createProjection takes now: the core five and whatever has been registered since. */
export function registeredProjections(): ProjectionId[] {return [...coreProjectionIds, ...registered.keys()] as ProjectionId[]}
