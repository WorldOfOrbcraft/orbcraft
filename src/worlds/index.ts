import {definePlanet, type LonLat} from '../core/types'
import {generateTerrain} from '../terrain/procedural'
import {draftFeature} from '../editor/brush'
import type {WorldProject} from '../editor/project'
import {stellarisWorldPacks} from './stellaris'
import {outlineWorldPack} from './outlines'
export * from './stellaris'
export * from './outlines'
export interface WorldPack {id: string; title: string; description: string; referenceUrls: string[]; create(): WorldProject}
function pack(id: string, title: string, seed: number, locations: [string, LonLat][], referenceUrls: string[], description: string): WorldPack {
  return {id, title, description, referenceUrls, create() {
    return {version: 1, name: title, planet: definePlanet({id, name: title, radiusM: 4_200_000, coordinates: 'body-fixed-east-north-degrees'}), camera: {longitude: 0, latitude: 0, zoom: 1.7}, terrain: generateTerrain({seed, width: 257, height: 129, amplitudeM: 7000, oceanBiasM: 800, frequency: 3}), layers: [{id: 'places', visible: true, features: locations.map(([name, position], i) => draftFeature(`${id}-${i}`, 'point', [position], name))}], notes: description, referenceUrls}
  }}
}
export const worldPacks: readonly WorldPack[] = [
  pack('pelagos', 'Pelagos / 原创星球', 42, [['初始地点', [0, 10]]], [], '程序生成的原创练习世界。半径、地形与地点均可编辑。'),
  outlineWorldPack({
    id: 'two-seas', title: 'Two Seas / 原创双海', seed: 77, radiusM: 4_200_000, referenceUrls: [],
    description: '原创练习世界：两块虚构陆地。轮廓、地点、半径与地形均为作者设定的示意，可编辑。',
    regions: [
      {id: 'north-land', label: 'North Land', position: [-40, 35], outline: [[-70, 25], [-60, 45], [-35, 52], [-10, 42], [-15, 22], [-45, 15]]},
      {id: 'south-land', label: 'South Land', position: [60, -25], outline: [[30, -10], [40, -30], [65, -45], [95, -35], [90, -15], [60, -5]]},
    ],
  }),
  ...stellarisWorldPacks,
]
