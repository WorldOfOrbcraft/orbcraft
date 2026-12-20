import type {Recipe} from './recipe'

/** The batch producer and the interactive session share the same built-in mesh invalidation rules. */
const renderOnly = new Set(['width','height','fps','seconds','turns','path','rig','camera','longitude','latitude','fill','background'])

export function geometrySettings(settings: Recipe) {
  return Object.entries(settings).filter(([key]) => !renderOnly.has(key)).sort(([a], [b]) => a < b ? -1 : 1)
}
