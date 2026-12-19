// The ids of the parts that splitModules() makes (0.35.0: moved out of ./index so that ./closure reads them without a cycle).
// The id of a part is the id of the module it was split from, this query and the number of the part. It is an
// interface: a site's manualChunks or codeSplitting groups may match it (isSplitPart, splitSource); the number of a
// part is not, it changes with the split.
export const QUERY = '?orbcraft-split='
export const PART = /\?orbcraft-split=\d+$/

/** Whether a module id is a part that splitModules() made (`…/d3-geo.mjs?orbcraft-split=12`). */
export function isSplitPart(id: string): boolean {
  return PART.test(id)
}
/** The id of the module a part was split from (`…/node_modules/d3-geo/dist/d3-geo.mjs`), or null for any other id. */
export function splitSource(id: string): string | null {
  return PART.test(id) ? id.slice(0, id.lastIndexOf(QUERY)) : null
}

