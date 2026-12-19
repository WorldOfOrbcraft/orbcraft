// 0.37.0: the checks of a content pack without the geometry kernel in a page's first load. `parseContentPack` checks the
// topology of the region layers with `checkRegionTopology`, whose kernel is WebAssembly built into the script (35 kB
// of base64, 27.5 kB gzip of the 27.7 kB that `parseContentPack` and `indexChronoScale` cost a page). These load it with
// import() when a pack has region layers to check (and `topology` is not false), so a pack of events, claims and
// entities is read with the checks alone; the problems are those `validateContentPack` lists.
import {ContentPackError, contentPackProblems, type PackProblem, type ValidateOptions} from './packCheck'
import type {ContentPack} from './types'

/**
 * `validateContentPack`, with the topology checker loaded on demand: resolves to the same problems, in the same order.
 * A pack with no region layers, or `topology: false`, loads nothing more.
 */
export async function validateContentPackAsync(pack: ContentPack, options: ValidateOptions = {}): Promise<PackProblem[]> {
  const topology = options.topology !== false && pack.regionLayers?.length ? (await import('./regions')).checkRegionTopology : undefined
  return contentPackProblems(pack, options, topology)
}

/**
 * `parseContentPack`, with the topology checker loaded on demand: JSON text or an object, resolved when it is a valid
 * pack and rejected with `ContentPackError` when not (a `SyntaxError` for text that is not JSON).
 */
export async function parseContentPackAsync(input: string | unknown, options: ValidateOptions = {}): Promise<ContentPack> {
  const pack = (typeof input === 'string' ? JSON.parse(input) : input) as ContentPack
  if (!pack || typeof pack !== 'object') throw new ContentPackError([{path: '', message: 'not an object'}])
  const problems = await validateContentPackAsync(pack, options)
  if (problems.length) throw new ContentPackError(problems)
  return pack
}
