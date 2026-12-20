// Differences and three-way merges of world projects (0.49): the studio's `WorldProject` (layers of vector features,
// terrain, camera, notes) compared and merged as `./content/pack-diff` does content packs. Layers and features are
// matched by id; the terrain grid's values (a Float32Array) compare as one value.
import type {WorldProject} from '../editor/project'
import {diffDocuments, mergeDocuments, summarizeDiff, type DocumentDiff, type ItemPatterns, type MergeOptions, type MergeConflict} from '../content/packDiff'
import type {KeyRule} from '../content/docPath'

/** Layers and their features by id; the rest of a project by position. */
export const WORLD_PROJECT_KEYS: KeyRule = path => path.length === 1 && path[0] === 'layers' ? 'id' : path.length === 3 && path[0] === 'layers' && path[2] === 'features' ? 'id' : path[0] === 'terrain' ? null : undefined
/** Layers and features are the items of a project. */
export const WORLD_PROJECT_ITEMS: ItemPatterns = [['layers'], ['layers', '*', 'features']]

export function diffWorldProjects(a: WorldProject, b: WorldProject): DocumentDiff {
  const ops = diffDocuments(a, b, {keys: WORLD_PROJECT_KEYS})
  return {ops, ...summarizeDiff(ops, WORLD_PROJECT_ITEMS)}
}
export function mergeWorldProjects3(base: WorldProject, ours: WorldProject, theirs: WorldProject, options: Omit<MergeOptions, 'keys' | 'items'> = {}): {project: WorldProject; conflicts: MergeConflict[]} {
  const {value, conflicts} = mergeDocuments(base, ours, theirs, {...options, keys: WORLD_PROJECT_KEYS, items: WORLD_PROJECT_ITEMS})
  return {project: value, conflicts}
}
