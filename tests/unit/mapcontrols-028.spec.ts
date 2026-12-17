import {describe, expect, test} from 'bun:test'
import {createElement as h, type ReactElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {MapCard} from '../../src/react/mapUi/MapCard.tsx'
import {ProjectionSelect, type ProjectionOption} from '../../src/react/mapUi/ProjectionSelect.tsx'
import {ZoomControls, zoomStepAmount, type ZoomTarget} from '../../src/react/mapUi/ZoomControls.tsx'
import {NameCard} from '../../src/react/model/NameCard.tsx'

const render = (element: ReactElement) => renderToStaticMarkup(element)
const choices: ProjectionOption[] = [
  {id: 'equal-earth', name: {en: 'Equal Earth', zh: '等积地球'}, group: 'equal-area'},
  {id: 'mercator', name: {en: 'Mercator', zh: '墨卡托'}, group: 'conformal'},
]

describe('ProjectionSelect disabled and hideLabel', () => {
  const base = {choices, value: 'mercator', onChange: () => {}}
  test('unchanged without the options', () => {
    const markup = render(h(ProjectionSelect, base))
    expect(markup).toContain('<label for=')
    expect(markup).not.toContain('disabled')
    expect(markup).not.toContain('data-hide-label')
    expect(markup).not.toContain('clip:')
  })
  test('disabled turns off the menu and marks the root', () => {
    const markup = render(h(ProjectionSelect, {...base, disabled: true}))
    expect(markup).toMatch(/<select[^>]* disabled=""/)
    expect(markup).toContain('data-disabled=""')
  })
  test('disabled turns off every segment button', () => {
    const markup = render(h(ProjectionSelect, {...base, variant: 'segments', disabled: true}))
    expect(markup.match(/<button[^>]* disabled=""/g)).toHaveLength(2)
    expect(markup).toContain('aria-disabled="true"')
    expect(render(h(ProjectionSelect, {...base, variant: 'segments'}))).not.toContain('disabled')
  })
  test('hideLabel keeps the label tied to the menu for screen readers, visually hidden', () => {
    const markup = render(h(ProjectionSelect, {...base, hideLabel: true, labels: {projection: 'Map projection'}}))
    const label = /<label for="([^"]+)" style="([^"]*)">Map projection<\/label>/.exec(markup)
    expect(label).not.toBeNull()
    expect(label![2]).toContain('clip:rect(0 0 0 0)')
    expect(label![2]).toContain('position:absolute')
    expect(markup).toContain(`id="${label![1]}"`)
    expect(markup).toContain('data-hide-label=""')
  })
  test('hideLabel does nothing to the segments (their group is named by aria-label)', () => {
    const markup = render(h(ProjectionSelect, {...base, variant: 'segments', hideLabel: true}))
    expect(markup).toContain('aria-label="Projection"')
    expect(markup).not.toContain('<label')
  })
})

type Probe = ReactElement<{children: ReactElement<{disabled: boolean; onClick(): void; label: string}>[]}>
const buttons = (element: ReactElement) => (element as Probe).props.children.filter(Boolean)
const named = (element: ReactElement, name: string) => buttons(element).find(button => button.props.label === name)!

describe('ZoomControls onZoom and factor', () => {
  // ZoomControls holds no hooks: calling it gives the toolbar with its buttons, whose handlers can be run.
  const run = (props: Parameters<typeof ZoomControls>[0]) => ZoomControls(props) as ReactElement
  const recorder = () => {
    const calls: Array<[string, number]> = []
    const target: ZoomTarget = {zoomBy: delta => void calls.push(['zoomBy', delta]), animateZoom: async delta => {calls.push(['animateZoom', delta]); return true}}
    return {calls, target}
  }
  test('zoomStepAmount: levels by default, ratios with factor', () => {
    expect(zoomStepAmount(1, 0.7)).toBe(0.7)
    expect(zoomStepAmount(-1, 0.7)).toBe(-0.7)
    expect(zoomStepAmount(1, 0.7, false)).toBe(0.7)
    expect(zoomStepAmount(1, 1, true)).toBe(2)
    expect(zoomStepAmount(-1, 1, true)).toBe(0.5)
    expect(zoomStepAmount(1, 0.7, 1.6)).toBe(1.6)
    expect(zoomStepAmount(-1, 0.7, 1.6)).toBeCloseTo(1 / 1.6, 12)
    for (const bad of [1, 0.5, 0, -2, NaN, Infinity]) expect(zoomStepAmount(1, 0.7, bad)).toBe(0.7)
  })
  test('a controller alone behaves as before', () => {
    const {calls, target} = recorder()
    const bar = run({controller: target})
    named(bar, 'Zoom in').props.onClick()
    named(bar, 'Zoom out').props.onClick()
    expect(calls).toEqual([['zoomBy', 0.7], ['zoomBy', -0.7]])
    const animated = run({controller: target, transition: {durationMs: 120}})
    named(animated, 'Zoom in').props.onClick()
    expect(calls.at(-1)).toEqual(['animateZoom', 0.7])
  })
  test('no controller and no onZoom: both buttons disabled', () => {
    const bar = run({controller: null})
    expect(named(bar, 'Zoom in').props.disabled).toBe(true)
    expect(named(bar, 'Zoom out').props.disabled).toBe(true)
    expect(() => named(bar, 'Zoom in').props.onClick()).not.toThrow()
    expect(named(run({}), 'Zoom in').props.disabled).toBe(true)
  })
  test('onZoom works without a controller and gets the level step', () => {
    const seen: number[] = []
    const bar = run({onZoom: delta => void seen.push(delta)})
    expect(named(bar, 'Zoom in').props.disabled).toBe(false)
    named(bar, 'Zoom in').props.onClick()
    named(bar, 'Zoom out').props.onClick()
    expect(seen).toEqual([0.7, -0.7])
  })
  test('onZoom takes the place of the controller', () => {
    const {calls, target} = recorder(), seen: number[] = []
    named(run({controller: target, onZoom: delta => void seen.push(delta), transition: {durationMs: 120}}), 'Zoom in').props.onClick()
    expect(seen).toEqual([0.7])
    expect(calls).toEqual([])
  })
  test('factor passes ratios to the controller and to onZoom', () => {
    const {calls, target} = recorder(), seen: number[] = []
    const scaled = run({controller: target, factor: 1.6})
    named(scaled, 'Zoom in').props.onClick()
    named(scaled, 'Zoom out').props.onClick()
    expect(calls[0]).toEqual(['zoomBy', 1.6])
    expect(calls[1]![1]).toBeCloseTo(0.625, 12)
    const byLevels = run({onZoom: ratio => void seen.push(ratio), factor: true, step: 1})
    named(byLevels, 'Zoom in').props.onClick()
    named(byLevels, 'Zoom out').props.onClick()
    expect(seen).toEqual([2, 0.5])
  })
  test('factor: the range limits are read as scales', () => {
    const bar = run({onZoom: () => {}, factor: 1.6, zoom: 8, limits: {min: 0.5, max: 8}})
    expect(named(bar, 'Zoom in').props.disabled).toBe(true)
    expect(named(bar, 'Zoom out').props.disabled).toBe(false)
    const low = run({onZoom: () => {}, factor: 1.6, zoom: 0.5, limits: {min: 0.5, max: 8}})
    expect(named(low, 'Zoom in').props.disabled).toBe(false)
    expect(named(low, 'Zoom out').props.disabled).toBe(true)
  })
  test('markup keeps the toolbar and the home and whole buttons', () => {
    const markup = render(h(ZoomControls, {onZoom: () => {}, onHome: () => {}, onWhole: () => {}}))
    expect(markup).toContain('role="toolbar"')
    for (const name of ['Zoom in', 'Zoom out', 'Home view', 'Whole map']) expect(markup).toContain(`aria-label="${name}"`)
    expect(markup).not.toContain('disabled')
  })
})

describe('MapCard floatingClose', () => {
  const close = () => {}
  test('default: the close button is in the header row, with or without a title', () => {
    const titled = render(h(MapCard, {title: 'Place', onClose: close}, 'body'))
    expect(titled).toContain('<header class="oc-map-card-header"><h3')
    expect(titled).toMatch(/<header[^>]*>.*oc-map-card-close.*<\/header>/)
    const untitled = render(h(MapCard, {onClose: close}, 'body'))
    expect(untitled).toMatch(/<header[^>]*><button[^>]*oc-map-card-close/)
    expect(untitled).not.toContain('data-floating-close')
    expect(untitled).not.toContain('oc-map-card-close-floating')
  })
  test('floatingClose without a title draws no header, the button comes first', () => {
    const markup = render(h(MapCard, {onClose: close, closeLabel: 'Dismiss', floatingClose: true}, 'body'))
    expect(markup).not.toContain('<header')
    expect(markup).toContain('data-floating-close=""')
    expect(markup).toMatch(/^<section[^>]*><button[^>]*aria-label="Dismiss"[^>]*oc-map-card-close-floating|^<section[^>]*><button[^>]*oc-map-card-close-floating[^>]*aria-label="Dismiss"/)
    expect(markup.indexOf('oc-map-card-close')).toBeLessThan(markup.indexOf('oc-map-card-body'))
  })
  test('floatingClose with a title keeps the title alone in the header', () => {
    const markup = render(h(MapCard, {title: 'Place', onClose: close, floatingClose: true}, 'body'))
    const header = /<header[^>]*>(.*?)<\/header>/.exec(markup)![1]
    expect(header).toContain('Place')
    expect(header).not.toContain('button')
    expect(markup).toContain('oc-map-card-close-floating')
  })
  test('floatingClose without onClose changes nothing', () => {
    expect(render(h(MapCard, {floatingClose: true}, 'body'))).toBe(render(h(MapCard, {}, 'body')))
    expect(render(h(MapCard, {floatingClose: true}, 'body'))).not.toContain('data-floating-close')
  })
  test('static and positioned cards keep their data attributes', () => {
    const markup = render(h(MapCard, {onClose: close, floatingClose: true, static: true, position: 'top-right'}, 'x'))
    expect(markup).toContain('data-static=""')
    expect(markup).toContain('data-position="top-right"')
  })
})

describe('NameCard bare and showPosition', () => {
  const entity = {
    ref: 'place:lake', type: 'place', name: {en: 'Lake', zh: '湖'},
    names: [{text: 'Lake', language: 'en', standing: 'canonical', claims: []}],
    places: [{frame: 'map', position: [12.5, -3.25] as [number, number], placement: {basis: 'schematic'}}],
  } as unknown as Parameters<typeof NameCard>[0]['entity']
  const card = (props: Partial<Parameters<typeof NameCard>[0]> = {}) => render(h(NameCard, {entity, ...props}))
  test('unchanged by default: coordinates, full basis word, no data-bare', () => {
    const markup = card()
    expect(markup).toContain('12.5, -3.25')
    expect(markup).toContain('oc-placement-label')
    expect(markup).not.toContain('data-bare')
  })
  test('bare only adds data-bare', () => {
    expect(card({bare: true})).toBe(card().replace('data-type="place"', 'data-type="place" data-bare="true"'))
    expect(card({bare: false})).toBe(card())
  })
  test('showPosition=false drops the coordinates and keeps the basis', () => {
    const markup = card({showPosition: false})
    expect(markup).not.toContain('12.5')
    expect(markup).toContain('data-basis="schematic"')
    expect(markup).toContain('oc-placement-label')
    expect(markup).toContain('Placed')
  })
  test('showPosition=false in a compact card shows the basis word, not only the glyph', () => {
    const word = (markup: string) => markup.includes('oc-placement-label')
    expect(word(card({compact: true}))).toBe(false)
    expect(word(card({compact: true, showPosition: false}))).toBe(true)
    expect(card({compact: true, showPosition: false})).not.toContain('12.5')
  })
  test('a place label and level stay; a place with nothing left is dropped', () => {
    const named = {...entity, places: [{frame: 'map', position: [1, 2], label: {en: 'North shore'}, level: {index: 2}}, {frame: 'map', position: [3, 4]}]} as unknown as typeof entity
    const markup = card({entity: named, showPosition: false})
    expect(markup).toContain('North shore')
    expect(markup).not.toContain('1, 2')
    expect(markup.match(/<dd data-frame/g)).toHaveLength(1)
    expect(card({entity: named}).match(/<dd data-frame/g)).toHaveLength(2)
    const empty = {...entity, places: [{frame: 'map', position: [3, 4]}], names: []} as unknown as typeof entity
    expect(card({entity: empty, showPosition: false})).not.toContain('Placed')
  })
  test('showPlaces=false still hides the line', () => {
    expect(card({showPlaces: false, showPosition: false})).not.toContain('Placed')
  })
})
