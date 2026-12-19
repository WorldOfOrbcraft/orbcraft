import type {CSSProperties} from 'react'

/** Text that is read out by screen readers and not shown (the usual clip pattern). The one definition (0.35.0):
 * `react/model/shared` re-exports it, so the shell and the map controls no longer import the model components'
 * shared module (and through it content/evidence) for a style object. */
export const SR_ONLY: CSSProperties = {position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0}
