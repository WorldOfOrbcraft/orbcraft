// The `--oc-map-*` tokens of the presets and of `src/styles/themes/*.css` (0.27.0): one set of values, the presets'.
// Usage: bun tools/themes-css.ts            prints the nine frozen map tokens of every preset, light and dark
//        bun tools/themes-css.ts --check    compares them with src/styles/themes/*.css (exit 1 and a list when they differ)
//        bun tools/themes-css.ts --write    writes the presets' values into those stylesheets, in place (the first block of a file is light, the others dark)
// The presets (`themeFor`) are the source; a stylesheet that differs is written again from `themeToCss`.
import {existsSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {THEME_PRESETS, themeCssVariables, themeFor, type ColorScheme, type ThemePreset} from '../src/overlays/theme'

/** The nine tokens of the frozen table. */
export const FROZEN_TOKENS = ['bg', 'ocean', 'land', 'stroke', 'graticule', 'label', 'halo', 'selected', 'hovered'].map(name => `--oc-map-${name}`)
export const cssFile = (preset: ThemePreset) => preset.replace(/[A-Z]/g, c => '-' + c.toLowerCase()) + '.css'

/** A colour as `#rrggbbaa` (`#rrggbb` when opaque), from hex, `rgb(r g b / a)` or `rgba(r, g, b, a)`; other text as it is. */
export function normalColor(text: string): string {
  const t = text.trim().toLowerCase()
  let r: number, g: number, b: number, a = 1
  const hex = /^#([0-9a-f]{3,8})$/.exec(t)
  if (hex) {
    let h = hex[1]
    if (h.length === 3 || h.length === 4) h = h.replace(/./g, '$&$&')
    if (h.length !== 6 && h.length !== 8) return t
    r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16); if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255
  } else {
    const fn = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[/,]\s*([\d.]+%?))?\s*\)$/.exec(t)
    if (!fn) return t
    r = +fn[1]; g = +fn[2]; b = +fn[3]; if (fn[4] !== undefined) a = fn[4].endsWith('%') ? parseFloat(fn[4]) / 100 : +fn[4]
  }
  const hexOf = (v: number) => Math.round(v).toString(16).padStart(2, '0')
  return `#${hexOf(r)}${hexOf(g)}${hexOf(b)}${a < 0.995 ? hexOf(a * 255) : ''}`
}

/** The token values of each block of a theme stylesheet that sets `--oc-map-bg`, in order: light, then dark (twice: the media query and the forced one). */
export function stylesheetTokens(css: string): Record<string, string>[] {
  const blocks: Record<string, string>[] = []
  for (const block of css.split('{').slice(1)) {
    const body = block.split('}')[0], tokens: Record<string, string> = {}
    for (const name of FROZEN_TOKENS) {
      const found = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(body)
      if (found) tokens[name] = normalColor(found[1])
    }
    if (tokens['--oc-map-bg']) blocks.push(tokens)
  }
  return blocks
}

/** What the presets say for each scheme. */
export function presetTokens(preset: ThemePreset, scheme: ColorScheme): Record<string, string> {
  const vars = themeCssVariables(themeFor(preset, scheme)), out: Record<string, string> = {}
  for (const name of FROZEN_TOKENS) out[name] = normalColor(vars[name])
  return out
}

/** The differences between the presets and the stylesheets in a folder: `preset scheme token: stylesheet value, preset value`. */
export function differences(folder: string): string[] {
  const out: string[] = []
  for (const preset of THEME_PRESETS) {
    const file = join(folder, cssFile(preset))
    if (!existsSync(file)) continue
    const blocks = stylesheetTokens(readFileSync(file, 'utf8'))
    blocks.forEach((tokens, k) => {
      const scheme: ColorScheme = k === 0 ? 'light' : 'dark', want = presetTokens(preset, scheme)
      for (const name of FROZEN_TOKENS) if (tokens[name] !== want[name]) out.push(`${preset} ${scheme} ${name}: ${tokens[name]}, preset ${want[name]}`)
    })
  }
  return out
}

/** The stylesheet with the nine map tokens of each block set to the preset's (other lines as they are). */
export function withPresetTokens(preset: ThemePreset, css: string): string {
  let scheme: ColorScheme = 'light', seen = 0
  return css.split('\n').map(line => {
    const name = /^\s*(--oc-map-[a-z]+)\s*:/.exec(line)?.[1]
    if (!name || !FROZEN_TOKENS.includes(name)) return line
    if (name === '--oc-map-bg') scheme = seen++ === 0 ? 'light' : 'dark'
    return line.replace(/:[^\r]*/, `: ${presetTokens(preset, scheme)[name]};`)
  }).join('\n')
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../', import.meta.url)), folder = join(root, 'src/styles/themes')
  if (process.argv.includes('--write')) {
    for (const preset of THEME_PRESETS) {
      const file = join(folder, cssFile(preset))
      if (existsSync(file)) writeFileSync(file, withPresetTokens(preset, readFileSync(file, 'utf8')))
    }
    console.log('themes-css: stylesheets written from the presets')
  } else if (process.argv.includes('--check')) {
    const found = differences(folder)
    if (found.length) {console.error(found.join('\n')); process.exit(1)}
    console.log('themes-css: the stylesheets carry the presets\' map tokens')
  } else {
    for (const preset of THEME_PRESETS) for (const scheme of ['light', 'dark'] as const) {
      console.log(`/* ${preset} ${scheme} */`)
      for (const [name, value] of Object.entries(presetTokens(preset, scheme))) console.log(`  ${name}: ${value};`)
    }
  }
}
