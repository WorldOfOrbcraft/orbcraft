import {describe, expect, test} from 'bun:test'
import {createProjection} from '../../src/core/projection'
import {auditCulling, cullingCases, planeFrameProjection} from '../../src/overlays'
import {register as registerMollweide} from '../../src/projections/by-id/mollweide'

// 0.35.0: auditCulling / cullingCases replace the culling checks arda-atlas, azeroth-atlas and homo each wrote
// (scripts/check-culling.ts twice, scripts/check-tools.mjs). The matrices below are theirs, cut down.
registerMollweide()

describe('auditCulling', () => {
  test('the core maps and a registered one are culled by their frames, still, with a margin and at other precisions', () => {
    const cases = cullingCases({
      projections: ['equal-earth', 'natural-earth', 'orthographic', 'mercator', 'equirectangular', 'mollweide'],
      cameras: [{longitude: 30, latitude: 15, zoom: 1.5}, {longitude: -84, latitude: 10, zoom: 4.3}],
      viewports: [{width: 1280, height: 860}, {width: 390, height: 844}],
      margins: [0.2], precisions: [2, 0],
    })
    expect(cases.length).toBe(6 * 2 * 2 * 4)
    const audit = auditCulling(cases)
    expect(audit.problems).toEqual([])
    expect(audit.ok).toBe(true)
    expect(audit.rows.every(row => row.state.mode === 'frame')).toBe(true)
  })
  test('a plane frame and a stream wrapped anew, as arda checks them', () => {
    const plane = planeFrameProjection({extent: [-20, -10, 20, 10]}, [390, 844])
    const anew = createProjection('orthographic', {longitude: 30, latitude: 15, zoom: 1.5}, {width: 390, height: 844})
    const own = anew.stream.bind(anew)
    anew.stream = out => ({...own(out)})
    const audit = auditCulling([
      {name: 'plane', projection: plane, options: {view: [0, 0, 390, 844]}, expect: 'plane'},
      {name: 'wrapped anew', projection: anew, expect: 'off', reason: 'own-stream'},
    ])
    expect(audit.problems).toEqual([])
  })
  test('a failure names the case, the state and what was expected', () => {
    const anew = createProjection('orthographic', {longitude: 0, latitude: 0, zoom: 1}, {width: 400, height: 400})
    const own = anew.stream.bind(anew)
    anew.stream = out => ({...own(out)})
    const audit = auditCulling([{name: 'wrapped', projection: anew}])
    expect(audit.ok).toBe(false)
    expect(audit.problems).toEqual(['wrapped: off (own-stream), expected frame'])
  })
})
