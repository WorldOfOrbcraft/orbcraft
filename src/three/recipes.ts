/** Renderer input contracts. World packs produce these; the renderer owns their shape. */
export type StellarisGeometryRecipe =
  | {kind: 'geometry'; shape: 'ring-segment'; arcDegrees: number; innerRadiusM: number; radialWidthM: number; damage: number; shielded: boolean; color: string}
  | {kind: 'geometry'; shape: 'station' | 'ship'; dimensionsM: readonly [number, number, number]; modules: number; shielded: boolean; color: string}
  | {kind: 'geometry'; shape: 'irregular-body' | 'debris' | 'rift'; dimensionsM: readonly [number, number, number]; fragments: number; color: string}

export interface StellarisStellarRecipe {
  kind: 'stellar'
  appearance: 'photosphere' | 'giant' | 'brown-dwarf' | 'protostar' | 'black-hole' | 'neutron' | 'pulsar' | 'toxic' | 'rift'
  color: string
}
