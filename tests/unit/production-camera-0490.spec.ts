import {expect, test} from 'bun:test'
import {centralAngle} from '../../src/core/sphereMath'
import {ease, easings, groundTrack, prepare, recipe, rigConstantFill, rigSeconds, rigShot, shotAt, slerpCentre, validateRig,
  type CameraRig} from '../../src/production'
import {geometrySettings} from '../../src/production/geometryKey'
import {createRenderer} from '../../src/production/render'
import {renderFrames} from '../../src/production/node'

const rig: CameraRig = {start: {longitude: 0, latitude: 10, fill: .6}, segments: [
  {kind: 'orbit', seconds: 2, degrees: 90, latitude: 20, easing: 'ease-in-out'},
  {kind: 'fly-to', seconds: 2, longitude: 150, latitude: -30, fill: .8, arc: .5},
  {kind: 'hold', seconds: .5},
  {kind: 'follow', seconds: 1.5, body: {orbit: {inclinationDeg: 51.6, periodS: 6, rotationPeriodS: 60}}, blendS: .5, fill: .9},
]}

test('easings start at 0, end at 1 and stay monotone', () => {
  for (const kind of easings) {
    expect(ease(kind, 0)).toBe(0)
    expect(ease(kind, 1)).toBeCloseTo(1, 12)
    let last = -1
    for (let i = 0; i <= 100; i++) {
      const v = ease(kind, i/100)
      expect(v).toBeGreaterThanOrEqual(last - 1e-12)
      last = v
    }
  }
})

test('segments join without jumps and end on their targets', () => {
  const r = validateRig(rig)
  expect(rigSeconds(r)).toBe(6)
  expect(rigShot(r, 0)).toEqual(r.start)
  const atOrbitEnd = rigShot(r, 2)
  expect(atOrbitEnd.longitude).toBeCloseTo(90, 9)
  expect(atOrbitEnd.latitude).toBeCloseTo(20, 9)
  const landed = rigShot(r, 4)
  expect(centralAngle([landed.longitude, landed.latitude], [150, -30])).toBeLessThan(1e-9)
  expect(landed.fill).toBeCloseTo(.8, 12)
  expect(rigShot(r, 4.4)).toEqual(landed)
  // Continuity: no step larger than the motion of 1/240 s anywhere on the rig.
  let previous = rigShot(r, 0), largest = 0
  for (let i = 1; i <= 6*240; i++) {
    const s = rigShot(r, i/240)
    largest = Math.max(largest, centralAngle([previous.longitude, previous.latitude], [s.longitude, s.latitude]))
    expect(Math.abs(s.longitude - previous.longitude)).toBeLessThan(10)
    previous = s
  }
  expect(largest).toBeLessThan(2)
  // The fly-to pulls back mid-flight.
  expect(rigShot(r, 3).fill).toBeLessThan(.7*.95)
  expect(rigConstantFill(r)).toBe(false)
  expect(rigConstantFill({start: rig.start, segments: [{kind: 'orbit', seconds: 1}]})).toBe(true)
})

test('follow tracks the ground track after its blend', () => {
  const r = validateRig(rig)
  const orbit = {inclinationDeg: 51.6, periodS: 6, rotationPeriodS: 60}
  for (const t of [.6, 1, 1.4]) {
    const s = rigShot(r, 4.5 + t), [lon, lat] = groundTrack(orbit, t)
    expect(centralAngle([s.longitude, s.latitude], [lon, lat])).toBeLessThan(1e-9)
    expect(s.fill).toBe(.9)
  }
})

test('ground track reaches the inclination and drifts west with rotation', () => {
  const orbit = {inclinationDeg: 51.6, periodS: 5400}
  expect(groundTrack(orbit, 1350)[1]).toBeCloseTo(51.6, 9)
  expect(groundTrack(orbit, 0)).toEqual([0, 0])
  // One revolution returns to the node, shifted west by the rotation of the planet in that time.
  const [lon] = groundTrack({...orbit, rotationPeriodS: 86164}, 5400)
  expect(lon).toBeCloseTo(360 - 360*5400/86164, 6)
  // Retrograde and continuous over two revolutions.
  let previous = groundTrack({inclinationDeg: 98, periodS: 100}, 0)[0]
  for (let t = 1; t <= 200; t++) {
    const next = groundTrack({inclinationDeg: 98, periodS: 100}, t)[0]
    expect(Math.abs(next - previous)).toBeLessThan(30)
    previous = next
  }
})

test('great-circle centre interpolation handles antipodes and poles', () => {
  const mid = slerpCentre([0, 0], [90, 0], .5)
  expect(mid[0]).toBeCloseTo(45, 9)
  const half = slerpCentre([0, 0], [180, 0], .5)
  expect(half[1]).toBeCloseTo(90, 6)
  expect(slerpCentre([0, 90], [0, -90], .5)[1]).toBeCloseTo(0, 6)
  const end = slerpCentre([170, 0], [-170, 0], 1)
  expect(end[0]).toBeCloseTo(190, 9)
})

test('invalid rigs name the field', () => {
  expect(() => validateRig({start: rig.start, segments: []})).toThrow('segments')
  expect(() => validateRig({start: rig.start, segments: [{kind: 'spin', seconds: 1}]})).toThrow('kind')
  expect(() => validateRig({start: rig.start, segments: [{kind: 'orbit', seconds: 1, easing: 'bounce'}]})).toThrow('easing')
  expect(() => validateRig({start: rig.start, segments: [{kind: 'follow', seconds: 1, body: {track: [[1, 0, 0], [1, 1, 1]]}}]})).toThrow('increase')
  expect(() => validateRig({start: rig.start, segments: [{kind: 'hold', seconds: 1, extra: 1}]})).toThrow('extra')
  expect(() => recipe({rig, path: [{at: 0, longitude: 0, latitude: 0, fill: .5}, {at: 1, longitude: 1, latitude: 0, fill: .5}]})).toThrow('rig')
})

test('a recipe with a rig sets its length, keeps the mesh key and renders deterministically', async () => {
  const r = recipe({rig, fps: 10, width: 64, height: 48, segments: 16})
  expect(r.seconds).toBe(6)
  expect(shotAt(r, 0)).toEqual(rig.start)
  expect(JSON.stringify(geometrySettings(r))).toBe(JSON.stringify(geometrySettings(recipe({fps: 10, width: 64, height: 48, segments: 16}))))
  expect(recipe({rig, seconds: 8}).seconds).toBe(8)
  const scene = prepare({rig, fps: 4, width: 64, height: 48, segments: 16})
  const direct = createRenderer(scene)
  const threaded: Uint8ClampedArray[] = []
  for await (const frame of renderFrames(scene, 24, {threads: 2})) threaded.push(frame.pixels.slice())
  for (const i of [0, 5, 13, 23]) expect(Buffer.from(threaded[i]).equals(Buffer.from(direct.render(i)))).toBe(true)
})
