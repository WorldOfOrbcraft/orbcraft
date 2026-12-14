import {describe, expect, test} from 'bun:test'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {syntheticPack} from '../../tools/perf/content-fixtures.ts'
import {fictionalTimeSystem} from '../../src/content/calendar.ts'
import {buildLedger, ledgerComparisons} from '../../src/content/ledger.ts'
import {formatAxisValue} from '../../src/content/time.ts'
import {EventLedger} from '../../src/react/content/EventLedger.tsx'
import {TimeAxis} from '../../src/react/content/TimeAxis.tsx'
import {useProgressiveCount} from '../../src/react/hooks.ts'

const count = (markup: string, needle: string) => markup.split(needle).length - 1

describe('useProgressiveCount, first render', () => {
  const Probe = ({total, options}: {total: number; options?: Parameters<typeof useProgressiveCount>[1]}) => h('i', null, String(useProgressiveCount(total, options)))
  const first = (total: number, options?: Parameters<typeof useProgressiveCount>[1]) => Number(/<i>(\d+)<\/i>/.exec(renderToStaticMarkup(h(Probe, {total, options})))![1])
  test('everything without `initial`, `initial` items with it, never more than there are', () => {
    expect(first(240)).toBe(240)
    expect(first(240, {})).toBe(240)
    expect(first(240, {step: 10})).toBe(240)
    expect(first(240, {initial: 20})).toBe(20)
    expect(first(240, {initial: 20.9})).toBe(20)
    expect(first(240, {initial: 0})).toBe(0)
    expect(first(12, {initial: 20})).toBe(12)
    expect(first(0, {initial: 20})).toBe(0)
    expect(first(240, {initial: NaN})).toBe(240)
    expect(first(240, {initial: -1})).toBe(240)
  })
  test('an included index is rendered from the start', () => {
    expect(first(240, {initial: 20, include: 150})).toBe(151)
    expect(first(240, {initial: 20, include: 3})).toBe(20)
    expect(first(240, {initial: 20, include: 999})).toBe(240)
    expect(first(240, {initial: 20, include: -1})).toBe(20)
    expect(first(240, {include: 5})).toBe(240)
  })
})

describe('EventLedger state kept by the host and progressive rows', () => {
  const pack = syntheticPack({scale: 0.02, seed: 7})
  const events = pack.events
  const comparison = ledgerComparisons(events)[1].key
  const render = (props: Omit<import('../../src/react/content/EventLedger').EventLedgerProps, 'events'>) => renderToStaticMarkup(h(EventLedger, {events, ...props}))

  test('given state shows exactly what the same initial state shows', () => {
    expect(render({sort: 'severity', view: 'table', comparison})).toBe(render({initialSort: 'severity', initialView: 'table', initialComparison: comparison}))
    expect(render({sort: 'duration'})).toBe(render({initialSort: 'duration'}))
    // A given value wins over the initial one; a value left out keeps the ledger's own.
    expect(render({sort: 'duration', initialSort: 'severity', initialView: 'table'})).toBe(render({initialSort: 'duration', initialView: 'table'}))
    // null compares nothing, which no initial value can ask for: no option is selected and nothing is ranked.
    const none = render({comparison: null, sort: 'severity'})
    expect(none).not.toBe(render({sort: 'severity'}))
    expect(count(none, 'oc-ledger-rank')).toBe(0)
    expect(count(none, ' selected=""')).toBe(1)
    expect(none).toContain('<option value="" selected="">')
    expect(count(render({sort: 'severity'}), 'oc-ledger-rank')).toBeGreaterThan(0)
  })

  test('progressive renders the first rows, the selected row included, and marks the ledger busy', () => {
    const all = render({})
    const total = count(all, 'class="oc-ledger-card"')
    expect(total).toBe(events.length)
    expect(total).toBeGreaterThan(30)
    expect(all).not.toContain('aria-busy')
    const some = render({progressive: 5})
    expect(count(some, 'class="oc-ledger-card"')).toBe(5)
    expect(some).toContain('aria-busy="true"')
    // The first five cards are the first five of the whole list.
    const cards = (markup: string) => markup.split('<li class="oc-ledger-card"').slice(1)
    expect(cards(some).slice(0, 4)).toEqual(cards(all).slice(0, 4))
    // As many as there are: nothing is left to add.
    expect(render({progressive: total})).toBe(all)
    expect(render({progressive: total + 100})).toBe(all)
    // The selected row is in the markup however far down it is: the rows up to it are rendered.
    const rows = buildLedger(events, {comparison: ledgerComparisons(events)[0]?.key, sort: 'age'})
    const withSelected = render({progressive: 5, selected: rows[20].event.id})
    expect(count(withSelected, 'aria-current="true"')).toBe(1)
    expect(count(withSelected, 'class="oc-ledger-card"')).toBe(21)
    expect(cards(withSelected).slice(0, 20).map(card => card.replace(' aria-current="true"', ''))).toEqual(cards(all).slice(0, 20))
    // A selection that is not in the ledger adds nothing.
    expect(count(render({progressive: 5, selected: 'nowhere'}), 'class="oc-ledger-card"')).toBe(5)
    // In the table view too.
    expect(count(render({progressive: 7, view: 'table'}), '<tr aria-selected')).toBe(7)
  })
})

describe('TimeAxis tick labels', () => {
  const wide = {kind: 'system' as const, system: fictionalTimeSystem('long', {en: 'Long'}, {id: 'reckoning', label: {en: 'Reckoning'}, era: {en: 'of the Continuous Reckoning'}, epochOffset: 0})}
  const labels = (markup: string) => [...markup.matchAll(/<text x="([^"]+)" y="[^"]+" font-size="10" text-anchor="(start|middle|end)"[^>]*>([^<]*)<\/text>/g)].map(m => ({x: Number(m[1]), anchor: m[2], text: m[3]}))
  // The estimate of the component: full-width 10 px, capitals 7, digits 5.8, other letters 5.6, spaces and small punctuation 3, a hyphen 4, the rest 6.
  const narrow = new Set([32, 0xa0, 46, 44, 58, 59, 39])
  const widthOf = (text: string) => [...text].reduce((w, ch) => {
    const c = ch.codePointAt(0)
    return w + (c! >= 0x2e80 ? 10 : c! >= 48 && c! <= 57 ? 5.8 : c! >= 65 && c! <= 90 ? 7 : c! >= 97 && c! <= 122 ? 5.6 : narrow.has(c!) ? 3 : c === 45 ? 4 : 6)
  }, 0)
  const box = (l: { x: number; anchor: string; text: string; }) => l.anchor === 'start' ? [l.x, l.x + widthOf(l.text)] : l.anchor === 'end' ? [l.x - widthOf(l.text), l.x] : [l.x - widthOf(l.text) / 2, l.x + widthOf(l.text) / 2]
  const window = {older: 9000, younger: 1000}

  test('short labels are all shown, as before', () => {
    for (const width of [1200, 640, 330]) {
      const shown = labels(renderToStaticMarkup(h(TimeAxis, {window: {older: 4e9, younger: 0}, width})))
      expect(shown.length).toBe(Math.max(2, Math.floor(width / 110)) + 1)
    }
  })

  test('labels that would run into each other are left out, the ends first in line', () => {
    for (const width of [1200, 700, 480, 360, 240]) {
      const markup = renderToStaticMarkup(h(TimeAxis, {window, width, axis: wide, language: 'en'}))
      const ticks = Math.max(2, Math.floor(width / 110)) + 1
      // Every tick keeps its mark.
      expect(markup.split('<line ').length - 1).toBe(1 + ticks)
      const shown = labels(markup)
      expect(shown.length).toBeLessThan(ticks)
      expect(shown.length).toBeGreaterThan(0)
      expect(shown[0].anchor).toBe('start')
      expect(shown[0].text).toBe(formatAxisValue(wide, window.older, 'en'))
      for (let i = 1; i < shown.length; i++) expect(box(shown[i])[0]).toBeGreaterThanOrEqual(box(shown[i - 1])[1] + 6)
      // The last label is kept whenever it clears the first.
      const last = {x: width - 2, anchor: 'end', text: formatAxisValue(wide, window.younger, 'en')}
      if (box(last)[0] >= box(shown[0])[1] + 6) expect(shown.at(-1)).toEqual(last)
      else expect(shown.length).toBe(1)
    }
  })

  test('a calendar label of ordinary length keeps every tick label down to a phone width', () => {
    const solar = {kind: 'system' as const, system: fictionalTimeSystem('arda', {en: 'Arda'}, {id: 'solar', label: {en: 'Solar years'}, era: {en: 'SY eq.'}, epochOffset: 0})}
    for (const width of [1200, 600, 340]) {
      const shown = labels(renderToStaticMarkup(h(TimeAxis, {window, width, axis: solar, language: 'en'})))
      expect(shown.length).toBe(Math.max(2, Math.floor(width / 110)) + 1)
      expect(shown[1].text).toMatch(/SY eq\.$/)
    }
  })

  test('full-width characters count for more', () => {
    const era = (text: string) => ({kind: 'system' as const, system: fictionalTimeSystem('era', {en: 'Era'}, {id: 'r', label: {en: 'Reckoning'}, era: {en: text, zh: text}, epochOffset: 0})})
    // Four characters either way: the Latin label fits at all six ticks of 600 px, the Han one does not.
    const latin = labels(renderToStaticMarkup(h(TimeAxis, {window, width: 600, axis: era('abcd'), language: 'en'})))
    const han = labels(renderToStaticMarkup(h(TimeAxis, {window, width: 600, axis: era('连续太阳'), language: 'zh'})))
    expect(latin.length).toBe(6)
    expect(han.length).toBeLessThan(6)
    expect(han.length).toBeGreaterThan(1)
    for (let i = 1; i < han.length; i++) expect(box(han[i])[0]).toBeGreaterThanOrEqual(box(han[i - 1])[1] + 6)
  })
})
