import {geoEquirectangular} from 'd3-geo'
import {createRegionPainter, drawPointBubbles, drawRegions, drawScaleBar, labelStyle, mergeTheme, regionColors, themeCssVariables, themeFor, themeFromCss, themeToCss, watchColorScheme} from '../../dist/overlays.js'
import type {ColorScheme, MapTheme, ThemePreset} from '../../src/overlays/theme'
import {buildRegionTopology} from '../../dist/content.js'
import {svgLabelPaint} from '../../dist/labels.js'

// 0.27.0 lib-themes: every preset in both schemes drawn by the painters, and the pixels read back.
const W = 240, H = 120
const canvas = document.createElement('canvas')
canvas.width = W; canvas.height = H
document.body.append(canvas)
const ctx = canvas.getContext('2d', {willReadFrequently: true})!

// One sea region and one land region, in degrees: sea on the left half, land on the right.
const box = (x0: number, y0: number, x1: number, y1: number): [number, number][][] => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]
const layer = {id: 'themes', title: {en: 'Themes'}, claims: [], regions: [
  {id: 'sea', name: {en: 'SEA'}, kind: 'water', geometry: {type: 'Polygon' as const, coordinates: box(-90, -45, 0, 45)}},
  {id: 'land', name: {en: 'LAND'}, kind: 'land', geometry: {type: 'Polygon' as const, coordinates: box(0, -45, 90, 45)}},
]}
const projection = geoEquirectangular().scale(W / (2 * Math.PI)).translate([W / 2, H / 2])

const hex = (color: string): [number, number, number] => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)) as [number, number, number]
const pixel = (x: number, y: number): [number, number, number] => {const d = ctx.getImageData(x, y, 1, 1).data; return [d[0], d[1], d[2]]}
const near = (a: [number, number, number], b: [number, number, number], tolerance = 3) => Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance && Math.abs(a[2] - b[2]) <= tolerance
/** How many pixels of the area are close to a colour. */
function count(color: string, [x, y, w, h]: [number, number, number, number], tolerance = 40) {
  const data = ctx.getImageData(x, y, w, h).data, c = hex(color)
  let n = 0
  for (let i = 0; i < data.length; i += 4) if (near([data[i], data[i + 1], data[i + 2]], c, tolerance)) n++
  return n
}

const PRESETS: ThemePreset[] = ['parchment', 'darkScientific', 'darkTerrain', 'starChart', 'print']
function paint(theme: MapTheme, withLabels: boolean) {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = theme.background; ctx.fillRect(0, 0, W, H)
  drawRegions(ctx, projection, layer, {theme, fillOpacity: 1, label: withLabels ? r => r.name.en : undefined})
}

function regions() {
  const out: Record<string, unknown> = {}
  for (const preset of PRESETS) for (const scheme of ['light', 'dark'] as ColorScheme[]) {
    const theme = themeFor(preset, scheme)
    paint(theme, true)
    out[`${preset}/${scheme}`] = {
      background: near(pixel(2, 2), hex(theme.background)),
      sea: near(pixel(75, 40), hex(theme.region.water)),
      land: near(pixel(165, 40), hex(theme.region.land)),
      // The name's colour is the theme's: pixels of it over the land.
      label: count(theme.label.region.fill, [125, 48, 50, 24]),
    }
  }
  return out
}

/** The four rooms of the defect: a region name did not follow the dark scheme (glorantha, teyvat, rune-world, nirn). */
function names() {
  const light = themeFor('parchment', 'light'), dark = themeFor('parchment', 'dark')
  paint(light, true); const inLight = count(light.label.region.fill, [125, 48, 50, 24])
  paint(dark, true); const inDark = count(dark.label.region.fill, [125, 48, 50, 24])
  return {inLight, inDark, differs: light.label.region.fill !== dark.label.region.fill}
}

function painter() {
  const topology = buildRegionTopology([layer])
  const p = createRegionPainter(topology, {layer: 0})
  const theme = themeFor('print', 'light')
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = theme.background; ctx.fillRect(0, 0, W, H)
  p.draw(ctx, projection, {theme, fillOpacity: 1, label: r => r.name.en, selected: 'land'})
  return {
    sea: near(pixel(75, 40), hex(theme.region.water)), land: near(pixel(165, 40), hex(theme.region.land)),
    // The selected ring is the theme's.
    ring: count(theme.region.selected.stroke, [172, 28, 12, 64], 30) + count(theme.region.selected.stroke, [116, 28, 8, 64], 30),
  }
}

function points() {
  const theme = themeFor('starChart', 'dark')
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = theme.background; ctx.fillRect(0, 0, W, H)
  drawPointBubbles(ctx, [{point: {id: 'a', x: 40, y: 40}, count: 1}, {point: {id: 'b', x: 120, y: 40}, count: 3}], {theme})
  return {point: near(pixel(40, 40), hex(theme.point.fill)), cluster: near(pixel(113, 40), hex(theme.point.fill))}
}

function scale() {
  const theme = themeFor('darkTerrain', 'dark')
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = theme.background; ctx.fillRect(0, 0, W, H)
  const box = drawScaleBar(ctx, {metres: 500_000, pixels: 80, metresPerPixel: 6250, isotropic: true}, {x: 20, y: 100, theme})
  return {box, bar: count(theme.scaleBar.stroke, [20, 94, 80, 10], 20) > 60, text: count(theme.scaleBar.text.fill, [box[0], box[1], box[2] - box[0], 20], 20) > 8}
}

/** A stylesheet's `--oc-map-*` read back as a theme, and the forced scheme watched. */
async function css() {
  const style = document.createElement('style')
  style.textContent = `:root{--oc-map-bg:#112233;--oc-map-ocean:#223344;--oc-map-land:#334455;--oc-map-stroke:#445566;--oc-map-graticule:#556677;--oc-map-label:#667788;--oc-map-halo:#778899;--oc-map-selected:#8899aa;--oc-map-hovered:#99aabb;--oc-map-halo-width:4}`
  document.head.append(style)
  const read = themeFromCss(document.documentElement)
  const written = themeToCss(read, ':root')
  const again = themeFromCss({getPropertyValue: (name: string) => themeCssVariables(read)[name] ?? ''}, themeFor('print', 'light'))
  document.documentElement.setAttribute('data-oc-theme', 'light')
  await new Promise(resolve => setTimeout(resolve, 30))
  const seen: string[] = []
  const stop = watchColorScheme(scheme => seen.push(scheme))
  document.documentElement.setAttribute('data-oc-theme', 'dark')
  await new Promise(resolve => setTimeout(resolve, 30))
  document.documentElement.setAttribute('data-oc-theme', 'dark')
  await new Promise(resolve => setTimeout(resolve, 30))
  document.documentElement.setAttribute('data-oc-theme', 'light')
  await new Promise(resolve => setTimeout(resolve, 30))
  stop()
  document.documentElement.setAttribute('data-oc-theme', 'dark')
  await new Promise(resolve => setTimeout(resolve, 30))
  document.documentElement.removeAttribute('data-oc-theme')
  style.remove()
  return {read: {bg: read.background, ocean: read.ocean, land: read.region.land, stroke: read.region.stroke.stroke, graticule: read.graticule.stroke,
    place: read.label.place.fill, region: read.label.region.fill, halo: read.label.line.halo, selected: read.region.selected.stroke, hovered: read.region.hovered.stroke, haloWidth: read.label.place.haloWidth, water: read.region.water},
    again: {bg: again.background, land: again.region.land, haloWidth: again.label.region.haloWidth}, written: written.split('\n').length > 20, seen}
}

function api() {
  const merged = mergeTheme(themeFor('parchment', 'light'), {region: {land: '#123456'}, label: {place: {haloWidth: 5}}})
  return {land: merged.region.land, water: merged.region.water, halo: merged.label.place.haloWidth, fill: merged.label.place.fill,
    colors: regionColors(merged).land, label: labelStyle(merged, 'place').haloWidth, paint: svgLabelPaint(labelStyle(merged, 'place')).props}
}

/** All ten themes on one sheet (a picture to look at, attached to the test). */
function sheet() {
  const out = document.createElement('canvas')
  out.width = W * 5; out.height = H * 2
  const o = out.getContext('2d')!
  PRESETS.forEach((preset, column) => (['light', 'dark'] as ColorScheme[]).forEach((scheme, row) => {
    const theme = themeFor(preset, scheme)
    paint(theme, true)
    drawPointBubbles(ctx, [{point: {id: 'a', x: 30, y: 30}, count: 1}, {point: {id: 'b', x: 210, y: 30}, count: 4}], {theme})
    drawScaleBar(ctx, {metres: 1000, pixels: 60, metresPerPixel: 16, isotropic: true}, {x: 10, y: 110, theme})
    ctx.font = '10px system-ui'; ctx.fillStyle = theme.label.place.fill; ctx.fillText(`${preset} ${scheme}`, 70, 12)
    o.drawImage(canvas, column * W, row * H)
  }))
  return out.toDataURL('image/png')
}

const run = {sheet, regions, names, painter, points, scale, css, api}
declare global {interface Window {themesFixture: typeof run}}
window.themesFixture = run
document.body.dataset.ready = 'true'
