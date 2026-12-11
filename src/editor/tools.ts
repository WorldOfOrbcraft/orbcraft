// Tools of the kind any host can write (0.18.0, `EditTool`): the region tools that build on the topology edits, and
// `sharedTopology` for `VectorEditorOptions.topology`. Each is its own export: an editor without them carries none.
import type {Pixel, VectorFeature} from '../core/types'
import type {EditTool, EditToolContext, EditTopology, PointerDownResult} from './controller'
import {deleteSharedVertex, joinRegions, insertSharedVertex, moveSharedVertex, sharedVertices, splitRegion} from './topology'

/** Shared vertices stay together: exactly coincident vertices of lines and polygons (see `./topology`). */
export const sharedTopology: EditTopology = {vertices: sharedVertices, move: moveSharedVertex, insert: insertSharedVertex, remove: deleteSharedVertex}

const result = (action: PointerDownResult['action']): PointerDownResult => ({action, dragging: false, hit: null})
const polygonal = (feature: VectorFeature | undefined) => !!feature && /Polygon/.test(feature.geometry.type)

export interface SplitToolOptions {
  /** The id of the piece cut off. Default: the editor's `newId`. */
  newId?(features: readonly VectorFeature[]): string
  /** Whether a cut that ends on a border puts its end into the region across it too. Default true. */
  shared?: boolean
}
/**
 * Cuts a region in two (`splitRegion`): the first click snaps to the boundary of a polygon (a vertex or an edge), the
 * clicks after it go inside, and a click that snaps to the boundary of the same polygon again cuts it. Escape
 * (`cancel`) drops the cut; the cut drawn so far is `state.draft`. A cut that does not part the region cleanly is not
 * made: `editor.error` says why and the cut is dropped.
 */
export function splitTool(options: SplitToolOptions = {}): EditTool {
  let target: string | null = null, part = 0
  const reset = (context: EditToolContext) => {target = null; context.editor.setDraft([])}
  return {
    down(pixel, context) {
      const editor = context.editor, at = context.snap(pixel)
      if (!at) return result('none')
      if (!target) {
        if ((at.kind !== 'vertex' && at.kind !== 'edge') || !polygonal(editor.state.features.find(f => f.id === at.featureId))) return result('none')
        target = at.featureId!; part = at.vertex!.part
        editor.setDraft([at.position])
        return result('add')
      }
      // The boundary of the region being cut wins over a border it shares (the snap may give the region across it).
      const others = editor.state.features.filter(f => f.id !== target).map(f => ({featureId: f.id}))
      const own = context.snap(pixel, others), there = own && (own.kind === 'vertex' || own.kind === 'edge') ? own : at
      const draft = [...editor.state.draft, there.position]
      if (there.featureId !== target) {editor.setDraft(draft); return result('add')}
      try {
        const features = editor.state.features, newId = options.newId?.(features) ?? editor.newId()
        editor.execute(splitRegion(features, target, draft, newId, {surface: context.surface, part, shared: options.shared}))
        editor.select({featureId: target})
        editor.error = null
        reset(context)
        return result('finish')
      } catch (error) {
        reset(context)
        editor.fail(error)
        return result('none')
      }
    },
    finish: () => false,
    cancel(editor) {target = null; if (editor.state.draft.length) editor.setDraft([])},
  }
}

/**
 * Joins two regions that share a border (`joinRegions`): click one, then its neighbour; the first keeps its id.
 * A click on nothing, or on a region that shares no border with the first, starts again from it.
 */
export function joinTool(): EditTool {
  let first: string | null = null
  return {
    down(pixel: Pixel, context) {
      const editor = context.editor, hit = context.pick(pixel), feature = hit && editor.state.features.find(f => f.id === hit.featureId)
      if (!hit || !polygonal(feature ?? undefined)) {first = null; editor.select(null); return result('deselect')}
      if (!first || first === hit.featureId) {first = hit.featureId; editor.select({featureId: first}); return {action: 'select', dragging: false, hit}}
      try {
        editor.execute(joinRegions(editor.state.features, first, hit.featureId, context.surface))
        editor.select({featureId: first})
        editor.error = null
        first = null
        return {action: 'finish', dragging: false, hit}
      } catch (error) {
        first = hit.featureId
        editor.select({featureId: first})
        editor.fail(error)
        return {action: 'select', dragging: false, hit}
      }
    },
    cancel() {first = null},
  }
}

