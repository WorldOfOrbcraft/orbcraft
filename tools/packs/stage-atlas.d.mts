// Types of tools/packs/stage-atlas.mjs (the `./packs/stage-atlas` export, Node only; 0.33).
/** Pack groups that can be staged. */
export type AtlasPackGroup = 'solar' | 'paleo'
export interface StageAtlasOptions {
  /** Packs root to copy from. Default: ORBCRAFT_PACKS, else the checkout's public/packs/ (absent in the package). */
  packs?: string
}
export interface StageAtlasResult {
  /** Files under the staged groups. */
  files: number
  bytes: number
  /** Files written (new or changed). */
  copied: number
  /** Files checked against a manifest checksum. */
  verified: number
}
/** The checkout's packs root beside the tool; it does not exist in the installed package. */
export const checkoutPacks: string
/**
 * Copies the named pack groups into `destination` after checking each manifest's files and checksums. Does not prune
 * the destination or follow symbolic links. The last argument may be `{packs}` naming the packs root.
 */
export function stageAtlasPacks(destination: string, ...groups: [...AtlasPackGroup[], StageAtlasOptions] | AtlasPackGroup[]): StageAtlasResult
