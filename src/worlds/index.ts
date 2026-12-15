import {definePlanet, type LonLat} from '../core/types'
import {generateTerrain} from '../terrain/procedural'
import {draftFeature} from '../editor/brush'
import type {WorldProject} from '../editor/project'
import {fantasyWorldPacks} from './fantasy'
export * from './terrain'
export interface WorldPack {id: string; title: string; description: string; referenceUrls: string[]; create(): WorldProject}
function pack(id: string, title: string, seed: number, locations: [string, LonLat][], referenceUrls: string[], description: string): WorldPack {
  return {id, title, description, referenceUrls, create() {
    return {version: 1, name: title, planet: definePlanet({id, name: title, radiusM: 4_200_000, coordinates: 'body-fixed-east-north-degrees'}), camera: {longitude: 0, latitude: 0, zoom: 1.7}, terrain: generateTerrain({seed, width: 257, height: 129, amplitudeM: 7000, oceanBiasM: 800, frequency: 3}), layers: [{id: 'places', visible: true, features: locations.map(([name, position], i) => draftFeature(`${id}-${i}`, 'point', [position], name))}], notes: description, referenceUrls}
  }}
}
const packs: WorldPack[] = [
  pack('pelagos', 'Pelagos / 原创星球', 42, [['初始地点', [0, 10]]], [], '程序生成的原创练习世界。半径、地形与地点均可编辑。'),
  ...fantasyWorldPacks,
]
/** The packs the studio lists: the library's own, and those a site registered with `registerWorldPack`. Live: it follows registrations. */
export const worldPacks: readonly WorldPack[] = packs
/**
 * Adds a world pack of the site's own (0.27.0: where the Stellaris classes of 0.26 were, which a site now carries
 * itself with its own colours): `registerWorldPack({id, title, description, referenceUrls, create: () => terrainWorld(...).project})`.
 * Returns the function that takes it away again. Throws for an id that is listed already.
 */
export function registerWorldPack(entry: WorldPack): () => void {
  if (packs.some(p => p.id === entry.id)) throw new RangeError(`registerWorldPack: a pack with id ${entry.id} is listed already`)
  packs.push(entry)
  return () => {const i = packs.indexOf(entry); if (i >= 0) packs.splice(i, 1)}
}
