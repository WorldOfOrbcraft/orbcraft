// Map themes (0.27.0): one serialisable object for how a canvas or SVG map is painted, five generic presets with a
// light and a dark each, and the readers and writers that tie it to CSS (`--oc-map-*`) and to the colour scheme. No
// imports: a painter that takes a theme slice pulls in nothing else. Presets are general styles (parchment, dark
// scientific, dark terrain, star chart, print); a work's own look is a site's override (`mergeTheme`).

export type ColorScheme = 'light' | 'dark'
export type ThemePreset = 'parchment' | 'darkScientific' | 'darkTerrain' | 'starChart' | 'print'

/** How a kind of label is drawn: `MapLabelStyle` and `CurvedLabelStyle` of `./labels` take it as it is. */
export interface LabelTheme {
  font: string
  fill: string
  /** The colour of the halo under the text and its width in pixels. */
  halo: string
  haloWidth: number
}
/** A stroke: colour and width in pixels, dashed when `dash` is given. */
export interface LineTheme {
  stroke: string
  width: number
  dash?: number[]
}

export interface MapTheme {
  /** A preset's name, or the site's own. */
  name: string
  scheme: ColorScheme
  /** The canvas behind the map. */
  background: string
  /** The sea, or the sky of a sphere: what `drawVectors` fills the sphere with. */
  ocean: string
  /** The outline of the globe (the limb); width 0 draws none. */
  sphere: LineTheme
  graticule: LineTheme & {label: LabelTheme}
  region: {
    land: string
    water: string
    /** Region outlines. */
    stroke: LineTheme
    /** Outlines of groups of regions (macro-regions, realms), drawn over the region outlines. */
    group: LineTheme
    fillOpacity: number
    selected: LineTheme
    hovered: LineTheme
    /** Neighbouring regions told apart: `shade(land, id)` or one of these by index. */
    tints: readonly string[]
  }
  label: {place: LabelTheme; region: LabelTheme; line: LabelTheme}
  point: {
    fill: string
    /** Optional site-defined marker categories. Keys without an override use fill. */
    kinds?: Record<string, string>
    /** The ring round a point. */
    stroke: string
    /** The count on a cluster. */
    countColor: string
    font: string
    radius: number
    selectedRadius: number
    clusterRadius: number
    /** The ring of the selected point. */
    selected: string
  }
  line: {river: LineTheme; road: LineTheme; ridge: LineTheme}
  /** Routes and footprints (`drawDispersals`, `drawFootprints`). */
  route: {color: string; footprint: string}
  scaleBar: {stroke: string; fill: string; text: LabelTheme}
  /** The ring round a selected feature of a vector layer (`drawVectors`) and its label. */
  vector: {selected: string; label: LabelTheme}
}

type DeepPartial<T> = T extends readonly unknown[] ? T : T extends object ? {[K in keyof T]?: DeepPartial<T[K]>} : T
/** A theme with only what a site changes. */
export type MapThemeOverride = DeepPartial<MapTheme>
/** Any part of a theme: what a painter that takes a slice reads. */
export type MapThemeSlice = MapThemeOverride

const SANS = 'system-ui'
const label = (font: string, fill: string, halo: string, haloWidth = 3): LabelTheme => ({font, fill, halo, haloWidth})
const line = (stroke: string, width: number, dash?: number[]): LineTheme => dash ? {stroke, width, dash} : {stroke, width}

/**
 * The library's default look and the one source of every default colour a painter falls back on: what `drawRegions`,
 * `drawPointBubbles`, `drawDispersals` and `drawVectors` painted before there were themes, bit for bit.
 */
const darkScientificDark: MapTheme = {
  name: 'darkScientific', scheme: 'dark',
  background: '#0b1118', ocean: '#102c43',
  sphere: line('#4c7185', 0),
  graticule: {...line('#4c7185', 0.6), label: label(`10px ${SANS}`, '#9fb8c7', '#102c43', 3)},
  region: {
    land: '#6f8f6a', water: '#28506e', stroke: line('rgba(20,25,30,.75)', 0.8), group: line('rgba(20,25,30,.9)', 1.6),
    fillOpacity: 0.75, selected: line('#ffd166', 2), hovered: line('rgba(20,25,30,.75)', 1.28),
    tints: ['#6f8f6a', '#7a9871', '#83a07a', '#8a9a68', '#6a8a7a', '#78946a'],
  },
  label: {
    place: label(`11px ${SANS}`, '#f4f1e8', '#102c43'), region: label(`11px ${SANS}`, '#f4f1e8', '#102c43'),
    line: label(`italic 11px ${SANS}`, '#d5e6ef', '#102c43'),
  },
  point: {fill: '#6ddab1', stroke: '#d5f7e8', countColor: '#071c18', font: '10px sans-serif', radius: 5, selectedRadius: 8, clusterRadius: 9, selected: '#ffd166'},
  line: {river: line('#6aa9d8', 1.4), road: line('#c9b48a', 1, [4, 3]), ridge: line('#8d7b66', 1.2)},
  route: {color: '#f2b05e', footprint: '#e5654b'},
  scaleBar: {stroke: '#f4f1e8', fill: 'rgba(11,17,24,.7)', text: label(`11px ${SANS}`, '#f4f1e8', '#102c43', 3)},
  vector: {selected: '#ffe0a0', label: label(`12px ${SANS}`, '#f3f0df', '#102c43', 0)},
}

/** The theme every painter falls back on (`darkScientific`, dark). Read-only: `mergeTheme` makes a changed copy. */
export const DEFAULT_MAP_THEME: Readonly<MapTheme> = darkScientificDark

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function mergeInto(base: unknown, override: unknown): unknown {
  if (!isRecord(base) || !isRecord(override)) return override === undefined ? base : override
  const out: Record<string, unknown> = {...base}
  for (const key of Object.keys(override)) {
    const value = override[key]
    if (value !== undefined) out[key] = mergeInto(base[key], value)
  }
  return out
}
/**
 * A theme with the override laid over it: objects merge by field, anything else (a colour, a font, a list such as
 * `tints`, a `dash`) is replaced; undefined is no override. Neither input is changed, and the result shares no object
 * with them.
 */
export function mergeTheme(base: MapTheme, ...overrides: (MapThemeOverride | undefined)[]): MapTheme {
  let out: unknown = base
  for (const override of overrides) if (override) out = mergeInto(out, override)
  return structuredClone(out) as MapTheme
}

/** The five presets, each as a light and a dark theme. Built where first read (`themeFor`). */
export function mapThemes(): Readonly<Record<ThemePreset, Readonly<Record<ColorScheme, MapTheme>>>> {
  if (cached) return cached
  const parchmentLight: MapThemeOverride = {
    name: 'parchment', scheme: 'light', background: '#e9ecef', ocean: '#a9c4d8',
    sphere: {stroke: '#5a4a3a55', width: 0.8},
    graticule: {stroke: '#00000022', width: 0.6, label: {font: `10px ${SANS}`, fill: '#5b5148', halo: '#ffffffcc'}},
    region: {
      land: '#d9cfb4', water: '#8fb3cc', stroke: {stroke: '#5a4a3a55', width: 0.7}, group: {stroke: '#4a3a2a', width: 1.6},
      selected: {stroke: '#b8322a', width: 2.2}, hovered: {stroke: '#4a3a2a', width: 1.4},
      tints: ['#c9c2a4', '#d7b98e', '#b9c79a', '#d9dfe4', '#c7a6a0', '#dcc58c', '#a9c3a2', '#d6a97f'],
    },
    label: {
      place: {font: `600 12.5px ${SANS}`, fill: '#1f1a16', halo: '#ffffffcc'}, region: {font: `600 13px ${SANS}`, fill: '#2b2118', halo: '#ffffffcc'},
      line: {font: `italic 12px ${SANS}`, fill: '#3d4650', halo: '#ffffffcc'},
    },
    point: {fill: '#1f1a16', stroke: '#ffffff', countColor: '#ffffff', selected: '#b8322a'},
    line: {river: {stroke: '#3f79a6', width: 1.4}, road: {stroke: '#7a6a55', width: 1, dash: [4, 3]}, ridge: {stroke: '#6b5440', width: 1.2}},
    route: {color: '#b8322a', footprint: '#b8322a'},
    scaleBar: {stroke: '#1f1a16', fill: '#ffffffb3', text: {fill: '#1f1a16', halo: '#ffffffcc'}},
    vector: {selected: '#b8322a', label: {fill: '#1f1a16', halo: '#ffffffcc', haloWidth: 3}},
  }
  const parchmentDark: MapThemeOverride = {
    scheme: 'dark', background: '#101319', ocean: '#1d2a36',
    sphere: {stroke: '#00000066'},
    graticule: {stroke: '#ffffff22', label: {fill: '#b6b0a6', halo: '#000000aa'}},
    region: {
      land: '#4a4636', water: '#243746', stroke: {stroke: '#00000066'}, group: {stroke: '#20160c'},
      selected: {stroke: '#e0705f'}, hovered: {stroke: '#f1ece4'},
      tints: ['#4b4a3a', '#54483a', '#44503d', '#464b52', '#52403d', '#55503a', '#3f503f', '#573f35'],
    },
    label: {
      place: {fill: '#f1ece4', halo: '#000000aa'}, region: {fill: '#f1ece4', halo: '#000000aa'}, line: {fill: '#cfd6de', halo: '#000000aa'},
    },
    point: {fill: '#f1ece4', stroke: '#000000', countColor: '#000000', selected: '#e0705f'},
    line: {river: {stroke: '#8fc3ea'}, road: {stroke: '#a8966f'}, ridge: {stroke: '#d8c3a8'}},
    route: {color: '#e0705f', footprint: '#e0705f'},
    scaleBar: {stroke: '#f1ece4', fill: '#000000a6', text: {fill: '#f1ece4', halo: '#000000aa'}},
    vector: {selected: '#e0705f', label: {fill: '#f1ece4', halo: '#000000aa'}},
  }

  const terrainDark: MapThemeOverride = {
    name: 'darkTerrain', scheme: 'dark', background: '#10150f', ocean: '#16303a',
    sphere: {stroke: '#3c5a4f', width: 0},
    graticule: {stroke: '#ffffff1f', width: 0.5, label: {fill: '#9fb0a4', halo: '#222623'}},
    region: {
      land: '#55633f', water: '#1f4452', stroke: {stroke: '#1a1f18cc', width: 0.7}, group: {stroke: '#d9c9a0', width: 1.4},
      selected: {stroke: '#f0d68a', width: 2.2}, hovered: {stroke: '#e6ddc0', width: 1.4},
      tints: ['#55633f', '#6a6a44', '#5b6e50', '#74704a', '#4e6350', '#6b7550'],
    },
    label: {
      place: {font: `600 13px ${SANS}`, fill: '#efe7d2', halo: '#24362d', haloWidth: 2.6}, region: {font: `italic 600 15px Georgia, serif`, fill: '#e6dcc0', halo: '#222623', haloWidth: 3},
      line: {font: `italic 12px Georgia, serif`, fill: '#bcd3dc', halo: '#222623', haloWidth: 3},
    },
    point: {fill: '#efe7d2', stroke: '#222623', countColor: '#222623', selected: '#f0d68a'},
    line: {river: {stroke: '#6aa3b8', width: 1.5}, road: {stroke: '#b8a074', width: 1, dash: [5, 3]}, ridge: {stroke: '#9a8a6a', width: 1.4}},
    route: {color: '#f0d68a', footprint: '#d9795c'},
    scaleBar: {stroke: '#efe7d2', fill: '#10150fb3', text: {fill: '#efe7d2', halo: '#222623'}},
    vector: {selected: '#f0d68a', label: {fill: '#efe7d2', halo: '#222623', haloWidth: 3}},
  }
  const terrainLight: MapThemeOverride = {
    scheme: 'light', background: '#e8e2d0', ocean: '#b5ccd0',
    sphere: {stroke: '#6b7a62'},
    graticule: {stroke: '#3a4a3a2e', label: {fill: '#4d5a4a', halo: '#f1ecdc'}},
    region: {
      land: '#c3c79f', water: '#9fbcc4', stroke: {stroke: '#4a523acc'}, group: {stroke: '#3d4630'},
      selected: {stroke: '#9a4a1f'}, hovered: {stroke: '#3d4630'},
      tints: ['#c3c79f', '#d0c796', '#b4c79c', '#d8cfa0', '#aebf9c', '#cdd1a6'],
    },
    label: {
      place: {fill: '#2d3226', halo: '#f1ecdc'}, region: {fill: '#2d3226', halo: '#f1ecdc'}, line: {fill: '#2f5560', halo: '#f1ecdc'},
    },
    point: {fill: '#2d3226', stroke: '#f1ecdc', countColor: '#f1ecdc', selected: '#9a4a1f'},
    line: {river: {stroke: '#3f7a8c'}, road: {stroke: '#7a6a45'}, ridge: {stroke: '#6b5a3a'}},
    route: {color: '#9a4a1f', footprint: '#9a4a1f'},
    scaleBar: {stroke: '#2d3226', fill: '#f1ecdcb3', text: {fill: '#2d3226', halo: '#f1ecdc'}},
    vector: {selected: '#9a4a1f', label: {fill: '#2d3226', halo: '#f1ecdc'}},
  }

  const starDark: MapThemeOverride = {
    name: 'starChart', scheme: 'dark', background: '#05070d', ocean: '#05070d',
    sphere: {stroke: 'rgba(150,170,210,.45)', width: 1},
    graticule: {stroke: 'rgba(150,170,210,.18)', width: 0.5, label: {fill: 'rgba(170,190,225,.7)', halo: '#05070d', font: `10px ${SANS}`}},
    region: {
      land: '#171b30', water: '#05070d', stroke: {stroke: 'rgba(150,170,210,.45)', width: 0.8}, group: {stroke: '#9ed3d994', width: 1.4},
      selected: {stroke: '#f2dba2', width: 2.2}, hovered: {stroke: '#ffd36b', width: 1.4}, tints: ['#171b30', '#1b2038', '#1f2540', '#161d2e', '#1a1a30', '#1c2238'],
    },
    label: {
      place: {font: `11px ${SANS}`, fill: '#dbe6ff', halo: '#05070d'}, region: {font: `600 12px ${SANS}`, fill: '#b9c8ee', halo: '#05070d'}, line: {font: `italic 11px ${SANS}`, fill: '#9ed3d9', halo: '#05070d'},
    },
    point: {fill: '#dbe6ff', stroke: '#05070d', countColor: '#05070d', selected: '#f2dba2'},
    line: {river: {stroke: '#9ed3d994', width: 1.2}, road: {stroke: '#9ed3d994', width: 1, dash: [3, 3]}, ridge: {stroke: '#7a86b0', width: 1}},
    route: {color: '#9ed3d9', footprint: '#ffd36b'},
    scaleBar: {stroke: '#dbe6ff', fill: 'rgba(5,7,13,.7)', text: {fill: '#dbe6ff', halo: '#05070d'}},
    vector: {selected: '#f2dba2', label: {fill: '#dbe6ff', halo: '#05070d', haloWidth: 3}},
  }
  const starLight: MapThemeOverride = {
    scheme: 'light', background: '#eef1f7', ocean: '#eef1f7',
    sphere: {stroke: 'rgba(40,55,95,.55)'},
    graticule: {stroke: 'rgba(40,55,95,.2)', label: {fill: 'rgba(40,55,95,.75)', halo: '#eef1f7'}},
    region: {
      land: '#d7ddef', water: '#eef1f7', stroke: {stroke: 'rgba(40,55,95,.5)'}, group: {stroke: '#2f6f78'},
      selected: {stroke: '#b2541a'}, hovered: {stroke: '#7a5a10'}, tints: ['#d7ddef', '#dce0f0', '#d1d9ea', '#e0e0ee', '#d4dbe8', '#dadff0'],
    },
    label: {place: {fill: '#1c2447', halo: '#eef1f7'}, region: {fill: '#2d3a6a', halo: '#eef1f7'}, line: {fill: '#2f6f78', halo: '#eef1f7'}},
    point: {fill: '#1c2447', stroke: '#eef1f7', countColor: '#eef1f7', selected: '#b2541a'},
    line: {river: {stroke: '#2f6f78'}, road: {stroke: '#2f6f78'}, ridge: {stroke: '#5a6490'}},
    route: {color: '#2f6f78', footprint: '#b2541a'},
    scaleBar: {stroke: '#1c2447', fill: 'rgba(238,241,247,.8)', text: {fill: '#1c2447', halo: '#eef1f7'}},
    vector: {selected: '#b2541a', label: {fill: '#1c2447', halo: '#eef1f7'}},
  }

  const printLight: MapThemeOverride = {
    name: 'print', scheme: 'light', background: '#fbfaf6', ocean: '#c9dbe6',
    sphere: {stroke: '#8a7f6a', width: 1},
    graticule: {stroke: '#8a7f6a40', width: 0.5, label: {font: `italic 10px Georgia, serif`, fill: '#6b6250', halo: '#fbfaf6'}},
    region: {
      land: '#e9e2cf', water: '#c9dbe6', stroke: {stroke: '#8a7f6a', width: 0.7}, group: {stroke: '#5f5644', width: 1.4},
      selected: {stroke: '#a3321f', width: 2.2}, hovered: {stroke: '#5f5644', width: 1.4},
      tints: ['#ece4cd', '#e3dcc2', '#e6dfc8', '#dfe3c9', '#e8dccb', '#e0dfcf'],
    },
    label: {
      place: {font: `12px Georgia, serif`, fill: '#2b2518', halo: '#fbfaf6'}, region: {font: `600 13px Georgia, serif`, fill: '#3d3626', halo: '#fbfaf6'},
      line: {font: `italic 12px Georgia, serif`, fill: '#2f5568', halo: '#fbfaf6'},
    },
    point: {fill: '#2b2518', stroke: '#fbfaf6', countColor: '#fbfaf6', selected: '#a3321f'},
    line: {river: {stroke: '#4f86a8', width: 1.2}, road: {stroke: '#8a7f6a', width: 0.9, dash: [4, 3]}, ridge: {stroke: '#7a6c52', width: 1.1}},
    route: {color: '#a3321f', footprint: '#a3321f'},
    scaleBar: {stroke: '#2b2518', fill: '#fbfaf6cc', text: {font: `11px Georgia, serif`, fill: '#2b2518', halo: '#fbfaf6'}},
    vector: {selected: '#a3321f', label: {fill: '#2b2518', halo: '#fbfaf6', haloWidth: 3}},
  }
  const printDark: MapThemeOverride = {
    scheme: 'dark', background: '#17150f', ocean: '#1f2f38',
    sphere: {stroke: '#8a7f6a'},
    graticule: {stroke: '#d7ccb033', label: {fill: '#a79c82', halo: '#17150f'}},
    region: {
      land: '#3a3526', water: '#233843', stroke: {stroke: '#a79c82'}, group: {stroke: '#d7ccb0'},
      selected: {stroke: '#e07a5f'}, hovered: {stroke: '#d7ccb0'}, tints: ['#3d3828', '#363224', '#39382a', '#34382a', '#3c3328', '#35352b'],
    },
    label: {place: {fill: '#ece4cc', halo: '#17150f'}, region: {fill: '#e0d6bb', halo: '#17150f'}, line: {fill: '#9cc0d4', halo: '#17150f'}},
    point: {fill: '#ece4cc', stroke: '#17150f', countColor: '#17150f', selected: '#e07a5f'},
    line: {river: {stroke: '#7fb0cc'}, road: {stroke: '#a79c82'}, ridge: {stroke: '#bfae8a'}},
    route: {color: '#e07a5f', footprint: '#e07a5f'},
    scaleBar: {stroke: '#ece4cc', fill: '#17150fcc', text: {fill: '#ece4cc', halo: '#17150f'}},
    vector: {selected: '#e07a5f', label: {fill: '#ece4cc', halo: '#17150f'}},
  }

  const darkScientificLight: MapThemeOverride = {
    scheme: 'light', background: '#f2f5f7', ocean: '#cfe0eb',
    sphere: {stroke: '#7e97a6'},
    graticule: {stroke: '#4c718559', label: {fill: '#3d5766', halo: '#f2f5f7'}},
    region: {
      land: '#a8c3a1', water: '#a9c8dc', stroke: {stroke: 'rgba(40,55,65,.6)'}, group: {stroke: 'rgba(30,40,48,.85)'},
      selected: {stroke: '#c2410c'}, hovered: {stroke: 'rgba(30,40,48,.85)'},
      tints: ['#a8c3a1', '#b3cba9', '#b9cfa0', '#a2c0b0', '#aebf9c', '#b0c9a6'],
    },
    label: {place: {fill: '#17232c', halo: '#f2f5f7'}, region: {fill: '#17232c', halo: '#f2f5f7'}, line: {fill: '#2f5568', halo: '#f2f5f7'}},
    point: {fill: '#0f766e', stroke: '#f2f5f7', countColor: '#f2f5f7', selected: '#c2410c'},
    line: {river: {stroke: '#2f78a8'}, road: {stroke: '#8a7a52'}, ridge: {stroke: '#6f5f4a'}},
    route: {color: '#b45309', footprint: '#c2410c'},
    scaleBar: {stroke: '#17232c', fill: 'rgba(242,245,247,.8)', text: {fill: '#17232c', halo: '#f2f5f7'}},
    vector: {selected: '#c2410c', label: {fill: '#17232c', halo: '#f2f5f7', haloWidth: 0}},
  }

  // One halo colour and width for every kind of label of a theme, and one ring for what is selected: the variables
  // `--oc-map-halo`, `--oc-map-halo-width` and `--oc-map-selected` each stand for them all.
  const make = (...parts: MapThemeOverride[]): MapTheme => {
    const t = mergeTheme(darkScientificDark, ...parts), halo = t.label.place.halo, width = t.label.place.haloWidth
    t.label.region.halo = t.label.line.halo = t.graticule.label.halo = t.scaleBar.text.halo = halo
    t.label.region.haloWidth = t.label.line.haloWidth = width
    t.point.selected = t.region.selected.stroke
    return t
  }
  return cached = {
    parchment: {light: make(parchmentLight), dark: make(parchmentLight, parchmentDark)},
    darkScientific: {light: make(darkScientificLight), dark: darkScientificDark},
    darkTerrain: {light: make(terrainDark, terrainLight), dark: make(terrainDark)},
    starChart: {light: make(starDark, starLight), dark: make(starDark)},
    print: {light: make(printLight), dark: make(printLight, printDark)},
  }
}
let cached: Record<ThemePreset, Record<ColorScheme, MapTheme>> | undefined

export const THEME_PRESETS: readonly ThemePreset[] = ['parchment', 'darkScientific', 'darkTerrain', 'starChart', 'print']

/**
 * A preset in a colour scheme (`'light'` or `'dark'`; `currentColorScheme()` follows the page). A copy: change it, pass it
 * on, keep it. Throws for a preset it does not know.
 */
export function themeFor(preset: ThemePreset, scheme: ColorScheme = 'dark'): MapTheme {
  const found = mapThemes()[preset]?.[scheme]
  if (!found) throw new RangeError(`themeFor: no preset ${String(preset)} in ${String(scheme)}`)
  return structuredClone(found)
}

/**
 * Neighbouring regions told apart (the copy every template site had, 0.27.0): the colour with every channel moved by
 * a step of six from -18 to 18 that the id picks, always the same step for one id. `#rgb` and `#rrggbb`; a colour it
 * cannot read comes back as given.
 */
export function shade(hex: string, id: string): string {
  const text = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex)?.[1]
  if (!text) return hex
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0
  const k = ((h >>> 0) % 7 - 3) * 6
  const n = parseInt(text.length === 3 ? text.replace(/./g, '$&$&') : text, 16)
  const channel = (v: number) => Math.max(0, Math.min(255, v + k)).toString(16).padStart(2, '0')
  return `#${channel(n >> 16)}${channel((n >> 8) & 255)}${channel(n & 255)}`
}

// ---------------------------------------------------------------------------------------------------------------------
// Colour scheme

type SchemeTarget = {closest(selector: string): {getAttribute(name: string): string | null} | null}
/**
 * The scheme the page is in now: the `data-oc-theme` of `el` or an ancestor (`light` or `dark`, the page's forced
 * scheme) and else `prefers-color-scheme`; `fallback` (default dark) where there is no window.
 */
export function currentColorScheme(el?: SchemeTarget | null, fallback: ColorScheme = 'dark'): ColorScheme {
  const forced = (el ?? (typeof document === 'undefined' ? null : document.documentElement))?.closest('[data-oc-theme]')?.getAttribute('data-oc-theme')
  if (forced === 'light' || forced === 'dark') return forced
  if (typeof matchMedia === 'function') return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  return fallback
}
/**
 * Calls `onChange(scheme)` when the page's scheme changes: the system's setting, or a `data-oc-theme` set on the
 * document element or `el`. Returns the function that stops watching. Draw again in it: `watchColorScheme(() =>
 * view.invalidate())`. Does nothing, and returns a function that does nothing, where there is no window.
 */
export function watchColorScheme(onChange: (scheme: ColorScheme) => void, el?: Element | null): () => void {
  if (typeof matchMedia !== 'function') return () => {}
  const media = matchMedia('(prefers-color-scheme: dark)')
  let last = currentColorScheme(el)
  const check = () => {const scheme = currentColorScheme(el); if (scheme !== last) {last = scheme; onChange(scheme)}}
  media.addEventListener('change', check)
  const root = el ?? (typeof document === 'undefined' ? null : document.documentElement)
  const observer = root && typeof MutationObserver === 'function' ? new MutationObserver(check) : null
  observer?.observe(root!, {attributes: true, attributeFilter: ['data-oc-theme']})
  return () => {media.removeEventListener('change', check); observer?.disconnect()}
}

// ---------------------------------------------------------------------------------------------------------------------
// CSS variables

/** One `--oc-map-*` variable and where it lives in a theme. The nine of the frozen token table come first. */
const VARIABLES: readonly [name: string, get: (t: MapTheme) => string, set: (t: MapTheme, v: string) => void][] = [
  ['--oc-map-bg', t => t.background, (t, v) => {t.background = v}],
  ['--oc-map-ocean', t => t.ocean, (t, v) => {t.ocean = v}],
  ['--oc-map-land', t => t.region.land, (t, v) => {t.region.land = v}],
  ['--oc-map-stroke', t => t.region.stroke.stroke, (t, v) => {t.region.stroke.stroke = v}],
  ['--oc-map-graticule', t => t.graticule.stroke, (t, v) => {t.graticule.stroke = v}],
  ['--oc-map-label', t => t.label.place.fill, (t, v) => {t.label.place.fill = t.label.region.fill = t.label.line.fill = v}],
  ['--oc-map-halo', t => t.label.place.halo, (t, v) => {t.label.place.halo = t.label.region.halo = t.label.line.halo = t.graticule.label.halo = t.scaleBar.text.halo = v}],
  ['--oc-map-selected', t => t.region.selected.stroke, (t, v) => {t.region.selected.stroke = t.point.selected = v}],
  ['--oc-map-hovered', t => t.region.hovered.stroke, (t, v) => {t.region.hovered.stroke = v}],
  // Added in 0.27.0, by the same prefix.
  ['--oc-map-water', t => t.region.water, (t, v) => {t.region.water = v}],
  ['--oc-map-sphere', t => t.sphere.stroke, (t, v) => {t.sphere.stroke = v}],
  ['--oc-map-group', t => t.region.group.stroke, (t, v) => {t.region.group.stroke = v}],
  ['--oc-map-graticule-label', t => t.graticule.label.fill, (t, v) => {t.graticule.label.fill = v}],
  ['--oc-map-scale-text', t => t.scaleBar.text.fill, (t, v) => {t.scaleBar.text.fill = v}],
  ['--oc-map-label-region', t => t.label.region.fill, (t, v) => {t.label.region.fill = v}],
  ['--oc-map-label-line', t => t.label.line.fill, (t, v) => {t.label.line.fill = v}],
  ['--oc-map-point', t => t.point.fill, (t, v) => {t.point.fill = v}],
  ['--oc-map-point-ring', t => t.point.stroke, (t, v) => {t.point.stroke = v}],
  ['--oc-map-point-text', t => t.point.countColor, (t, v) => {t.point.countColor = v}],
  ['--oc-map-river', t => t.line.river.stroke, (t, v) => {t.line.river.stroke = v}],
  ['--oc-map-road', t => t.line.road.stroke, (t, v) => {t.line.road.stroke = v}],
  ['--oc-map-ridge', t => t.line.ridge.stroke, (t, v) => {t.line.ridge.stroke = v}],
  ['--oc-map-route', t => t.route.color, (t, v) => {t.route.color = v}],
  ['--oc-map-footprint', t => t.route.footprint, (t, v) => {t.route.footprint = v}],
  ['--oc-map-scale', t => t.scaleBar.stroke, (t, v) => {t.scaleBar.stroke = v}],
  ['--oc-map-scale-fill', t => t.scaleBar.fill, (t, v) => {t.scaleBar.fill = v}],
]
/** Numbers and fonts, by the same prefix (0.27.0). */
const NUMBERS: readonly [name: string, get: (t: MapTheme) => number, set: (t: MapTheme, v: number) => void][] = [
  ['--oc-map-stroke-width', t => t.region.stroke.width, (t, v) => {t.region.stroke.width = v}],
  ['--oc-map-group-width', t => t.region.group.width, (t, v) => {t.region.group.width = v}],
  ['--oc-map-graticule-width', t => t.graticule.width, (t, v) => {t.graticule.width = v}],
  ['--oc-map-halo-width', t => t.label.place.haloWidth, (t, v) => {t.label.place.haloWidth = t.label.region.haloWidth = t.label.line.haloWidth = v}],
]
const FONTS: readonly [name: string, get: (t: MapTheme) => string, set: (t: MapTheme, v: string) => void][] = [
  ['--oc-map-font-place', t => t.label.place.font, (t, v) => {t.label.place.font = v}],
  ['--oc-map-font-region', t => t.label.region.font, (t, v) => {t.label.region.font = v}],
  ['--oc-map-font-line', t => t.label.line.font, (t, v) => {t.label.line.font = v}],
]
/** The names of the CSS variables a theme reads and writes (`themeFromCss`, `themeToCss`). */
export function mapCssVariables(): string[] {return [...VARIABLES, ...NUMBERS, ...FONTS].map(([name]) => name)}

/** What reads a custom property: a `CSSStyleDeclaration`, or anything with `getPropertyValue`. */
export interface CssReader {getPropertyValue(name: string): string}
/**
 * A theme from the `--oc-map-*` variables an element resolves to (`getComputedStyle`), over `base`: a variable that is not
 * set (or is empty) keeps the base's value. `base` defaults to the library's default theme (`darkScientific`, dark; give
 * `themeFor(preset, currentColorScheme(el))` for another), so one `:root` block with the nine frozen tokens (`--oc-map-bg`, `-ocean`, `-land`, `-stroke`, `-graticule`, `-label`, `-halo`,
 * `-selected`, `-hovered`) makes a complete theme, and the stylesheet is the one source of the colours. Pass the
 * computed style of an element, or any `{getPropertyValue}`.
 */
export function themeFromCss(source: Element | CssReader, base?: MapTheme): MapTheme {
  let reader: CssReader
  if (typeof (source as CssReader).getPropertyValue === 'function') reader = source as CssReader
  else {
    const view = (source as Element).ownerDocument?.defaultView
    if (!view) throw new RangeError('themeFromCss: the element is not in a document')
    reader = view.getComputedStyle(source as Element)
  }
  const out = structuredClone(base ?? DEFAULT_MAP_THEME) as MapTheme
  const read = (name: string) => reader.getPropertyValue(name).trim()
  for (const [name, , set] of VARIABLES) {const v = read(name); if (v) set(out, v)}
  for (const [name, , set] of NUMBERS) {const v = read(name); if (v && Number.isFinite(+v)) set(out, +v)}
  for (const [name, , set] of FONTS) {const v = read(name); if (v) set(out, v)}
  return out
}
/** The `--oc-map-*` declarations of a theme (a name to a value), as `themeFromCss` reads them back. */
export function themeCssVariables(theme: MapTheme): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, get] of VARIABLES) out[name] = get(theme)
  for (const [name, get] of NUMBERS) out[name] = String(get(theme))
  for (const [name, get] of FONTS) out[name] = get(theme)
  return out
}
/** A theme as a CSS rule: `themeToCss(themeFor('parchment', 'dark'), ':root[data-oc-theme=dark]')`. */
export function themeToCss(theme: MapTheme, selector = ':root'): string {
  return `${selector} {\n${Object.entries(themeCssVariables(theme)).map(([name, value]) => `  ${name}: ${value};`).join('\n')}\n}\n`
}

// ---------------------------------------------------------------------------------------------------------------------
// Slices for painters

/**
 * What `drawRegions`, `createRegionPainter` and `drawPlaneRegions` fall back on, from a theme (any part of one) or, where it
 * has nothing, the default. `selectedWidth` and `hoveredWidth` are the theme's own (absolute, pixels) and undefined
 * without one: the painters then draw them as 2.5 and 1.6 times the outline, as before there were themes.
 */
export interface RegionColors {
  land: string
  water: string
  stroke: string
  strokeWidth: number
  fillOpacity: number
  selected: string
  selectedWidth?: number
  hovered?: string
  hoveredWidth?: number
  labelColor: string
  font: string
  /** The halo of region names: only a theme that gives one draws it. */
  halo?: string
  haloWidth: number
}
const DEFAULT = DEFAULT_MAP_THEME
/** The colours of a region painter: the theme's where it has them, the default's (`darkScientific`) elsewhere. */
export function regionColors(theme?: MapThemeSlice | null): RegionColors {
  const r = theme?.region, l = theme?.label?.region
  return {
    land: r?.land ?? DEFAULT.region.land, water: r?.water ?? DEFAULT.region.water,
    stroke: r?.stroke?.stroke ?? DEFAULT.region.stroke.stroke, strokeWidth: r?.stroke?.width ?? DEFAULT.region.stroke.width,
    fillOpacity: r?.fillOpacity ?? DEFAULT.region.fillOpacity,
    selected: r?.selected?.stroke ?? DEFAULT.region.selected.stroke, selectedWidth: r?.selected?.width,
    hovered: r?.hovered?.stroke, hoveredWidth: r?.hovered?.width,
    labelColor: l?.fill ?? DEFAULT.label.region.fill, font: l?.font ?? DEFAULT.label.region.font,
    halo: l?.halo, haloWidth: l?.haloWidth ?? DEFAULT.label.region.haloWidth,
  }
}
/**
 * A `fill` for `RegionStyle`: water by the theme's water, everything else by `color(region)` when it gives one, else the
 * theme's land. Set `neighbours: true` to shade land by id, or `'all'` to shade water as well.
 */
export function regionFill(theme: MapThemeSlice | null | undefined, options: {color?: (region: {id: string; kind?: string}) => string | undefined; neighbours?: boolean | 'all'} = {}): (region: {id: string; kind?: string}) => string {
  const {land, water} = regionColors(theme)
  return region => {
    if (region.kind === 'water') return options.neighbours === 'all' ? shade(water, region.id) : water
    const base = options.color?.(region) ?? land
    return options.neighbours ? shade(base, region.id) : base
  }
}

/**
 * The draw settings of a kind of label from the theme, for `drawMapLabel`, `drawCurvedLabel` and `svgLabelPaint`, which
 * take it as it is: `place`, `region`, `line`, `graticule` (the labels of the graticule) or `scale` (of the scale bar).
 */
export function labelStyle(theme: MapThemeSlice | null | undefined, kind: 'place' | 'region' | 'line' | 'graticule' | 'scale'): LabelTheme {
  const of = (t: MapThemeSlice | null | undefined) => kind === 'graticule' ? t?.graticule?.label : kind === 'scale' ? t?.scaleBar?.text : t?.label?.[kind]
  return {...of(DEFAULT), ...of(theme)} as LabelTheme
}
/** The `CanvasStyle` of `drawVectors`: the sea, the graticule's colour, and whether there is one (a width above 0). */
export function canvasStyleOf(theme?: MapThemeSlice | null): {ocean: string; grid: string; graticule: boolean} {
  return {ocean: theme?.ocean ?? DEFAULT.ocean, grid: theme?.graticule?.stroke ?? DEFAULT.graticule.stroke, graticule: (theme?.graticule?.width ?? DEFAULT.graticule.width) > 0}
}
/** The style `drawPointBubbles` takes. */
export function pointStyleOf(theme?: MapThemeSlice | null) {
  const p = {...DEFAULT.point, ...theme?.point}
  return {radius: p.radius, selectedRadius: p.selectedRadius, clusterRadius: p.clusterRadius, fill: p.fill, stroke: p.stroke, countColor: p.countColor, font: p.font}
}

/** Resolve marker categories once for Canvas, SVG and legend swatches. */
export function pointFill(theme?: MapThemeSlice | null): (kind?: string) => string {
  const kinds = theme?.point?.kinds, fallback = theme?.point?.fill ?? DEFAULT.point.fill
  return kind => kind !== undefined && kinds && Object.hasOwn(kinds, kind) ? kinds[kind] ?? fallback : fallback
}
