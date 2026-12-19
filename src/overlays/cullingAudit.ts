import type {GeoProjection} from 'd3-geo'
import {createProjection} from '../core/projection'
import type {Camera, ProjectionId, Viewport} from '../core/types'
import {cullingState, type CullingMode, type CullingReason, type CullingState, type CullingStateOptions} from './culling'

// 0.35.0: a check that every view a site draws is culled. A view that is not culled draws the same picture, only
// slower, and a production build says nothing (docs/cull-dev-0156.md), so sites wrote this check themselves:
// arda-atlas `scripts/check-culling.ts` (the picker's maps, still and with the gesture bitmap's margin, plane frames,
// stream wrappers), azeroth-atlas `scripts/check-culling.ts` (the menu's maps under three cameras, plane frames) and
// homo `scripts/check-tools.mjs` (the offered maps at three zooms and three d3 precisions). Each was the same loop over
// `cullingState` with its own report. `cullingCases` builds the cases of such a matrix and `auditCulling` checks any
// cases, a site's own projections included; both run in Node as in a browser.

/** One view to check: a projection as the page makes it and the mode it must be culled in. */
export interface CullingCase {
  /** How the report names it. */
  name: string
  projection: GeoProjection
  /** Passed to `cullingState` (`view`, `canvas`). */
  options?: CullingStateOptions
  /** Modes that pass. Default `'frame'`. */
  expect?: CullingMode | readonly CullingMode[]
  /** For an expected `'off'`, the reason it must give. */
  reason?: CullingReason
}

export interface CullingAuditRow {
  name: string
  state: CullingState
  ok: boolean
}

export interface CullingAudit {
  ok: boolean
  rows: CullingAuditRow[]
  /** One line per case that failed: `name: mode (reason), expected …`. */
  problems: string[]
}

/** Checks each case with `cullingState`. A case passes when the state's mode is one of `expect` (and, for `'off'`
 * with a `reason`, the reason matches). The projections are read, not changed. */
export function auditCulling(cases: Iterable<CullingCase>): CullingAudit {
  const rows: CullingAuditRow[] = [], problems: string[] = []
  for (const item of cases) {
    const state = cullingState(item.projection, item.options)
    const modes: readonly CullingMode[] = typeof item.expect === 'string' ? [item.expect] : item.expect ?? ['frame']
    const ok = modes.includes(state.mode) && (item.reason === undefined || state.reason === item.reason)
    rows.push({name: item.name, state, ok})
    if (!ok) problems.push(`${item.name}: ${state.mode}${state.reason ? ` (${state.reason})` : ''}, expected ${modes.join(' or ')}${item.reason ? ` (${item.reason})` : ''}`)
  }
  return {ok: problems.length === 0, rows, problems}
}

/** The views of a map picker: every projection under every camera and viewport, as `createProjection` makes them. */
export interface CullingMatrix {
  /** Projections a page offers; those of `/projections` must be registered first (their `register()` or a choice's `load()`). */
  projections: readonly ProjectionId[]
  cameras: readonly Camera[]
  viewports: readonly Viewport[]
  /**
   * Shares of the viewport a raster bitmap reaches beyond each side while a gesture is held (arda's 0.2): each adds a
   * case with the clip rectangle widened by that much (and 1 px) and `view` set to the widened rectangle.
   */
  margins?: readonly number[]
  /** d3 precisions to try besides the projection's own (homo's 2 and 0). */
  precisions?: readonly number[]
  /** Default `'frame'`. */
  expect?: CullingMode | readonly CullingMode[]
  /** Another maker of the projection (a page's own `createProjection` wrapper). */
  create?: (id: ProjectionId, camera: Camera, viewport: Viewport) => GeoProjection
}

/** The cases of a matrix, in the order projection, viewport, camera, then still, margins and precisions. */
export function cullingCases(matrix: CullingMatrix): CullingCase[] {
  const create = matrix.create ?? createProjection, cases: CullingCase[] = []
  for (const id of matrix.projections) for (const viewport of matrix.viewports) for (const camera of matrix.cameras) {
    const {width, height} = viewport
    const at = `${id} ${width}×${height} at ${camera.longitude},${camera.latitude},${camera.zoom}`
    cases.push({name: `${at} still`, projection: create(id, camera, viewport), options: {view: [0, 0, width, height]}, expect: matrix.expect})
    for (const margin of matrix.margins ?? []) {
      const projection = create(id, camera, viewport)
      projection.clipExtent([[-width * margin - 1, -height * margin - 1], [width * (1 + margin) + 1, height * (1 + margin) + 1]])
      cases.push({name: `${at} margin ${margin}`, projection, options: {view: [-margin * width, -margin * height, width * (1 + margin), height * (1 + margin)]}, expect: matrix.expect})
    }
    for (const precision of matrix.precisions ?? []) {
      const projection = create(id, camera, viewport)
      projection.precision(precision)
      cases.push({name: `${at} precision ${precision}`, projection, expect: matrix.expect})
    }
  }
  return cases
}
