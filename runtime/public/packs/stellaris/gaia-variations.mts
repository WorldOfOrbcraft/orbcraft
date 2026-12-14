/** Three original illustrative surfaces for the existing Stellaris 4.5.2 Gaia class. */
export const gaiaVariations = Object.freeze([
  Object.freeze({id: 'gaia-verdant', title: 'Verdant Gaia', seed: 30481, description: 'An original Orbcraft world with green terrain and blue seas.'}),
  Object.freeze({id: 'gaia-archipelago', title: 'Archipelago Gaia', seed: 782953, description: 'An original Orbcraft world with a distinct terrain seed. The name does not specify island coverage.'}),
  Object.freeze({id: 'gaia-horizon', title: 'Horizon Gaia', seed: 1246810, description: 'An original Orbcraft world with a distinct procedurally generated surface.'}),
])

/** Pass createStellarisWorld imported from @dajiaohuang/orbcraft/worlds. */
export function createGaiaVariation<T extends {kind:string; seed:number|string; project:{name:string; planet:{name:string}; notes:string}}>(
  createStellarisWorld:(kind:'pc_gaia', options:{seed:number})=>T, id:string, options:Record<string,unknown> = {}) {
  const preset = gaiaVariations.find(item => item.id === id)
  if (!preset) throw new RangeError(`Unknown Gaia variation: ${id}`)
  const world = createStellarisWorld('pc_gaia', {seed: preset.seed, ...options})
  if (world.kind !== 'terrain') throw new TypeError('pc_gaia must produce a terrain world')
  world.project.name = preset.title
  world.project.planet.name = preset.title
  world.project.notes += ` ${preset.description} Variation ${preset.id}; procedural seed ${world.seed}.`
  return world
}
