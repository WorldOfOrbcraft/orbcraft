import {describe, expect, test} from 'bun:test'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {panWindow, timeToUnit, unitToTime, zoomWindow} from '../../src/content/time'
import {indexChronoScale} from '../../src/content/scale'
import {TimeAxis} from '../../src/react/content/TimeAxis'
import {timeAxisScale, transformChronoIndex, type TimeAxisTransform} from '../../src/react/content'

const window = {older: 9000, younger: 1000}
const identity: TimeAxisTransform = {forward: v => v, inverse: v => v}
const logYears: TimeAxisTransform = {forward: v => Math.log10(v + 1), inverse: p => 10 ** p - 1}
const index = indexChronoScale({id: 'ages', version: '1', title: {en: 'Ages'}, nature: 'fictional', source: 's', units: [
  {id: 'a', parent: null, rank: 'era', name: {en: 'Old age'}, older: 10000, younger: 4000},
  {id: 'b', parent: null, rank: 'era', name: {en: 'New age'}, older: 4000, younger: 0},
  {id: 'a1', parent: 'a', rank: 'period', name: {en: 'Early'}, older: 10000, younger: 7000},
  {id: 'a2', parent: 'a', rank: 'period', name: {en: 'Late'}, older: 7000, younger: 4000},
]} as never)
const ticks = (markup: string) => [...markup.matchAll(/<line x1="([^"]+)" x2="[^"]+" y1="[^"]+" y2="[^"]+" stroke="var\(--oc-axis-line/g)].map(m => Number(m[1]))

describe('TimeAxis scale (0.50)', () => {
  test('without a transform the scale is the ./content mapping', () => {
    for (const mapping of [{}, {mode: 'log' as const, knee: 100}]) {
      const scale = timeAxisScale(mapping)
      for (const v of [9000, 5000, 1234, 1000]) expect(scale.toUnit(v, window)).toBe(timeToUnit(v, window, mapping))
      for (const u of [0, 0.3, 1]) expect(scale.toValue(u, window)).toBe(unitToTime(u, window, mapping))
      expect(scale.zoom(window, 3000, 1.7, {older: 10000, younger: 0})).toEqual(zoomWindow(window, 3000, 1.7, mapping, {older: 10000, younger: 0}))
      expect(scale.pan(window, 0.2, {older: 10000, younger: 0})).toEqual(panWindow(window, 0.2, mapping, {older: 10000, younger: 0}))
    }
  })

  test('a transform: linear in forward(value), zoom keeps its anchor, pan keeps the length at a limit', () => {
    const scale = timeAxisScale({}, logYears)
    expect(scale.toUnit(9000, window)).toBe(0)
    expect(scale.toUnit(1000, window)).toBe(1)
    const mid = scale.toValue(0.5, window)
    expect(mid).toBeCloseTo(Math.sqrt(9001 * 1001) - 1, 6)
    const zoomed = scale.zoom(window, 3000, 2)
    expect(scale.toUnit(3000, zoomed)).toBeCloseTo(scale.toUnit(3000, window), 12)
    const limits = {older: 9500, younger: 0}
    const panned = scale.pan(window, -0.5, limits)
    expect(panned.older).toBe(9500)
    expect(Math.log10(panned.older + 1) - Math.log10(panned.younger + 1)).toBeCloseTo(Math.log10(9001) - Math.log10(1001), 12)
  })

  test('transformChronoIndex moves every unit once and keeps the structure', () => {
    const moved = transformChronoIndex(index, logYears.forward)
    expect(moved.byId.get('a1')!.older).toBeCloseTo(Math.log10(10001), 12)
    expect(moved.children.get('a')!.map(u => u.id)).toEqual(['a1', 'a2'])
    expect(moved.children.get('a')![0]).toBe(moved.byId.get('a1')!)
    expect(index.byId.get('a1')!.older).toBe(10000)
  })
})

describe('TimeAxis props (0.50)', () => {
  const base = {window, width: 600, scales: [index], cursor: 5000, markers: [{id: 'm', older: 6000, younger: 3000}], onWindowChange: () => {}, onCursorChange: () => {}}

  test('an identity transform draws what no transform draws', () => {
    expect(renderToStaticMarkup(h(TimeAxis, {...base, transform: identity}))).toBe(renderToStaticMarkup(h(TimeAxis, base)))
  })

  test('a log transform spaces the ticks evenly in the logarithm and moves bands and markers with it', () => {
    const plain = renderToStaticMarkup(h(TimeAxis, base)), log = renderToStaticMarkup(h(TimeAxis, {...base, transform: logYears}))
    expect(log).not.toBe(plain)
    const xs = ticks(log).slice(1) // the first line is the baseline
    expect(xs.length).toBe(6)
    for (let i = 0; i < xs.length; i++) expect(xs[i]).toBeCloseTo(i * 120, 6)
    // The 4000 boundary sits where log10 puts it.
    const at = 600 * (Math.log10(9001) - Math.log10(4001)) / (Math.log10(9001) - Math.log10(1001))
    const newAge = Number(/x="([^"]+)" y="0"[^>]*><title>New age/.exec(log)![1])
    expect(newAge).toBeCloseTo(at, 9)
  })

  test('scrub mode is marked; pan mode (the default) is not; a fixed axis stays an image', () => {
    expect(renderToStaticMarkup(h(TimeAxis, {...base, dragMode: 'scrub'}))).toContain('data-drag-mode="scrub"')
    expect(renderToStaticMarkup(h(TimeAxis, base))).not.toContain('data-drag-mode')
    expect(renderToStaticMarkup(h(TimeAxis, {...base, dragMode: 'scrub', fixed: true}))).toContain('role="img"')
  })
})
