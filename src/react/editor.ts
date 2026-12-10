// A thin React binding for the vector editor, kept out of ./react so that pages without editing do not carry it.
import {useEffect, useMemo, useSyncExternalStore} from 'react'
import {VectorEditor, type VectorEditorOptions} from '../editor/controller'
import type {VectorEditState} from '../editor/vector'

/** One editor for the life of the component (built from the first options; later options are passed on with
 * `setOptions`, the initial features are not) and its current state, re-rendering on every change. */
export function useVectorEditor(options: VectorEditorOptions = {}): {editor: VectorEditor; state: VectorEditState} {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const editor = useMemo(() => new VectorEditor(options), [])
  useEffect(() => {editor.setOptions({snap: options.snap, segments: options.segments, newId: options.newId, style: options.style, addOn: options.addOn, clickTolerancePx: options.clickTolerancePx})},
    [editor, options.snap, options.segments, options.newId, options.style, options.addOn, options.clickTolerancePx])
  const state = useSyncExternalStore(editor.subscribe, editor.getState, editor.getState)
  return {editor, state}
}
