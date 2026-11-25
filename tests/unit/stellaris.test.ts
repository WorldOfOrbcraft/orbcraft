import {describe, expect, it} from 'vitest'
import {decodeProject, encodeProject} from '../../src/editor/project'
import {parseGasSettings, serializeGasSettings} from '../../src/procedural'
import {createStellarisWorld, stellarisClasses, stellarisCoverage, stellarisSurfaceLayer, stellarisWorldPacks} from '../../src/worlds/stellaris'

// Independently enumerated from the game-derived 4.5.2 index, in source order.
const expectedIds = [
  'pc_b_star', 'pc_a_star', 'pc_f_star', 'pc_g_star', 'pc_k_star', 'pc_m_star', 'pc_m_giant_star', 'pc_t_star', 'pc_black_hole', 'pc_neutron_star', 'pc_pulsar', 'pc_toxoid_star', 'pc_rift_star', 'pc_protostar',
  'pc_desert', 'pc_arid', 'pc_savannah', 'pc_tropical', 'pc_continental', 'pc_ocean', 'pc_tundra', 'pc_arctic', 'pc_alpine', 'pc_volcanic',
  'pc_nuked', 'pc_hive', 'pc_machine', 'pc_gaia', 'pc_nanotech', 'pc_ringworld_habitable', 'pc_shattered_ring_habitable', 'pc_habitat',
  'pc_cosmogenesis_world', 'pc_city', 'pc_relic', 'pc_ark', 'pc_gas_giant', 'pc_asteroid', 'pc_ice_asteroid', 'pc_rare_crystal_asteroid',
  'pc_molten', 'pc_barren', 'pc_barren_cold', 'pc_toxic', 'pc_frozen', 'pc_machine_broken', 'pc_shielded', 'pc_ai', 'pc_infested',
  'pc_cybrex', 'pc_ringworld_habitable_damaged', 'pc_ringworld_tech', 'pc_ringworld_tech_damaged', 'pc_ringworld_seam',
  'pc_ringworld_seam_damaged', 'pc_shrouded', 'pc_broken', 'pc_shattered', 'pc_astral_scar', 'pc_gray_goo', 'pc_egg_cracked',
  'pc_crystal_asteroid', 'pc_ringworld_shielded', 'pc_habitat_shielded', 'pc_shattered_2', 'pc_cutholoid', 'pc_junk',
]

describe('Stellaris 4.5.2 class pack', () => {
  it('matches the pinned game-derived class manifest', () => {
    expect(stellarisClasses.map(entry => entry.id).sort()).toEqual([...expectedIds].sort())
    expect(stellarisCoverage).toMatchObject({
      expected: 67, included: 67, standardHabitable: 9,
      recipes: {terrain: 31, gas: 1, geometry: 21, stellar: 14},
      source: {version: '4.5.2', checksum: '9776', steamBuild: 25664273, totalClasses: 67},
    })
    expect(new Set(stellarisClasses.map(entry => entry.seed)).size).toBe(67)
    for (const entry of stellarisClasses) {
      expect(entry.nameZh).toMatch(/\p{Script=Han}/u)
      expect(entry.sourceVersion).toBe('4.5.2')
      expect(new URL(entry.sourceUrl).pathname).toBe(`/planet-classes/${entry.id.replaceAll('_', '-')}`)
      expect(createStellarisWorld(entry.id, {width: 17}).kind).toBe(entry.recipe.kind)
    }
  })

  it('generates reproducible but independently editable, serializable worlds', () => {
    const first = createStellarisWorld('pc_ocean', {seed: 17, width: 33})
    const second = createStellarisWorld('pc_ocean', {seed: 17, width: 33})
    const different = createStellarisWorld('pc_ocean', {seed: 18, width: 33})
    if (first.kind !== 'terrain' || second.kind !== 'terrain' || different.kind !== 'terrain') throw Error('Ocean class requires an editable terrain project')
    const {project} = first
    expect(project.terrain).toMatchObject({width: 33, height: 17, bounds: [-180, -90, 180, 90]})
    expect(first.surfaceLayers[0].grid).toBe(project.terrain)
    expect(project.terrain.values).toEqual(second.project.terrain.values)
    expect(project.terrain.values).not.toEqual(different.project.terrain.values)
    project.terrain.values[50] += 73
    expect(project.terrain.values[50]).not.toBe(second.project.terrain.values[50])
    const restored = decodeProject(encodeProject(project))
    expect(restored).toEqual(project)
    expect(stellarisSurfaceLayer(first.entry.id, restored.terrain).grid).toBe(restored.terrain)
    expect(stellarisWorldPacks).toHaveLength(31)
    expect(stellarisWorldPacks.every(pack => pack.create().terrain.values.length === 257 * 129)).toBe(true)
  })

  it('round trips the gas preset and describes non-spherical classes separately', () => {
    const gas = createStellarisWorld('pc_gas_giant', {seed: 123})
    if (gas.kind !== 'gas') throw Error('Gas giant requires procedural settings')
    expect(parseGasSettings(serializeGasSettings(gas.settings))).toMatchObject({preset: 'gasGiant', params: {seed: 123}})
    expect(createStellarisWorld('pc_ringworld_habitable_damaged')).toMatchObject({kind: 'geometry', geometry: {shape: 'ring-segment', damage: 0.64}})
    expect(createStellarisWorld('pc_habitat_shielded')).toMatchObject({kind: 'geometry', geometry: {shape: 'station', shielded: true}})
    expect(createStellarisWorld('pc_ark')).toMatchObject({kind: 'geometry', geometry: {shape: 'ship'}})
    expect(createStellarisWorld('pc_astral_scar')).toMatchObject({kind: 'geometry', geometry: {shape: 'rift'}})
    expect(() => createStellarisWorld('pc_unknown')).toThrow(RangeError)
    expect(() => createStellarisWorld('pc_continental', {seed: -1})).toThrow(RangeError)
    expect(() => createStellarisWorld('pc_continental', {width: 18})).toThrow(RangeError)
  })
})
