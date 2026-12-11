// The registry of projections beyond the core five, apart from createProjection and the core definitions: a module that
// only registers a projection (`register()` of `/projections/<id>`, a worker that registers one) bundles this and
// none of the core five. The core definitions mark themselves as such (`markCore`, a pure call that a bundler drops
// with them where nothing reads them), so that registering a core id here needs no table of them: whoever holds a core
// definition has evaluated that table.
import {registerProjectionFrame} from './frames'
import {coreProjectionIds} from './projectionIds'
import type {ProjectionDefinition} from './projection'
import type {ProjectionId} from './types'

/**
 * The definitions registered beyond the core five, by id (internal: the package exports no way to it but these functions
 * and the `register()` of each `/projections/<id>`, which sets its own entry here as registerProjection would). Entries
 * are only ever added.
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

/**
 * Whether a bundler wrote `process.env.NODE_ENV` where the realm has no `process` (Vite's dev server in the browser);
 * the same function as `/overlays`'s nodeEnvWritten (docs/cull-dev-0156.md), internal to the projection functions.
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
// nodeEnvWritten; there, and without a bundler, the message is the id alone. nodeEnvWritten is written here, not
// imported from /overlays, so that core depends on no overlay and `register()` of a map brings no module more.
export function registerProjection(definition: ProjectionDefinition): void {
  const id = definition.id, inCore = isCoreId(id), existing = registered.get(id)
  if (inCore ? !core.includes(definition) : existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? `Projection ${id} is already registered` : id)
  if (!inCore) registered.set(id, definition)
  if (definition.frame) registerProjectionFrame(definition.frame)
  rangeKind = ''
}
/** Forgets the range of the last kind asked for, after a registration (the `register()` of `/projections/<id>`). */
export function forgetRange(): void {rangeKind = ''}
/** The ids createProjection takes now: the core five and whatever has been registered since. */
export function registeredProjections(): ProjectionId[] {return [...coreProjectionIds, ...registered.keys()] as ProjectionId[]}
