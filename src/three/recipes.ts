/** Renderer input contracts. World packs produce these; the renderer owns their shape. */
export type LocalModelRecipe =
  | {kind: 'geometry'; shape: 'ring-segment'; arcDegrees: number; innerRadiusM: number; radialWidthM: number; damage: number; shielded: boolean; color: string}
  | {kind: 'geometry'; shape: 'station' | 'ship'; dimensionsM: readonly [number, number, number]; modules: number; shielded: boolean; color: string}
  | {kind: 'geometry'; shape: 'irregular-body' | 'debris' | 'rift'; dimensionsM: readonly [number, number, number]; fragments: number; color: string}

export interface StellarObjectRecipe {
  kind: 'stellar'
  appearance: 'photosphere' | 'giant' | 'brown-dwarf' | 'protostar' | 'black-hole' | 'neutron' | 'pulsar' | 'toxic' | 'rift'
  color: string
}

/** @deprecated 0.27.0: renamed `LocalModelRecipe`. Removed in 0.28. */
export type StellarisGeometryRecipe = LocalModelRecipe
/** @deprecated 0.27.0: renamed `StellarObjectRecipe`. Removed in 0.28. */
export type StellarisStellarRecipe = StellarObjectRecipe
