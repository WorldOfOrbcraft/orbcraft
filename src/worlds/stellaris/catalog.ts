import type {GasSettings} from '../../procedural'
import type {TerrainRecipe} from '../../terrain/procedural'

export const stellarisSource = {
  version: '4.5.2',
  checksum: '9776',
  steamBuild: 25664273,
  indexUrl: 'https://stellarisdb.com/planet-classes',
  totalClasses: 67,
  omittedStellarIds: [],
} as const

export type StellarisClassId = `pc_${string}`
export type StellarisGroup = 'standard-habitable' | 'special-habitable' | 'uninhabitable' | 'event' | 'artificial' | 'stellar'

export interface StellarisTerrainRecipe extends Pick<TerrainRecipe, 'amplitudeM' | 'oceanBiasM' | 'frequency'> {
  kind: 'terrain'
  radiusM: number
  palette: readonly [string, string, string]
}

export interface StellarisGasRecipe {
  kind: 'gas'
  settings: GasSettings
}

export type StellarisGeometryRecipe =
  | {kind: 'geometry'; shape: 'ring-segment'; arcDegrees: number; innerRadiusM: number; radialWidthM: number; damage: number; shielded: boolean; color: string}
  | {kind: 'geometry'; shape: 'station' | 'ship'; dimensionsM: readonly [number, number, number]; modules: number; shielded: boolean; color: string}
  | {kind: 'geometry'; shape: 'irregular-body' | 'debris' | 'rift'; dimensionsM: readonly [number, number, number]; fragments: number; color: string}

export interface StellarisStellarRecipe {
  kind: 'stellar'
  appearance: 'photosphere' | 'giant' | 'brown-dwarf' | 'protostar' | 'black-hole' | 'neutron' | 'pulsar' | 'toxic' | 'rift'
  color: string
}

export type StellarisRecipe = StellarisStellarRecipe | StellarisTerrainRecipe | StellarisGasRecipe | StellarisGeometryRecipe

function terrain(radiusKm: number, amplitudeM: number, oceanBiasM: number, frequency: number, low: string, mid: string, high: string): StellarisTerrainRecipe {
  return {kind: 'terrain', radiusM: radiusKm * 1_000, amplitudeM, oceanBiasM, frequency, palette: [low, mid, high]}
}

function ring(arcDegrees: number, damage: number, color: string, shielded = false): StellarisGeometryRecipe {
  return {kind: 'geometry', shape: 'ring-segment', arcDegrees, innerRadiusM: 70_000_000_000, radialWidthM: 850_000, damage, color, shielded}
}

function structure(shape: 'station' | 'ship', dimensionsM: readonly [number, number, number], modules: number, color: string, shielded = false): StellarisGeometryRecipe {
  return {kind: 'geometry', shape, dimensionsM, modules, color, shielded}
}

function body(shape: 'irregular-body' | 'debris' | 'rift', dimensionsM: readonly [number, number, number], fragments: number, color: string): StellarisGeometryRecipe {
  return {kind: 'geometry', shape, dimensionsM, fragments, color}
}

type ClassRow = readonly [id: StellarisClassId, nameEn: string, nameZh: string, group: StellarisGroup, recipe: StellarisRecipe]
const rows = [
  ['pc_desert', 'Desert World', '沙漠星球', 'standard-habitable', terrain(5950, 5800, -3500, 4.3, '#7e452b', '#ce8a41', '#f9d995')],
  ['pc_arid', 'Arid World', '干旱星球', 'standard-habitable', terrain(6100, 8400, -2400, 4.8, '#65382a', '#ba6a47', '#f2c587')],
  ['pc_savannah', 'Savanna World', '稀树草原星球', 'standard-habitable', terrain(6350, 4600, -1400, 2.8, '#47646b', '#a1954b', '#e8b477')],
  ['pc_tropical', 'Tropical World', '热带星球', 'standard-habitable', terrain(6250, 6400, 800, 5.6, '#11394b', '#267f56', '#a2c77d')],
  ['pc_continental', 'Continental World', '陆地星球', 'standard-habitable', terrain(6400, 9100, 400, 2.8, '#0c355b', '#65855b', '#e4d8b9')],
  ['pc_ocean', 'Ocean World', '海洋星球', 'standard-habitable', terrain(6650, 7800, 2800, 4.1, '#081e58', '#247c99', '#e2d6a4')],
  ['pc_tundra', 'Tundra World', '苔原星球', 'standard-habitable', terrain(6050, 5200, -600, 3.9, '#2f536d', '#8d8872', '#e7e5da')],
  ['pc_arctic', 'Arctic World', '极地星球', 'standard-habitable', terrain(5900, 4500, -2100, 3.3, '#5184ac', '#a9d4df', '#f3f7ff')],
  ['pc_alpine', 'Alpine World', '高山星球', 'standard-habitable', terrain(6350, 14000, -2600, 5.5, '#46656a', '#827971', '#faf6e9')],

  ['pc_volcanic', 'Volcanic World', '火山星球', 'special-habitable', terrain(6700, 8500, -2600, 7.2, '#ff974a', '#4f252d', '#181d29')],
  ['pc_nuked', 'Tomb World', '死寂星球', 'special-habitable', terrain(6290, 5300, -2900, 4.7, '#4b403d', '#817164', '#c7b290')],
  ['pc_hive', 'Hive World', '蜂巢星球', 'special-habitable', terrain(6420, 6100, -2000, 9.1, '#331c37', '#86456c', '#e4ad83')],
  ['pc_machine', 'Machine World', '机械星球', 'special-habitable', terrain(6040, 1700, -1000, 10.3, '#1b3540', '#496575', '#a7c8cc')],
  ['pc_gaia', 'Gaia World', '盖亚星球', 'special-habitable', terrain(6800, 7500, 450, 3.3, '#164e7b', '#66a556', '#f2dca1')],
  ['pc_nanotech', 'Nanite World', '纳米星球', 'special-habitable', terrain(5930, 3300, -1700, 11.5, '#2f485c', '#6aaeb0', '#e1e4c2')],
  ['pc_city', 'Ecumenopolis', '都市星球', 'special-habitable', terrain(6510, 1400, -1000, 12, '#202c4b', '#777895', '#f5ca91')],
  ['pc_relic', 'Relic World', '遗落星球', 'special-habitable', terrain(6420, 6200, -2100, 8.3, '#3f444b', '#93817a', '#ded1b9')],

  ['pc_gas_giant', 'Gas Giant', '气态巨行星', 'uninhabitable', {kind: 'gas', settings: {preset: 'gasGiant', params: {gasColorZone: '#e8c18b', gasColorBelt: '#82554b', gasColorAccent: '#b08580', gasColorPolar: '#a7abbc'}}}],
  ['pc_asteroid', 'Asteroid', '小行星', 'uninhabitable', body('irregular-body', [480_000, 380_000, 310_000], 0, '#887f77')],
  ['pc_ice_asteroid', 'Ice Asteroid', '冰质小行星', 'uninhabitable', body('irregular-body', [430_000, 290_000, 270_000], 0, '#9ec9df')],
  ['pc_rare_crystal_asteroid', 'Crystalline Asteroid', '稀有晶体小行星', 'uninhabitable', body('irregular-body', [400_000, 390_000, 250_000], 0, '#bb99eb')],
  ['pc_molten', 'Molten World', '熔融星球', 'uninhabitable', terrain(5200, 7200, -3200, 9.4, '#ffe18c', '#b33c21', '#3f1a2d')],
  ['pc_barren', 'Barren World', '荒芜星球', 'uninhabitable', terrain(4600, 9000, -5500, 7.3, '#4a3933', '#a27b62', '#d8b78d')],
  ['pc_barren_cold', 'Barren World', '寒冷荒芜星球', 'uninhabitable', terrain(4530, 8100, -5100, 6.5, '#333b50', '#818496', '#c9c2c0')],
  ['pc_toxic', 'Toxic World', '剧毒星球', 'uninhabitable', terrain(6200, 4100, -1900, 4.8, '#50423a', '#88804a', '#dccd72')],
  ['pc_frozen', 'Frozen World', '冰封星球', 'uninhabitable', terrain(4910, 5100, -3500, 5.7, '#475884', '#8fb3ca', '#eadfe7')],
  ['pc_crystal_asteroid', 'Crystalline Asteroid', '晶体小行星', 'uninhabitable', body('irregular-body', [480_000, 350_000, 210_000], 0, '#79cdcf')],

  ['pc_machine_broken', 'Broken AI World', '破损机械星球', 'event', terrain(5950, 8300, -4600, 11.4, '#18262b', '#52656b', '#c3815b')],
  ['pc_shielded', 'Shielded World', '屏障星球', 'event', terrain(6160, 2400, -1000, 5.8, '#30305f', '#6d5aa0', '#aea6d8')],
  ['pc_ai', 'AI World', '人工智能星球', 'event', terrain(6450, 2400, -1400, 10.2, '#262832', '#56647d', '#deaa8e')],
  ['pc_infested', 'Infested World', '受侵染星球', 'event', terrain(6350, 7200, -2900, 9.8, '#402447', '#96595f', '#d4b67d')],
  ['pc_shrouded', 'Shrouded World', '虚境笼罩星球', 'event', terrain(5900, 2800, -1200, 3.8, '#2c2543', '#685482', '#d1aac7')],
  ['pc_broken', 'Broken World', '破损星球', 'event', terrain(4390, 19000, -8500, 10.1, '#31262d', '#68544e', '#d59672')],
  ['pc_shattered', 'Shattered World', '粉碎星球', 'event', body('debris', [14_200_000, 12_400_000, 12_800_000], 26, '#826d65')],
  ['pc_astral_scar', 'Astral Scar', '星界裂痕', 'event', body('rift', [3_000_000, 8_000_000, 1_200_000], 12, '#7a9bdc')],
  ['pc_gray_goo', 'Nanite World', '灰蛊纳米星球', 'event', terrain(6170, 3700, -2200, 12.1, '#394e54', '#778481', '#c5bfa7')],
  ['pc_egg_cracked', 'Cracked World', '裂壳星球', 'event', terrain(5470, 10900, -3700, 8.8, '#632843', '#9f695f', '#f4c180')],
  ['pc_shattered_2', 'Shattered World', '粉碎星球变体', 'event', body('debris', [15_000_000, 10_800_000, 13_300_000], 42, '#ad7969')],
  ['pc_cutholoid', 'Asteroid', '库索罗伊德小行星', 'event', body('irregular-body', [740_000, 530_000, 620_000], 0, '#9071a5')],
  ['pc_junk', 'Junk Moon', '废料卫星', 'event', terrain(1710, 3300, -2100, 10.4, '#504744', '#98715b', '#d6a88f')],

  ['pc_ringworld_habitable', 'Ring Segment', '宜居环段', 'artificial', ring(88, 0, '#4a9e83')],
  ['pc_shattered_ring_habitable', 'Shattered Ring Segment', '破碎宜居环段', 'artificial', ring(85, 0.42, '#8a996c')],
  ['pc_habitat', 'Orbital Habitat', '轨道居住站', 'artificial', structure('station', [88_000, 62_000, 25_000], 8, '#94b3cb')],
  ['pc_cosmogenesis_world', 'Synaptic Lathe', '突触凝练机', 'artificial', structure('station', [300_000, 175_000, 165_000], 24, '#c0a0e8')],
  ['pc_ark', 'Arkship', '方舟舰', 'artificial', structure('ship', [210_000, 61_000, 43_000], 10, '#a6af97')],
  ['pc_cybrex', 'Ring Segment', '赛博勒克斯环段', 'artificial', ring(87, 0.31, '#b78c74')],
  ['pc_ringworld_habitable_damaged', 'Damaged Ring Segment', '受损宜居环段', 'artificial', ring(88, 0.64, '#a3ad7b')],
  ['pc_ringworld_tech', 'Ring Segment', '技术环段', 'artificial', ring(88, 0, '#8eafb8')],
  ['pc_ringworld_tech_damaged', 'Damaged Ring Segment', '受损技术环段', 'artificial', ring(88, 0.71, '#9a786a')],
  ['pc_ringworld_seam', 'Ring Segment', '环世界接缝', 'artificial', ring(2, 0, '#7f979a')],
  ['pc_ringworld_seam_damaged', 'Damaged Ring Segment', '受损环世界接缝', 'artificial', ring(2, 0.82, '#9e7064')],
  ['pc_ringworld_shielded', 'Shielded Segment', '屏障环段', 'artificial', ring(88, 0, '#9582c6', true)],
  ['pc_habitat_shielded', 'Shielded Habitat', '屏障居住站', 'artificial', structure('station', [88_000, 62_000, 25_000], 8, '#a193dd', true)],
  ['pc_b_star', 'Class B', 'B 型恒星', 'stellar', {kind: 'stellar', appearance: 'photosphere', color: '#a5bbff'}],
  ['pc_a_star', 'Class A', 'A 型恒星', 'stellar', {kind: 'stellar', appearance: 'photosphere', color: '#d1deff'}],
  ['pc_f_star', 'Class F', 'F 型恒星', 'stellar', {kind: 'stellar', appearance: 'photosphere', color: '#fff2d6'}],
  ['pc_g_star', 'Class G', 'G 型恒星', 'stellar', {kind: 'stellar', appearance: 'photosphere', color: '#ffdf96'}],
  ['pc_k_star', 'Class K', 'K 型恒星', 'stellar', {kind: 'stellar', appearance: 'photosphere', color: '#ffa65d'}],
  ['pc_m_star', 'Class M', 'M 型恒星', 'stellar', {kind: 'stellar', appearance: 'photosphere', color: '#ff7856'}],
  ['pc_m_giant_star', 'Class M Red Giant', 'M 型红巨星', 'stellar', {kind: 'stellar', appearance: 'giant', color: '#ff633d'}],
  ['pc_t_star', 'Class T Brown Dwarf', 'T 型褐矮星', 'stellar', {kind: 'stellar', appearance: 'brown-dwarf', color: '#b46550'}],
  ['pc_black_hole', 'Black Hole', '黑洞', 'stellar', {kind: 'stellar', appearance: 'black-hole', color: '#ffaf55'}],
  ['pc_neutron_star', 'Neutron Star', '中子星', 'stellar', {kind: 'stellar', appearance: 'neutron', color: '#bfedff'}],
  ['pc_pulsar', 'Pulsar', '脉冲星', 'stellar', {kind: 'stellar', appearance: 'pulsar', color: '#70bfff'}],
  ['pc_toxoid_star', 'Viridescent Lightbringer', '碧辉之星', 'stellar', {kind: 'stellar', appearance: 'toxic', color: '#83ff68'}],
  ['pc_rift_star', 'Astral Scar', '星界裂痕（系统中心）', 'stellar', {kind: 'stellar', appearance: 'rift', color: '#c798ff'}],
  ['pc_protostar', 'Protostar', '原恒星', 'stellar', {kind: 'stellar', appearance: 'protostar', color: '#ffad71'}],
] as const satisfies readonly ClassRow[]

export interface StellarisClass {
  id: StellarisClassId
  nameEn?: string
  /** Legacy display label with unverified localization provenance. */
  nameZh: string
  group: StellarisGroup
  sourceVersion: string
  sourceUrl: string
  seed: number
  recipe: StellarisRecipe
}

function defaultSeed(id: StellarisClassId) {
  let hash = 2166136261
  for (const character of id) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619)
  // Stay within the exact integer range of common GPU float uniforms.
  return hash & 0xffffff
}

export {stellarisDisplayName, stellarisLocales, stellarisNameSource} from './localisation'
export type {StellarisLocale} from './localisation'

export const stellarisClasses: readonly StellarisClass[] = rows.map(([id, nameEn, nameZh, group, recipe]) => ({
  id, nameEn, nameZh, group, recipe, seed: defaultSeed(id),
  sourceVersion: stellarisSource.version,
  sourceUrl: `${stellarisSource.indexUrl}/${id.replaceAll('_', '-')}`,
}))
