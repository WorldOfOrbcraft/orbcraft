// The parts of the projection picker's catalogue (`/projections/catalog`) that are not a choice: the groups of a menu,
// a choice made of a name and a loader, and the lookups of a page's own list (the menu's groups are `./groups`). 0.37.0: a module apart from the choices
// (`./choices/<id>`, one module each) and from `projectionChoices` (`./choices`), so that a page whose map route names a
// few choices and whose later chunk reads the whole list does not load the list on its route (a bundler puts a module
// in one chunk, with every statement any page uses of it).
import {forgetRange, registered} from '../core/projectionRegistry'
import type {ProjectionName} from '../core/projectionNames'
import {coreProjectionIds} from '../core/projectionIds'
import type {ProjectionId} from '../core/types'

/**
 * Groups of a projection menu, in their order: by what a map keeps (area, shape, distance along some lines, or a
 * compromise), then the azimuthal maps and globes, the interrupted and star maps, and `other` for maps that keep none.
 */
export type ProjectionGroup = 'equal-area' | 'compromise' | 'conformal' | 'equidistant' | 'azimuthal' | 'interrupted' | 'other'
/** A projection a reader may choose: its name, family and properties (`ProjectionName`), its group and its loader. */
export interface ProjectionChoice extends ProjectionName {
  group: ProjectionGroup
  /** True for the core five, which createProjection knows without a load. */
  core: boolean
  /**
   * 0.26.0 (arda): the scale of the map at its middle as `matchZoom` reads it (`centreScale` over the width of its units),
   * for the maps whose scale is one number and that `matchZoom` does not know without a definition. `matchZoom(from,
   * to, camera)` takes a choice for `from` or `to`, so that a site matches the zoom of a map before its module has loaded:
   * `matchZoom(equalEarthChoice, robinsonChoice, camera)`. Absent for the core five and the maps `matchZoom` knows by
   * id, and for the maps whose scale depends on the latitude (the conics, Miller, Gall stereographic, Patterson, the
   * interrupted Boggs, Berghaus and Peirce), which need their definitions.
   */
  zoomScale?: number
  /** Fetches and registers the projection (once; again after a failed fetch); resolves at once when it is known. */
  load(): Promise<void>
}

/** The group of a projection by its name: interrupted and star maps, azimuthal maps, then by its first property. */
export function projectionGroupOf(name: ProjectionName): ProjectionGroup {
  if (name.id.startsWith('interrupted-') || name.id === 'berghaus' || name.id.endsWith('-quincuncial')) return 'interrupted'
  if (name.family === 'azimuthal') return 'azimuthal'
  return name.properties[0] ?? 'other'
}

/**
 * A choice of a projection's name and, beyond the core five, the import of its module (`/projections/<id>`, or a
 * site's own module with a `register()`): what the constants below are made of, for a projection of a site's own.
 */
export function projectionChoice(name: ProjectionName, module?: () => Promise<{register(): void}>, zoomScale?: number): ProjectionChoice {
  let loading: Promise<void> | null = null
  return {
    ...name, group: projectionGroupOf(name), core: !module, ...zoomScale === undefined ? {} : {zoomScale},
    load(): Promise<void> {
      if (!module || registered.has(name.id)) return Promise.resolve()
      return loading ??= module().then(found => {found.register(); forgetRange()}, error => {loading = null; throw error})
    },
  }
}
/**
 * Whether createProjection knows a projection now: a core one, or one registered. It reads no choice, so a page that
 * asks it still bundles the loaders of the choices it names and no others (0.25.0 read `projectionChoices`, and with
 * it all 79 loaders, so each of them came out as a chunk).
 */
export function projectionReady(id: ProjectionId): boolean {
  return (coreProjectionIds as readonly string[]).includes(id) || registered.has(id)
}

/**
 * 0.35.0: the choice of a list with this id, or undefined (an id from a URL or a store may be anything). The list is the
 * page's own (`[equalEarthChoice, mollweideChoice, ...]`), so that a page bundles the loaders of the choices it names
 * and no others (paradox, scp, warhammer, orions-arm and evo-neon each wrote this `find`).
 */
export function findProjectionChoice<C extends {id: ProjectionId}>(choices: readonly C[], id: string | null | undefined): C | undefined {
  return id == null ? undefined : choices.find(choice => choice.id === id)
}

/**
 * 0.35.0: the choice a stored or shared value names, within a list, else the fallback's choice: `readProjectionChoice(list,
 * params.get('map'), 'equal-earth').id`. The fallback is an id of the list; default the list's first choice.
 * @throws RangeError when the list is empty or the fallback is not in it
 */
export function readProjectionChoice<C extends {id: ProjectionId}>(choices: readonly C[], value: string | null | undefined, fallback?: ProjectionId): C {
  const found = findProjectionChoice(choices, value) ?? (fallback === undefined ? choices[0] : findProjectionChoice(choices, fallback))
  if (!found) throw new RangeError(choices.length ? `The fallback projection ${fallback} is not among the choices` : 'No projection choices to read from')
  return found
}

/**
 * 0.35.0: loads the module of a projection of a list by its id (a choice's `load()`), and resolves at once for one that
 * `createProjection` knows now (a core map, or one registered). Rejects for an id that is neither in the list nor known,
 * which `createProjection` would otherwise refuse later with no hint of where the id came from.
 */
export function loadProjectionChoice(choices: readonly {id: ProjectionId; load(): Promise<void>}[], id: ProjectionId): Promise<void> {
  if (projectionReady(id)) return Promise.resolve()
  const choice = findProjectionChoice(choices, id)
  return choice ? choice.load() : Promise.reject(new Error(`No projection choice for ${id}`))
}
