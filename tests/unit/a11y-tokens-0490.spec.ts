import {expect, test} from 'bun:test'
import {readFileSync, readdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {contrastRatio} from '../../src/react/a11y/audit'

// 0.49 ui: the colour tokens meet WCAG 2.2 AA in each set: the default light and dark sets of tokens.css and the light
// and dark sets of every preset of styles/themes (each preset's set laid over the default one). Text 4.5:1 (1.4.3),
// the borders of fields and buttons and the focus ring 3:1 (1.4.11, 2.4.13's contrast part). Reads the CSS as written.
const styles = fileURLToPath(new URL('../../src/styles/', import.meta.url))
const read = (path: string) => readFileSync(styles + path, 'utf8')

/** The `--oc-*` declarations of the first rule whose selector list contains `selector`. */
export function tokensOf(css: string, selector: string): Record<string, string> {
  const at = css.indexOf(selector)
  if (at < 0) throw Error(`no ${selector}`)
  const open = css.indexOf('{', at), close = css.indexOf('}', open)
  const tokens: Record<string, string> = {}
  for (const [, name, value] of css.slice(open + 1, close).matchAll(/(--oc-[\w-]+)\s*:\s*([^;]+);/g)) tokens[name] = value.trim()
  return tokens
}

const base = read('tokens.css')
export const TOKEN_SETS: Record<string, Record<string, string>> = {
  'default light': tokensOf(base, ':where(:root, [data-oc-theme="light"])'),
  'default dark': tokensOf(base, ':where([data-oc-theme="dark"])'),
}
for (const file of readdirSync(styles + 'themes').filter(name => name.endsWith('.css'))) {
  const preset = file.slice(0, -4), css = read('themes/' + file)
  TOKEN_SETS[`${preset} light`] = {...TOKEN_SETS['default light'], ...tokensOf(css, `[data-oc-preset="${preset}"] [data-oc-theme="light"]`)}
  TOKEN_SETS[`${preset} dark`] = {...TOKEN_SETS['default dark'], ...tokensOf(css, `[data-oc-preset="${preset}"] [data-oc-theme="dark"]`)}
}

/** [foreground, background, minimum, what for]. */
export const PAIRS: readonly [string, string, number, string][] = [
  ['--oc-text', '--oc-bg', 4.5, 'text'], ['--oc-text', '--oc-surface', 4.5, 'text'], ['--oc-text', '--oc-surface-raised', 4.5, 'text'],
  ['--oc-muted', '--oc-bg', 4.5, 'secondary text'], ['--oc-muted', '--oc-surface', 4.5, 'secondary text'], ['--oc-muted', '--oc-surface-raised', 4.5, 'secondary text'],
  ['--oc-accent', '--oc-surface', 4.5, 'links'], ['--oc-accent', '--oc-bg', 4.5, 'links'], ['--oc-accent-text', '--oc-accent', 4.5, 'pressed buttons'],
  ['--oc-danger', '--oc-surface', 4.5, 'error text'], ['--oc-warn', '--oc-surface', 4.5, 'badge text'], ['--oc-ok', '--oc-surface', 3, 'state marks'],
  ['--oc-illustrative', '--oc-surface', 4.5, 'badge text'], ['--oc-unverified', '--oc-surface', 4.5, 'badge text'],
  ['--oc-focus', '--oc-bg', 3, 'focus ring'], ['--oc-focus', '--oc-surface', 3, 'focus ring'], ['--oc-focus', '--oc-surface-raised', 3, 'focus ring'],
  // 0.49: --oc-line-strong is the border that identifies a field; --oc-line (panels, buttons with words) is not held to 3:1.
  ['--oc-line-strong', '--oc-surface', 3, 'field borders'], ['--oc-line-strong', '--oc-surface-raised', 3, 'field borders'], ['--oc-line-strong', '--oc-bg', 3, 'field borders'],
]

test('every token set meets WCAG 2.2 AA for text, borders of controls and the focus ring', () => {
  const failures: string[] = []
  for (const [name, tokens] of Object.entries(TOKEN_SETS)) for (const [fg, bg, min, use] of PAIRS) {
    if (!tokens[fg] || !tokens[bg]) {failures.push(`${name}: ${fg} or ${bg} missing`); continue}
    const ratio = contrastRatio(tokens[fg], tokens[bg])
    if (!(ratio >= min)) failures.push(`${name}: ${fg} ${tokens[fg]} on ${bg} ${tokens[bg]} = ${ratio.toFixed(2)} < ${min} (${use})`)
  }
  expect(failures).toEqual([])
  expect(Object.keys(TOKEN_SETS).length).toBe(12)
})
