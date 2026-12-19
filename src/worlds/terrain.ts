import {definePlanet} from '../core/types'
import type {ScalarLayer} from '../core/scene'
import type {WorldProject} from '../editor/project'
import type {ElevationGrid} from '../core/elevationGrid'
import {generateTerrain, type TerrainRecipe} from '../terrain/procedural'

/**
 * A terrain world a site authors (0.27.0; the mechanism the Stellaris classes of 0.26 used, without any of their colours): the
 * planet's radius in metres, the surface's relief in metres (`amplitudeM` about `oceanBiasM`), and the three colours of its
 * palette from low to high. Colours, names and seeds are the site's: the library carries none.
 */
export interface TerrainWorldRecipe extends Pick<TerrainRecipe, 'amplitudeM' | 'oceanBiasM' | 'frequency'> {
  radiusM: number
  /** Colours of the surface from its lowest to its highest ground. */
  palette: readonly [string, string, string]
}

export interface TerrainWorldOptions {
  /** The id of the project's planet and of its palette layer. */
  id: string
  /** The project's and the planet's name. */
  name: string
  seed: number
  recipe: TerrainWorldRecipe
  /** Longitude node count, odd (the latitude grid is derived at 2:1 angular sampling). Default 257. */
  width?: number
  /** The project's notes (default none) and reference links. */
  notes?: string
  referenceUrls?: readonly string[]
}

/** What `terrainWorld` makes: a project for the editor and the palette layer over its surface. */
export interface TerrainWorld {
  project: WorldProject
  surfaceLayers: [ScalarLayer]
}

/** The palette layer of a terrain recipe over a surface, for a project that was edited or restored (the colours follow the grid). */
export function terrainSurfaceLayer(id: string, grid: ElevationGrid, recipe: Pick<TerrainWorldRecipe, 'amplitudeM' | 'oceanBiasM' | 'palette'>): ScalarLayer {
  const {amplitudeM, oceanBiasM, palette} = recipe
  return {id, kind: 'scalar', grid, domain: [-amplitudeM - oceanBiasM, amplitudeM - oceanBiasM], palette, opacity: 1}
}

/**
 * A generated terrain world (0.27.0): `WorldProject` for the editor and the palette layer for drawing it. The seed and the
 * recipe decide the surface; every call returns its own grid. Throws for a width that is not odd or lies outside 17 to 1025.
 */
export function terrainWorld(options: TerrainWorldOptions): TerrainWorld {
  const {id, name, seed, recipe, width = 257} = options
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffff) throw new RangeError('terrainWorld: seed must be an integer from 0 to 16777215')
  if (!Number.isInteger(width) || width < 17 || width > 1025 || width % 2 !== 1) throw new RangeError('terrainWorld: width must be odd and between 17 and 1025')
  const terrain = generateTerrain({seed, width, height: (width + 1) / 2, frequency: recipe.frequency, amplitudeM: recipe.amplitudeM, oceanBiasM: recipe.oceanBiasM})
  const project: WorldProject = {
    version: 1, name,
    planet: definePlanet({id, name, radiusM: recipe.radiusM, coordinates: 'body-fixed-east-north-degrees'}),
    camera: {longitude: 0, latitude: 0, zoom: 1.7},
    terrain, layers: [], notes: options.notes ?? '', referenceUrls: [...options.referenceUrls ?? []],
    settings: {backend: 'three', projection: 'orthographic', lod: 'sphere', seaLevelM: 0, exaggeration: 1, seed, scalar: false, classes: false, timeMyr: 0, drift: false},
  }
  return {project, surfaceLayers: [terrainSurfaceLayer(id, terrain, recipe)]}
}
