import type {ScalarLayer} from '../../src/core/scene'
import type {WorldProject} from '../../src/editor/project'
import type {GasSettings} from '../../src/procedural'
import type {ElevationGrid} from '../../src/terrain/grid'
import {terrainSurfaceLayer, terrainWorld, type WorldPack} from '../../src/worlds'
import type {StellarisLocale} from './localisation'
import {stellarisClasses, stellarisDisplayName, stellarisSource, type StellarisClass, type StellarisClassId, type StellarisGeometryRecipe, type StellarisStellarRecipe, type StellarisTerrainRecipe} from './catalog'

export * from './catalog'

const byId = new Map<string, StellarisClass>(stellarisClasses.map(entry => [entry.id, entry]))

export const stellarisCoverage = {
  source: stellarisSource,
  expected: stellarisSource.totalClasses,
  included: stellarisClasses.length,
  standardHabitable: stellarisClasses.filter(entry => entry.group === 'standard-habitable').length,
  recipes: {
    terrain: stellarisClasses.filter(entry => entry.recipe.kind === 'terrain').length,
    gas: stellarisClasses.filter(entry => entry.recipe.kind === 'gas').length,
    stellar: stellarisClasses.filter(entry => entry.recipe.kind === 'stellar').length,
    geometry: stellarisClasses.filter(entry => entry.recipe.kind === 'geometry').length,
  },
} as const

export interface StellarisWorldOptions {
  seed?: number
  locale?: StellarisLocale
  /** Longitude node count; the latitude grid is derived at 2:1 angular sampling. */
  width?: number
}

interface StellarisGeneratedWorld {
  entry: StellarisClass
  seed: number
}

export type StellarisWorld =
  | (StellarisGeneratedWorld & {kind: 'terrain'; project: WorldProject; surfaceLayers: [ScalarLayer]})
  | (StellarisGeneratedWorld & {kind: 'stellar'; stellar: StellarisStellarRecipe})
  | (StellarisGeneratedWorld & {kind: 'gas'; settings: GasSettings})
  | (StellarisGeneratedWorld & {kind: 'geometry'; geometry: StellarisGeometryRecipe})

function sourceNote(entry: StellarisClass): string {
  return `Stellaris ${entry.sourceVersion} class ${entry.id}. Orbcraft renders an original illustrative interpretation. Terrain, colours and dimensions are authored parameters.`
}

function createTerrainProject(entry: StellarisClass, recipe: StellarisTerrainRecipe, seed: number, width: number, locale?: StellarisLocale): WorldProject {
  return terrainWorld({id: `stellaris-${entry.id}`, name: stellarisDisplayName(entry.id, locale), seed, recipe, width, notes: sourceNote(entry),
    referenceUrls: [entry.sourceUrl, stellarisSource.indexUrl]}).project
}

/** Recreate the original palette layer against an edited or restored project grid. */
export function stellarisSurfaceLayer(id: StellarisClassId, grid: ElevationGrid): ScalarLayer {
  const recipe = byId.get(id)?.recipe
  if (recipe?.kind !== 'terrain') throw new RangeError(`No Stellaris terrain palette for ${id}`)
  return terrainSurfaceLayer(id, grid, recipe)
}

export function createStellarisWorld(id: StellarisClassId, options: StellarisWorldOptions = {}): StellarisWorld {
  const entry = byId.get(id)
  if (!entry) throw new RangeError(`Unknown Stellaris planet class: ${id}`)
  const seed = options.seed ?? entry.seed
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffff) throw new RangeError('Stellaris seed must be an integer from 0 to 16777215')
  const {recipe} = entry
  if (recipe.kind === 'stellar') return {kind: 'stellar', entry, seed, stellar: {...recipe}}
  if (recipe.kind === 'gas') {
    const settings = structuredClone(recipe.settings)
    settings.params = {...settings.params, seed}
    return {kind: 'gas', entry, seed, settings}
  }
  if (recipe.kind === 'geometry') return {kind: 'geometry', entry, seed, geometry: structuredClone(recipe)}
  const width = options.width ?? 257
  if (!Number.isInteger(width) || width < 17 || width > 1025 || width % 2 !== 1) throw new RangeError('Stellaris terrain width must be odd and between 17 and 1025')
  const project = createTerrainProject(entry, recipe, seed, width, options.locale)
  return {kind: 'terrain', entry, seed, project, surfaceLayers: [stellarisSurfaceLayer(id, project.terrain)]}
}

/** The project editor accepts surfaces, while gas and geometry use their own host paths. */
export const stellarisWorldPacks: readonly WorldPack[] = stellarisClasses.flatMap(entry => {
  if (entry.recipe.kind !== 'terrain') return []
  const recipe = entry.recipe
  return [{
    id: `stellaris-${entry.id}`,
    title: stellarisDisplayName(entry.id),
    description: sourceNote(entry),
    referenceUrls: [entry.sourceUrl, stellarisSource.indexUrl],
    create: () => createTerrainProject(entry, recipe, entry.seed, 257),
  }]
})
