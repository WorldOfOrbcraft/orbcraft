import {definePlanet} from '../../core/types'
import type {ScalarLayer} from '../../core/scene'
import type {WorldProject} from '../../editor/project'
import type {GasSettings} from '../../procedural'
import type {ElevationGrid} from '../../terrain/grid'
import {generateTerrain} from '../../terrain/procedural'
import type {WorldPack} from '..'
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
  const terrain = generateTerrain({
    seed, width, height: (width + 1) / 2, frequency: recipe.frequency,
    amplitudeM: recipe.amplitudeM, oceanBiasM: recipe.oceanBiasM,
  })
  const id = `stellaris-${entry.id}`
  const name = stellarisDisplayName(entry.id, locale)
  return {
    version: 1,
    name,
    planet: definePlanet({id, name, radiusM: recipe.radiusM, coordinates: 'body-fixed-east-north-degrees'}),
    camera: {longitude: 0, latitude: 0, zoom: 1.7},
    terrain,
    layers: [],
    notes: sourceNote(entry),
    referenceUrls: [entry.sourceUrl, stellarisSource.indexUrl],
    settings: {backend: 'three', projection: 'orthographic', lod: 'sphere', seaLevelM: 0, exaggeration: 1,
      seed, scalar: false, classes: false, timeMyr: 0, drift: false},
  }
}

/** Recreate the original palette layer against an edited or restored project grid. */
export function stellarisSurfaceLayer(id: StellarisClassId, grid: ElevationGrid): ScalarLayer {
  const recipe = byId.get(id)?.recipe
  if (recipe?.kind !== 'terrain') throw new RangeError(`No Stellaris terrain palette for ${id}`)
  const {amplitudeM, oceanBiasM, palette} = recipe
  return {id, kind: 'scalar', grid, domain: [-amplitudeM - oceanBiasM, amplitudeM - oceanBiasM], palette, opacity: 1}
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
