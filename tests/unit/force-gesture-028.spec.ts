import {expect, test} from 'bun:test'
import {wrapLongitude} from '../../src/core/angles'
import {centralAngle, destinationByAngle} from '../../src/core/sphereMath'
import {createForceGesture, type ForceGestureMode, type ForceGesturePoint} from '../../src/simulation/forceGesture'

const gesture = (mode: ForceGestureMode = 'auto') => createForceGesture({mode, radiusDeg: 9, strength: 0.5})
const point = (x: number, t: number): ForceGesturePoint => ({x, y: 0, lon: wrapLongitude(178+x/10), lat: 0, t})

test('auto defers ambiguous motion, then distinguishes tap, rift, and directed swipe', () => {
  const tap = gesture()
  expect(tap.start(point(0, 0))).toEqual([])
  expect(tap.end(point(3, 40))).toEqual([{kind: 'impact', lon: 178, lat: 0, radiusDeg: 9, strength: 0.5}])
  const rift = gesture()
  rift.start(point(0, 0))
  expect(rift.move(point(72, 400))).toEqual([])
  const stroke = rift.end()
  expect(stroke).toHaveLength(7)
  expect(stroke.every(event => event.kind === 'rift' && Math.abs(event.bearingDeg!-90) < 1e-6)).toBe(true)
  expect(stroke[2].lon).toBeCloseTo(-179.6)
  const wave = gesture()
  wave.start(point(0, 0))
  expect(wave.end(point(72, 65))).toEqual([{kind: 'tsunami', lon: 178, lat: 0, radiusDeg: 9, strength: 0.5, bearingDeg: 90}])
})

test('a half-turn at either spin triggers one centred storm across the antimeridian near the pole', () => {
  for (const spin of [-1, 1] as const) {
    const stir = gesture()
    const center = [179, 87]
    const sample = (i: number) => {
      const angle = spin*i*Math.PI/16
      const [lon, lat] = destinationByAngle(center, 90 + angle*180/Math.PI, 0.02)
      return {x: 65*Math.cos(angle), y: 65*Math.sin(angle), lon, lat, t: i*22}
    }
    stir.start(sample(0))
    const events = Array.from({length: 16}, (_, i) => stir.move(sample(i+1))).flat()
    expect(events).toHaveLength(1)
    const [storm] = events
    expect(storm.kind).toBe('storm')
    expect(storm.spin).toBe(spin === 1 ? -1 : 1) // CSS y grows down, positive surface rotation is counterclockwise.
    expect(centralAngle(center, [storm.lon, storm.lat])).toBeLessThan(0.001)
    expect(stir.move(sample(20))).toEqual([])
    expect(stir.end()).toEqual([])
  }
})

test('explicit tools apply immediately and space doses independently of sampling rate', () => {
  const stroke = (step: number) => {
    const uplift = gesture('uplift')
    const events = [...uplift.start(point(0, 0))]
    for (let x = step; x < 96; x += step) events.push(...uplift.move(point(x, x*2)))
    events.push(...uplift.end(point(96, 192)))
    return events
  }
  const sparse = stroke(48), dense = stroke(3)
  expect(sparse).toHaveLength(9)
  expect(sparse[0].strength).toBe(0.5)
  for (let i = 0; i < dense.length; i++) {
    expect(sparse[i].lon).toBeCloseTo(dense[i].lon, 10)
    expect(sparse[i].strength).toBe(dense[i].strength)
  }
})

test('cancellation, invalid moves and antipodal input cannot poison later events', () => {
  const cancelled = gesture()
  cancelled.start(point(0, 0))
  cancelled.move(point(30, 80))
  cancelled.cancel()
  expect(cancelled.end(point(100, 140))).toEqual([])
  expect(cancelled.start(point(0, 200))).toEqual([])
  const heat = gesture('heat')
  heat.start(point(0, 10))
  expect(heat.move({...point(30, 100), lat: Infinity})).toEqual([])
  expect(heat.move(point(150, 0))).toEqual([])
  const effects = heat.end({...point(72, 170), lon: -2})
  expect(effects).toHaveLength(6)
  expect(effects.every(event => Number.isFinite(event.lon) && Number.isFinite(event.lat))).toBe(true)
})
