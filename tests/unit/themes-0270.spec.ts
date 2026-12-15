// 0.27.0 lib-themes (docs/themes-0270.md): MapTheme, the presets, their CSS variables, smoothed curved names and the disc option.
import {describe, expect, test} from 'bun:test'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {geoOrthographic} from 'd3-geo'
import {lcg} from '../fixtures/random'
import {DEFAULT_MAP_THEME, THEME_PRESETS, canvasStyleOf, labelStyle, mapCssVariables, mergeTheme, pointStyleOf, regionColors, regionFill, shade, themeCssVariables, themeFor, themeFromCss, themeToCss, type MapTheme} from '../../src/overlays/theme'
import {differences} from '../../tools/themes-css'
import {graticule} from '../../src/guides/graticule'
import {graticuleLabelRequests, smoothRun, svgLabelPaint} from '../../src/labels/index'

const SCHEMES = ['light', 'dark'] as const
const keysOf = (value: unknown, prefix = ''): string[] =>
  value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value).flatMap(([k, v]) => keysOf(v, `${prefix}${k}.`)) : [prefix.slice(0, -1)]

describe('presets', () => {
  test('five presets, each a complete serialisable theme in light and dark', () => {
    expect(THEME_PRESETS).toEqual(['parchment', 'darkScientific', 'darkTerrain', 'starChart', 'print'])
    const shape = keysOf(themeFor('darkScientific', 'dark')).filter(k => !/\.dash$/.test(k)).sort()
    for (const preset of THEME_PRESETS) for (const scheme of SCHEMES) {
      const theme = themeFor(preset, scheme)
      expect(theme.name).toBe(preset)
      expect(theme.scheme).toBe(scheme)
      expect(JSON.parse(JSON.stringify(theme))).toEqual(theme)
      expect(keysOf(theme).filter(k => !/\.dash$/.test(k)).sort()).toEqual(shape)
      for (const color of [theme.background, theme.ocean, theme.region.land, theme.region.water, theme.label.place.fill, theme.label.region.fill, theme.label.place.halo]) expect(color).toMatch(/^(#[0-9a-f]{3,8}|rgba?\()/i)
      expect(theme.region.tints.length).toBeGreaterThanOrEqual(6)
      expect(theme.label.region.haloWidth).toBeGreaterThanOrEqual(0)
    }
  })
  test('a scheme is told by its colours: the light themes have a light page, the dark ones a dark one', () => {
    const luma = (hex: string) => {const n = parseInt(hex.slice(1, 7), 16); return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) / 255}
    for (const preset of THEME_PRESETS) {
      expect(luma(themeFor(preset, 'light').background)).toBeGreaterThan(0.6)
      expect(luma(themeFor(preset, 'dark').background)).toBeLessThan(0.3)
    }
  })
  test('the presets name no work and carry none of its colours or wording', () => {
    const text = JSON.stringify(THEME_PRESETS.flatMap(p => SCHEMES.map(s => themeFor(p, s))))
    for (const word of ['azeroth', 'warhammer', 'stellaris', 'dune', 'tolkien', 'arda', 'toril', 'hyborian', 'lovecraft', 'westeros', 'teyvat', 'glorantha']) expect(text.toLowerCase()).not.toContain(word)
  })
  test('themeFor gives a copy and throws for a preset it does not know', () => {
    const a = themeFor('parchment', 'light')
    a.region.land = '#000000'
    ;(a.region.tints as string[]).push('#111111')
    expect(themeFor('parchment', 'light').region.land).not.toBe('#000000')
    expect(themeFor('parchment', 'light').region.tints).not.toContain('#111111')
    expect(() => themeFor('nothing' as never, 'dark')).toThrow(RangeError)
  })
  test('the default theme is darkScientific in the dark, and is what the painters painted before there were themes', () => {
    expect(themeFor('darkScientific', 'dark')).toEqual(DEFAULT_MAP_THEME as MapTheme)
    const c = regionColors()
    expect([c.water, c.land, c.selected, c.stroke, c.labelColor, c.font, c.strokeWidth, c.fillOpacity]).toEqual(['#28506e', '#6f8f6a', '#ffd166', 'rgba(20,25,30,.75)', '#f4f1e8', '11px system-ui', 0.8, 0.75])
    expect(c.selectedWidth).toBeUndefined()
    expect(c.hovered).toBeUndefined()
    expect(pointStyleOf()).toEqual({radius: 5, selectedRadius: 8, clusterRadius: 9, fill: '#6ddab1', stroke: '#d5f7e8', countColor: '#071c18', font: '10px sans-serif'})
    expect(canvasStyleOf()).toEqual({ocean: '#102c43', grid: '#4c7185', graticule: true})
    expect(DEFAULT_MAP_THEME.route).toEqual({color: '#f2b05e', footprint: '#e5654b'})
    expect(DEFAULT_MAP_THEME.vector.selected).toBe('#ffe0a0')
  })
  test('slices: a part of a theme gives what it has and the default the rest', () => {
    const c = regionColors({region: {land: '#123456', selected: {stroke: '#abcdef', width: 3}}})
    expect(c.land).toBe('#123456')
    expect(c.water).toBe('#28506e')
    expect([c.selected, c.selectedWidth]).toEqual(['#abcdef', 3])
    expect(labelStyle({label: {place: {fill: '#fff'}}}, 'place')).toEqual({...DEFAULT_MAP_THEME.label.place, fill: '#fff'})
    expect(labelStyle(themeFor('print', 'light'), 'graticule')).toEqual(themeFor('print', 'light').graticule.label)
    expect(labelStyle(null, 'scale')).toEqual(DEFAULT_MAP_THEME.scaleBar.text)
    const fill = regionFill({region: {land: '#808080', water: '#000080'}}, {neighbours: true, color: r => r.id === 'x' ? '#ff0000' : undefined})
    expect(fill({id: 'w', kind: 'water'})).toBe('#000080')
    expect(fill({id: 'x'})).toBe(shade('#ff0000', 'x'))
    expect(fill({id: 'y'})).toBe(shade('#808080', 'y'))
  })
})

describe('mergeTheme', () => {
  test('fields merge, lists and colours are replaced, undefined is no override, and no object is shared or changed', () => {
    const base = themeFor('parchment', 'light'), before = JSON.stringify(base)
    const override = {region: {land: '#123456', tints: ['#000001'], selected: {width: 9}}, label: {place: {haloWidth: undefined, fill: '#fedcba'}}}
    const out = mergeTheme(base, override, undefined, {ocean: '#00ff00'})
    expect(out.region.land).toBe('#123456')
    expect(out.region.tints).toEqual(['#000001'])
    expect(out.region.selected).toEqual({stroke: base.region.selected.stroke, width: 9})
    expect(out.label.place).toEqual({...base.label.place, fill: '#fedcba'})
    expect(out.ocean).toBe('#00ff00')
    expect(out.region.water).toBe(base.region.water)
    expect(JSON.stringify(base)).toBe(before)
    out.region.group.stroke = '#999999'
    ;(out.region.tints as string[]).push('#2')
    expect(base.region.group.stroke).not.toBe('#999999')
    expect(override.region.tints).toEqual(['#000001'])
  })
})

describe('shade', () => {
  // The copy of six template sites (toril, dune and others), which the library replaces.
  const site = (hex: string, id: string) => {
    let h = 0
    for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0
    const k = ((h >>> 0) % 7 - 3) * 6
    const n = parseInt(hex.slice(1), 16)
    const ch = (v: number) => Math.max(0, Math.min(255, v + k)).toString(16).padStart(2, '0')
    return `#${ch(n >> 16)}${ch((n >> 8) & 255)}${ch(n & 255)}`
  }
  test('is the sites\' function, bit for bit', () => {
    const next = lcg(270)
    for (let i = 0; i < 2000; i++) {
      const hex = '#' + Math.floor(next() * 0xffffff).toString(16).padStart(6, '0'), id = `region-${Math.floor(next() * 1e6)}-${i % 7}`
      expect(shade(hex, id)).toBe(site(hex, id))
    }
  })
  test('moves every channel by one step of six from -18 to 18, always the same one for an id, clamped', () => {
    const steps = new Set<number>()
    for (let i = 0; i < 200; i++) steps.add(parseInt(shade('#808080', `id${i}`).slice(1, 3), 16) - 0x80)
    expect([...steps].sort((a, b) => a - b)).toEqual([-18, -12, -6, 0, 6, 12, 18])
    expect(shade('#808080', 'a')).toBe(shade('#808080', 'a'))
    for (let i = 0; i < 200; i++) {
      expect(shade('#ffffff', `w${i}`) >= '#ededed').toBe(true)
      expect(shade('#000000', `b${i}`) <= '#121212').toBe(true)
    }
  })
  test('reads #rgb, and gives back a colour it cannot read', () => {
    expect(shade('#fff', 'a')).toBe(shade('#ffffff', 'a'))
    expect(shade('rgb(1,2,3)', 'a')).toBe('rgb(1,2,3)')
  })
})

describe('--oc-map-* variables', () => {
  const reader = (vars: Record<string, string>) => ({getPropertyValue: (name: string) => vars[name] ?? ''})
  test('a theme written as variables reads back as itself, over the same base', () => {
    for (const preset of THEME_PRESETS) for (const scheme of SCHEMES) {
      const theme = themeFor(preset, scheme)
      expect(themeFromCss(reader(themeCssVariables(theme)), theme)).toEqual(theme)
    }
  })
  test('the nine frozen tokens make a theme over the default, and an unset variable keeps the base', () => {
    const tokens = {'--oc-map-bg': '#010203', '--oc-map-ocean': '#020304', '--oc-map-land': '#030405', '--oc-map-stroke': '#040506', '--oc-map-graticule': '#050607',
      '--oc-map-label': ' #060708 ', '--oc-map-halo': '#070809', '--oc-map-selected': '#08090a', '--oc-map-hovered': '#090a0b'}
    const theme = themeFromCss(reader(tokens))
    expect([theme.background, theme.ocean, theme.region.land, theme.region.stroke.stroke, theme.graticule.stroke, theme.label.place.fill, theme.label.region.fill, theme.label.line.halo, theme.region.selected.stroke, theme.region.hovered.stroke])
      .toEqual(['#010203', '#020304', '#030405', '#040506', '#050607', '#060708', '#060708', '#070809', '#08090a', '#090a0b'])
    expect(theme.point.fill).toBe(DEFAULT_MAP_THEME.point.fill)
    expect(theme.region.water).toBe(DEFAULT_MAP_THEME.region.water)
    expect(themeFromCss(reader({}))).toEqual(DEFAULT_MAP_THEME as MapTheme)
    expect(themeFromCss(reader({'--oc-map-halo-width': 'wide'})).label.place.haloWidth).toBe(DEFAULT_MAP_THEME.label.place.haloWidth)
    expect(themeFromCss(reader({'--oc-map-halo-width': '5'})).label.region.haloWidth).toBe(5)
  })
  test('themeToCss is a rule with every variable, and the names are listed once', () => {
    const css = themeToCss(themeFor('print', 'dark'), ':root[data-oc-theme=dark]')
    expect(css.startsWith(':root[data-oc-theme=dark] {\n')).toBe(true)
    for (const name of mapCssVariables()) expect(css).toContain(`  ${name}: `)
    expect(new Set(mapCssVariables()).size).toBe(mapCssVariables().length)
    for (const name of ['bg', 'ocean', 'land', 'stroke', 'graticule', 'label', 'halo', 'selected', 'hovered']) expect(mapCssVariables()).toContain(`--oc-map-${name}`)
  })
  test('the stylesheets of themes/*.css (lib-styles-0270), when they are here, carry the presets\' nine tokens', () => {
    const folder = join(import.meta.dir, '../../src/styles/themes')
    if (!existsSync(folder)) return
    expect(differences(folder)).toEqual([])
  })
})

describe('curved names along a smoothed copy', () => {
  const run = (points: number[][]) => Float64Array.from(points.flat())
  test('the ends stay, a straight run stays, the input is not changed', () => {
    const straight = run(Array.from({length: 20}, (_, i) => [i * 5, 10]))
    const copy = Float64Array.from(straight)
    const out = smoothRun(straight, 12)
    expect(straight).toEqual(copy)
    for (let i = 0; i < straight.length; i++) expect(out[i]).toBeCloseTo(straight[i], 9)
    const zigzag = run(Array.from({length: 40}, (_, i) => [i * 4, 50 + (i % 2 ? 6 : -6)]))
    const smooth = smoothRun(zigzag, 16)
    expect([smooth[0], smooth[1], smooth[78], smooth[79]]).toEqual([zigzag[0], zigzag[1], zigzag[78], zigzag[79]])
    const rough = (r: Float64Array) => {let s = 0; for (let i = 3; i < r.length - 2; i += 2) s += Math.abs(r[i] - r[i - 2]); return s}
    expect(rough(smooth)).toBeLessThan(rough(zigzag) * 0.5)
    expect(smoothRun(zigzag, 0)).toBe(zigzag)
    const two = run([[0, 0], [5, 5]])
    expect(smoothRun(two, 10)).toBe(two)
  })
})

describe('graticule labels and the rim of a globe', () => {
  const measure = (text: string): [number, number] => [text.length * 6, 10]
  test('disc: no label farther from the centre than that share of the disc\'s radius', () => {
    let beyond = 0, kept = 0
    for (const [lon, lat] of [[0, 0], [-20, 30], [120, -50], [40, 70]]) {
      const projection = geoOrthographic().rotate([-lon, -lat]).translate([300, 300]).scale(280).clipAngle(90)
      const lines = graticule({step: [15, 15]})
      const radius = (requests: ReturnType<typeof graticuleLabelRequests>, share: number) => {
        const far = []
        for (const r of requests) for (const c of Array.from({length: r.candidates.length / 3}, (_, i) => i)) {
          const x = r.candidates[3 * c], y = r.candidates[3 * c + 1]
          if (Math.hypot(x - 300, y - 300) > 280 * share + 1e-6) far.push(r)
        }
        return far.length
      }
      const plain = graticuleLabelRequests(lines, projection, {measure, extent: [[0, 0], [600, 600]]})
      const kept88 = graticuleLabelRequests(lines, projection, {measure, extent: [[0, 0], [600, 600]], disc: 0.88})
      beyond += radius(plain, 0.88)
      expect(radius(kept88, 0.88)).toBe(0)
      kept += kept88.length
    }
    expect(beyond).toBeGreaterThan(5)
    expect(kept).toBeGreaterThan(20)
  })
  test('a projection without a clip angle is not touched by disc', () => {
    const projection = geoOrthographic().translate([300, 300]).scale(280).clipAngle(null as never)
    const lines = graticule({step: [30, 30]})
    expect(graticuleLabelRequests(lines, projection, {measure, extent: [[0, 0], [600, 600]], disc: 0.5}).length)
      .toBe(graticuleLabelRequests(lines, projection, {measure, extent: [[0, 0], [600, 600]]}).length)
  })
})

describe('svgLabelPaint', () => {
  test('a theme\'s label as SVG presentation attributes, the halo painted under the fill', () => {
    const paint = svgLabelPaint(themeFor('parchment', 'light').label.place)
    expect(paint.attributes).toEqual({font: '600 12.5px system-ui', fill: '#1f1a16', stroke: '#ffffffcc', 'stroke-width': 3, 'paint-order': 'stroke', 'stroke-linejoin': 'round'})
    expect(paint.props.strokeWidth).toBe(3)
    expect(paint.props.paintOrder).toBe('stroke')
    expect(svgLabelPaint({fill: '#000'}).attributes).toEqual({fill: '#000'})
    expect(svgLabelPaint({fill: '#000', halo: '#fff', haloWidth: 0}).attributes).toEqual({fill: '#000'})
  })
})
