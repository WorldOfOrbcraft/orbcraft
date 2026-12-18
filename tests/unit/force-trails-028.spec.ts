import {expect, test} from 'bun:test'
import {centralAngle} from '../../src/core/sphereMath'
import {createForceTrails, type TrailStyle} from '../../src/simulation/forceOverlay'
import * as physics from '../../src/simulation/forces'

test('force integration exposes only physical state and input, with no illustration clock', () => {
  expect('impactDelay' in physics).toBe(false)
  expect('createForceTrails' in physics).toBe(false)
  expect('createForceOverlay' in physics).toBe(false)
})

const event = {kind: 'impact', lon: 179.3, lat: 87, strength: 0.8, radiusDeg: 11, bearingDeg: 135}

function frame(trails: ReturnType<typeof createForceTrails>, t: number) {
  const points: Array<{lon: number, lat: number, alt: number, size: number, alpha: number, style: TrailStyle}> = []
  trails.sample(t, (lon, lat, alt, size, alpha, style) => points.push({lon, lat, alt, size, alpha, style}))
  return points
}

test('impact head descends to the exact target and gives way to ballistic fragments', () => {
  const trails = createForceTrails(event, 42)
  const first = frame(trails, 0).find(p => p.style === 'meteor')!
  const middle = frame(trails, 0.29).find(p => p.style === 'meteor')!
  const impact = frame(trails, 0.58).find(p => p.style === 'meteor')!
  expect(first.alt).toBeGreaterThan(middle.alt)
  expect(middle.alt).toBeGreaterThan(impact.alt)
  expect(impact.alt).toBe(0)
  expect(centralAngle([impact.lon, impact.lat], [event.lon, event.lat])).toBeLessThan(1e-12)
  const aftermath = frame(trails, 1)
  expect(aftermath.some(p => p.style === 'meteor')).toBe(false)
  expect(aftermath.some(p => p.style === 'spark' && p.alt > 0)).toBe(true)
  expect(aftermath.some(p => p.style === 'dust')).toBe(true)
})

test('all effects are bounded, deterministic, and finite across poles and the seam', () => {
  const styles = {
    impact: 'spark', volcano: 'lava', storm: 'cloud', tsunami: 'spray', rift: 'dust',
    quake: 'dust', uplift: 'dust', erode: 'dust', cool: 'ice', heat: 'fire',
  } as const
  for (const lat of [90, 87, -90]) {
    for (const [kind, style] of Object.entries(styles)) {
      const input = {...event, kind, lat}
      const trails = createForceTrails(input, 1234)
      const midpoint = frame(trails, trails.life / 2)
      expect(midpoint.some(point => point.style === style)).toBe(true)
      expect(frame(trails, -0.1)).toEqual([])
      expect(frame(trails, trails.life)).toEqual([])
      expect(frame(trails, Infinity)).toEqual([])
      for (let step = 0; step < 24; step++) {
        const points = frame(trails, step * trails.life / 24)
        expect(points.length).toBeLessThanOrEqual(144)
        for (const p of points) {
          expect([p.lon, p.lat, p.alt, p.size, p.alpha].every(Number.isFinite)).toBe(true)
          expect(Math.abs(p.lon)).toBeLessThanOrEqual(180)
          expect(Math.abs(p.lat)).toBeLessThanOrEqual(90)
          expect(p.alt).toBeGreaterThanOrEqual(0)
          expect(p.alpha).toBeGreaterThan(0)
          expect(p.alpha).toBeLessThanOrEqual(1)
        }
      }
      expect(frame(trails, trails.life / 2)).toEqual(midpoint)
      expect(frame(createForceTrails(input, 1234), trails.life / 2)).toEqual(midpoint)
      expect(frame(createForceTrails(input, 4321), trails.life / 2)).not.toEqual(midpoint)
    }
  }
})

test('storm spin and tsunami bearing steer effects around the same geographic origin', () => {
  const stormEvent = {...event, kind: 'storm'}
  expect(frame(createForceTrails({...stormEvent, spin: 1}, 15), 1))
    .not.toEqual(frame(createForceTrails({...stormEvent, spin: -1}, 15), 1))
  const tsunami = {...event, kind: 'tsunami', lon: 179.8, lat: 0}
  const east = frame(createForceTrails({...tsunami, bearingDeg: 90}, 15), 1)
  const west = frame(createForceTrails({...tsunami, bearingDeg: 270}, 15), 1)
  expect(east.every(p => p.lon < -170)).toBe(true)
  expect(west.every(p => p.lon > 170)).toBe(true)
})

test('unknown kinds and invalid scale or coordinates produce no visible work', () => {
  for (const input of [
    {...event, kind: '__proto__'}, {...event, lat: 91}, {...event, lon: NaN},
    {...event, radiusDeg: Infinity}, {...event, strength: 0},
  ]) {
    const trails = createForceTrails(input, 42)
    expect(trails.life).toBe(0)
    expect(frame(trails, 0)).toEqual([])
  }
})
