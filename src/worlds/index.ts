import {definePlanet, type LonLat} from '../core/types'
import {generateTerrain} from '../terrain/procedural'
import {draftFeature} from '../editor/brush'
import type {WorldProject} from '../editor/project'
import {stellarisWorldPacks} from './stellaris'
import {fantasyWorldPacks} from './fantasy'
export * from './stellaris'
export interface WorldPack {id: string; title: string; description: string; referenceUrls: string[]; create(): WorldProject}
function pack(id: string, title: string, seed: number, locations: [string, LonLat][], referenceUrls: string[], description: string): WorldPack {
  return {id, title, description, referenceUrls, create() {
    return {version: 1, name: title, planet: definePlanet({id, name: title, radiusM: 4_200_000, coordinates: 'body-fixed-east-north-degrees'}), camera: {longitude: 0, latitude: 0, zoom: 1.7}, terrain: generateTerrain({seed, width: 257, height: 129, amplitudeM: 7000, oceanBiasM: 800, frequency: 3}), layers: [{id: 'places', visible: true, features: locations.map(([name, position], i) => draftFeature(`${id}-${i}`, 'point', [position], name))}], notes: description, referenceUrls}
  }}
}
export const worldPacks: readonly WorldPack[] = [
  pack('pelagos', 'Pelagos / 原创星球', 42, [['初始地点', [0, 10]]], [], '程序生成的原创练习世界。半径、地形与地点均可编辑。'),
  ...fantasyWorldPacks,
  ...stellarisWorldPacks,
]
