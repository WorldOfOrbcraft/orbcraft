/** Three original illustrative surfaces for the existing Stellaris 4.5.2 Gaia class. */
export const gaiaVariations = Object.freeze([
  Object.freeze({id: 'gaia-verdant', title: '苍翠盖亚', seed: 30481, description: '原创示意：一颗青绿与海蓝交织的盖亚星球。'}),
  Object.freeze({id: 'gaia-archipelago', title: '群岛盖亚', seed: 782953, description: '原创示意：另一颗采用不同地形种子的盖亚星球；名称不保证群岛比例。'}),
  Object.freeze({id: 'gaia-horizon', title: '远望盖亚', seed: 1246810, description: '原创示意：第三种程序生成地表，不代表游戏中的特定星球。'}),
])

/** Pass createStellarisWorld imported from @dajiaohuang/orbcraft/worlds. */
export function createGaiaVariation(createStellarisWorld, id, options = {}) {
  const preset = gaiaVariations.find(item => item.id === id)
  if (!preset) throw new RangeError(`Unknown Gaia variation: ${id}`)
  const world = createStellarisWorld('pc_gaia', {seed: preset.seed, ...options})
  if (world.kind !== 'terrain') throw new TypeError('pc_gaia must produce a terrain world')
  world.project.name = preset.title
  world.project.planet.name = preset.title
  world.project.notes += ` ${preset.description} Variation ${preset.id}; procedural seed ${world.seed}.`
  return world
}
