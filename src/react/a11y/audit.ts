// 0.49 ui: an accessibility audit of a rendered page, written here rather than taken from axe-core (no dependency, the
// rules the sites need, WCAG 2.2 AA): names of controls, links, images and fields; ARIA roles, references and owned
// children; focusable content hidden from readers; positive tab order; nested controls; target size (2.5.8, 24 px);
// text contrast (1.4.3) with backgrounds composited through the ancestors; the page's language, title, viewport zoom,
// one main landmark and the order of headings. What cannot be decided from the DOM (text over a picture or a canvas)
// is listed as `incomplete`, not as a violation.
//
// The contrast functions are the one implementation of WCAG's relative luminance in the library; the audit uses them,
// and `a11yAuditSource` writes them and the audit as one script for a page that has none of this module (the site kit's
// smoke checks pass it to Playwright's `page.evaluate`). Each function below refers to no other binding of the module
// than these four, so their source text is the script.

/** A colour in sRGB, channels 0–255 and alpha 0–1. */
export interface Rgba {r: number; g: number; b: number; a: number}

/**
 * A CSS colour as computed styles give it: `rgb()`/`rgba()` (commas or spaces, `/ alpha`), `#rgb`, `#rgba`, `#rrggbb`,
 * `#rrggbbaa`, `transparent`, and `color(srgb r g b / a)` (Chromium's form of `color-mix` in sRGB). Null for anything
 * else (a named colour, another colour space).
 */
export function parseColor(text: string): Rgba | null {
  const value = String(text).trim().toLowerCase()
  if (value === 'transparent') return {r: 0, g: 0, b: 0, a: 0}
  if (value[0] === '#') {
    const hex = value.slice(1)
    if (!/^[0-9a-f]+$/.test(hex) || ![3, 4, 6, 8].includes(hex.length)) return null
    const long = hex.length <= 4 ? [...hex].map(c => c + c).join('') : hex
    const n = (i: number) => parseInt(long.slice(i, i + 2), 16)
    return {r: n(0), g: n(2), b: n(4), a: long.length === 8 ? n(6) / 255 : 1}
  }
  const fn = value.match(/^(rgba?|color)\((.*)\)$/)
  if (!fn) return null
  const parts = fn[2].replace(/,/g, ' ').replace('/', ' / ').split(/\s+/).filter(Boolean)
  const slash = parts.indexOf('/')
  const alphaText = slash >= 0 ? parts[slash + 1] : fn[1] !== 'color' && parts.length === 4 ? parts[3] : undefined
  const channels = slash >= 0 ? parts.slice(0, slash) : parts.slice(0, fn[1] === 'color' ? 4 : 3)
  const alpha = alphaText === undefined ? 1 : alphaText.endsWith('%') ? parseFloat(alphaText) / 100 : parseFloat(alphaText)
  if (fn[1] === 'color') {
    if (channels[0] !== 'srgb' || channels.length !== 4) return null
    const v = channels.slice(1).map(c => c.endsWith('%') ? parseFloat(c) / 100 : parseFloat(c))
    if (v.some(x => !Number.isFinite(x))) return null
    return {r: v[0] * 255, g: v[1] * 255, b: v[2] * 255, a: Number.isFinite(alpha) ? alpha : 1}
  }
  if (channels.length !== 3) return null
  const v = channels.map(c => c.endsWith('%') ? parseFloat(c) * 2.55 : parseFloat(c))
  if (v.some(x => !Number.isFinite(x))) return null
  return {r: v[0], g: v[1], b: v[2], a: Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1}
}

/** `top` painted over `bottom` (source-over); the result is opaque when `bottom` is. */
export function compositeColor(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a + bottom.a * (1 - top.a)
  if (a <= 0) return {r: 0, g: 0, b: 0, a: 0}
  const mix = (t: number, b: number) => (t * top.a + b * bottom.a * (1 - top.a)) / a
  return {r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a}
}

/** WCAG 2.2's relative luminance of an opaque sRGB colour (the alpha is ignored), 0 for black to 1 for white. */
export function relativeLuminance(colour: Rgba): number {
  const linear = (channel: number) => {
    const c = Math.min(255, Math.max(0, channel)) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(colour.r) + 0.7152 * linear(colour.g) + 0.0722 * linear(colour.b)
}

/**
 * WCAG's contrast ratio of two colours, 1 to 21. A translucent `foreground` is first painted over `background`; a
 * translucent background over white. Strings are parsed with `parseColor`; NaN when one cannot be.
 */
export function contrastRatio(foreground: Rgba | string, background: Rgba | string): number {
  const fg = typeof foreground === 'string' ? parseColor(foreground) : foreground
  const bgRaw = typeof background === 'string' ? parseColor(background) : background
  if (!fg || !bgRaw) return NaN
  const white = {r: 255, g: 255, b: 255, a: 1}
  const bg = bgRaw.a < 1 ? compositeColor(bgRaw, white) : bgRaw
  const top = fg.a < 1 ? compositeColor(fg, bg) : fg
  const l1 = relativeLuminance(top), l2 = relativeLuminance(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

/** How serious a finding is, as axe-core grades them. */
export type A11yImpact = 'critical' | 'serious' | 'moderate' | 'minor'

export interface A11yFinding {
  /** The rule (`button-name`, `color-contrast`, …; see `A11Y_RULES`). */
  rule: string
  impact: A11yImpact
  /** The WCAG 2.2 success criteria, or 'best-practice'. */
  wcag: readonly string[]
  message: string
  /** A CSS path to the element. */
  selector: string
  /** The start of the element's HTML. */
  html: string
}

export interface A11yReport {
  violations: A11yFinding[]
  /** What the audit could not decide (text over an image, a gradient or a canvas). */
  incomplete: A11yFinding[]
  /** Elements checked by each rule. */
  checked: Record<string, number>
  /** The rules that ran. */
  rules: string[]
}

export interface A11yAuditOptions {
  /** The part of the page to audit (a selector); the page-wide rules run only for the whole document. Default the document. */
  root?: string
  /** Only these rules. */
  rules?: readonly string[]
  /** All but these rules. */
  disable?: readonly string[]
  /** Elements (and what they hold) left out, by selector: a third-party widget, a map's canvas. */
  exclude?: readonly string[]
  /** The smallest target in CSS pixels (WCAG 2.2 2.5.8: 24). */
  minTarget?: number
  /** Contrast required of normal and large text (1.4.3: 4.5 and 3). */
  contrast?: {normal?: number; large?: number}
  /** At most this many findings per rule (the first ones in document order). Default 50. */
  limit?: number
}

/** The rules of `auditA11y`, their WCAG criteria and impact. */
export const A11Y_RULES: Readonly<Record<string, {wcag: readonly string[]; impact: A11yImpact; description: string}>> = {
  'document-title': {wcag: ['2.4.2'], impact: 'serious', description: 'The document has a title.'},
  'html-has-lang': {wcag: ['3.1.1'], impact: 'serious', description: '<html> has a lang attribute.'},
  'meta-viewport': {wcag: ['1.4.4'], impact: 'critical', description: 'The viewport lets the reader zoom (no user-scalable=no, maximum-scale at least 2).'},
  'landmark-one-main': {wcag: ['best-practice'], impact: 'moderate', description: 'The page has one main landmark.'},
  'image-alt': {wcag: ['1.1.1'], impact: 'critical', description: 'Images have alternative text or are marked decorative.'},
  'svg-img-alt': {wcag: ['1.1.1'], impact: 'serious', description: 'An svg with role="img" has a name.'},
  'button-name': {wcag: ['4.1.2'], impact: 'critical', description: 'Buttons have a name.'},
  'link-name': {wcag: ['2.4.4', '4.1.2'], impact: 'serious', description: 'Links have a name.'},
  'label': {wcag: ['4.1.2', '1.3.1'], impact: 'critical', description: 'Form fields have a name.'},
  'dialog-name': {wcag: ['4.1.2'], impact: 'serious', description: 'Dialogs have a name.'},
  'frame-title': {wcag: ['4.1.2'], impact: 'serious', description: 'Frames have a title.'},
  'aria-roles': {wcag: ['4.1.2'], impact: 'critical', description: 'role values are ARIA roles.'},
  'aria-reference': {wcag: ['4.1.2', '1.3.1'], impact: 'serious', description: 'aria-labelledby, aria-describedby, aria-controls, aria-activedescendant and label[for] name elements that exist, once.'},
  'aria-required-children': {wcag: ['1.3.1'], impact: 'critical', description: 'A tablist holds tabs, a radiogroup radios, a listbox options, a menu items.'},
  'aria-required-parent': {wcag: ['1.3.1'], impact: 'critical', description: 'A tab is in a tablist, an option in a listbox, a menu item in a menu, a list item in a list.'},
  'aria-hidden-focus': {wcag: ['4.1.2'], impact: 'serious', description: 'Nothing hidden from readers (aria-hidden) can take the focus.'},
  'nested-interactive': {wcag: ['4.1.2'], impact: 'serious', description: 'No control inside a button, tab, option or link.'},
  'tabindex': {wcag: ['2.4.3'], impact: 'serious', description: 'No positive tabindex.'},
  'target-size': {wcag: ['2.5.8'], impact: 'serious', description: 'Targets are at least 24 × 24 CSS px, or have room round them.'},
  'color-contrast': {wcag: ['1.4.3'], impact: 'serious', description: 'Text has a contrast of 4.5:1 (3:1 when large) with its background.'},
  'heading-order': {wcag: ['best-practice'], impact: 'moderate', description: 'Heading levels go down one at a time.'},
}

/**
 * Audits the page it runs in (`document`) by `A11Y_RULES`. Synchronous; reads layout (bounding boxes, computed styles),
 * so run it after the page has drawn. Elements that are not rendered (display none, `hidden`, `visibility: hidden`) are
 * skipped by every rule.
 */
export function auditA11y(options: A11yAuditOptions = {}): A11yReport {
  const ROLES = new Set(('alert alertdialog application article banner blockquote button caption cell checkbox code columnheader combobox comment complementary contentinfo definition deletion dialog directory document emphasis feed figure form generic grid gridcell group heading img image insertion link list listbox listitem log main mark marquee math menu menubar menuitem menuitemcheckbox menuitemradio meter navigation none note option paragraph presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status strong subscript superscript switch tab table tablist tabpanel term textbox time timer toolbar tooltip tree treegrid treeitem doc-abstract doc-acknowledgments doc-afterword doc-appendix doc-backlink doc-biblioentry doc-bibliography doc-biblioref doc-chapter doc-colophon doc-conclusion doc-cover doc-credit doc-credits doc-dedication doc-endnote doc-endnotes doc-epigraph doc-epilogue doc-errata doc-example doc-footnote doc-foreword doc-glossary doc-glossref doc-index doc-introduction doc-noteref doc-notice doc-pagebreak doc-pagelist doc-part doc-preface doc-prologue doc-pullquote doc-qna doc-subtitle doc-tip doc-toc graphics-document graphics-object graphics-symbol').split(' '))
  const META: Record<string, {wcag: readonly string[]; impact: A11yImpact}> = {
    'document-title': {wcag: ['2.4.2'], impact: 'serious'}, 'html-has-lang': {wcag: ['3.1.1'], impact: 'serious'}, 'meta-viewport': {wcag: ['1.4.4'], impact: 'critical'},
    'landmark-one-main': {wcag: ['best-practice'], impact: 'moderate'}, 'image-alt': {wcag: ['1.1.1'], impact: 'critical'}, 'svg-img-alt': {wcag: ['1.1.1'], impact: 'serious'},
    'button-name': {wcag: ['4.1.2'], impact: 'critical'}, 'link-name': {wcag: ['2.4.4', '4.1.2'], impact: 'serious'}, 'label': {wcag: ['4.1.2', '1.3.1'], impact: 'critical'},
    'dialog-name': {wcag: ['4.1.2'], impact: 'serious'}, 'frame-title': {wcag: ['4.1.2'], impact: 'serious'}, 'aria-roles': {wcag: ['4.1.2'], impact: 'critical'},
    'aria-reference': {wcag: ['4.1.2', '1.3.1'], impact: 'serious'}, 'aria-required-children': {wcag: ['1.3.1'], impact: 'critical'}, 'aria-required-parent': {wcag: ['1.3.1'], impact: 'critical'},
    'aria-hidden-focus': {wcag: ['4.1.2'], impact: 'serious'}, 'nested-interactive': {wcag: ['4.1.2'], impact: 'serious'}, 'tabindex': {wcag: ['2.4.3'], impact: 'serious'},
    'target-size': {wcag: ['2.5.8'], impact: 'serious'}, 'color-contrast': {wcag: ['1.4.3'], impact: 'serious'}, 'heading-order': {wcag: ['best-practice'], impact: 'moderate'},
  }
  const doc = document
  const whole = !options.root
  const root: Element | null = options.root ? doc.querySelector(options.root) : doc.documentElement
  const limit = options.limit ?? 50
  const minTarget = options.minTarget ?? 24
  const normal = options.contrast?.normal ?? 4.5, large = options.contrast?.large ?? 3
  const enabled = (rule: string) => (!options.rules || options.rules.includes(rule)) && !(options.disable ?? []).includes(rule)
  const report: A11yReport = {violations: [], incomplete: [], checked: {}, rules: Object.keys(META).filter(enabled)}
  if (!root) {
    report.violations.push({rule: 'root', impact: 'critical', wcag: [], message: `no element ${options.root}`, selector: String(options.root), html: ''})
    return report
  }
  const excluded = (element: Element) => (options.exclude ?? []).some(selector => {try {return !!element.closest(selector)} catch {return false}})
  const pathOf = (element: Element): string => {
    const parts: string[] = []
    for (let at: Element | null = element; at && at !== doc.documentElement && parts.length < 5; at = at.parentElement) {
      if (at.id && /^[A-Za-z][\w-]*$/.test(at.id)) {parts.unshift('#' + at.id); break}
      const classes = [...at.classList].filter(name => /^[A-Za-z][\w-]*$/.test(name)).slice(0, 2).map(name => '.' + name).join('')
      const parent: Element | null = at.parentElement
      const same = parent ? [...parent.children].filter(child => child.tagName === at!.tagName) : []
      parts.unshift(at.tagName.toLowerCase() + classes + (same.length > 1 ? `:nth-of-type(${same.indexOf(at) + 1})` : ''))
    }
    return parts.join(' > ')
  }
  const counts: Record<string, number> = {}
  const add = (list: 'violations' | 'incomplete', rule: string, element: Element | null, message: string) => {
    const key = list + rule
    counts[key] = (counts[key] ?? 0) + 1
    if (counts[key] > limit) return
    const html = element ? element.outerHTML.replace(/\s+/g, ' ').slice(0, 160) : ''
    report[list].push({rule, impact: META[rule]?.impact ?? 'serious', wcag: META[rule]?.wcag ?? [], message, selector: element ? pathOf(element) : 'document', html})
  }
  const check = (rule: string) => {report.checked[rule] = (report.checked[rule] ?? 0) + 1}
  const styleOf = (element: Element) => getComputedStyle(element)
  /** Rendered: not display none (no boxes), not visibility hidden, not inside `hidden` or `inert`. */
  const rendered = (element: Element) => {
    if (element.closest('[hidden], [inert], template')) return false
    if ((element as HTMLElement).getClientRects().length === 0 && element.tagName !== 'AREA') return false
    return styleOf(element).visibility !== 'hidden'
  }
  const hiddenFromReaders = (element: Element) => !!element.closest('[aria-hidden="true"]')
  const all = [root, ...root.querySelectorAll('*')].filter(element => !excluded(element))
  const live = all.filter(rendered)
  const roleOf = (element: Element) => (element.getAttribute('role') ?? '').trim().split(/\s+/)[0] ?? ''
  const byId = (id: string) => doc.getElementById(id)

  /** Text of an element for its name: aria-label, alt, the text of what readers see, recursively. */
  const textOf = (element: Element, depth = 0): string => {
    if (depth > 30) return ''
    if (element.nodeType !== 1) return ''
    if (element.getAttribute('aria-hidden') === 'true' || (element as HTMLElement).hidden) return ''
    const label = element.getAttribute('aria-label')
    if (label && label.trim()) return label.trim()
    const tag = element.tagName
    if (tag === 'IMG' || (tag === 'INPUT' && (element as HTMLInputElement).type === 'image')) return (element.getAttribute('alt') ?? '').trim()
    if (tag === 'svg' || tag === 'SVG') {
      const title = element.querySelector(':scope > title')
      return title?.textContent?.trim() ?? ''
    }
    if (tag === 'INPUT') {
      const input = element as HTMLInputElement
      return ['button', 'submit', 'reset'].includes(input.type) ? (input.value || (input.type === 'submit' ? 'Submit' : input.type === 'reset' ? 'Reset' : '')).trim() : ''
    }
    if (tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'SCRIPT' || tag === 'STYLE') return ''
    let text = ''
    for (const node of element.childNodes) {
      if (node.nodeType === 3) text += node.textContent
      else if (node.nodeType === 1) {
        const child = node as Element
        if (child.tagName !== 'BR' && styleOf(child).display === 'none') continue
        text += ' ' + textOf(child, depth + 1) + ' '
      }
    }
    return text.replace(/\s+/g, ' ').trim()
  }
  /** The accessible name, as far as the audit needs it. */
  const nameOf = (element: Element): string => {
    const labelledby = element.getAttribute('aria-labelledby')
    if (labelledby) {
      const text = labelledby.split(/\s+/).map(id => byId(id)).filter(Boolean).map(target => {
        const own = target!.getAttribute('aria-label')
        return own && own.trim() ? own.trim() : (target!.textContent ?? '').trim()
      }).join(' ').trim()
      if (text) return text
    }
    const label = element.getAttribute('aria-label')
    if (label && label.trim()) return label.trim()
    const tag = element.tagName
    if (['INPUT', 'SELECT', 'TEXTAREA', 'METER', 'PROGRESS', 'OUTPUT'].includes(tag)) {
      const id = element.id
      const labels = [...(id ? doc.querySelectorAll(`label[for="${CSS.escape(id)}"]`) : []), ...(element.closest('label') ? [element.closest('label')!] : [])]
      const text = labels.map(item => textOf(item)).join(' ').trim()
      if (text) return text
    }
    if (tag === 'IMG' || tag === 'AREA') return (element.getAttribute('alt') ?? '').trim() || (element.getAttribute('title') ?? '').trim()
    if (tag === 'INPUT') {
      const input = element as HTMLInputElement
      if (['button', 'submit', 'reset', 'image'].includes(input.type)) return textOf(element) || (input.getAttribute('title') ?? '').trim()
      return (input.getAttribute('title') ?? '').trim() || (input.getAttribute('placeholder') ?? '').trim()
    }
    if (tag === 'SELECT' || tag === 'TEXTAREA') return (element.getAttribute('title') ?? '').trim() || (element.getAttribute('placeholder') ?? '').trim()
    if (tag === 'FIELDSET') return textOf(element.querySelector(':scope > legend') ?? doc.createElement('i'))
    if (tag === 'DIALOG' || ['dialog', 'alertdialog', 'region', 'group', 'navigation', 'search', 'form', 'listbox', 'tablist', 'radiogroup', 'toolbar', 'menu', 'tree', 'grid', 'table'].includes(roleOf(element))) return (element.getAttribute('title') ?? '').trim()
    return textOf(element) || (element.getAttribute('title') ?? '').trim()
  }

  // ---- The page ----
  if (whole) {
    if (enabled('document-title')) {check('document-title'); if (!doc.title.trim()) add('violations', 'document-title', null, 'the document has no title')}
    if (enabled('html-has-lang')) {check('html-has-lang'); if (!(doc.documentElement.getAttribute('lang') ?? '').trim()) add('violations', 'html-has-lang', doc.documentElement, '<html> has no lang')}
    if (enabled('meta-viewport')) for (const meta of doc.querySelectorAll('meta[name="viewport"]')) {
      check('meta-viewport')
      const content = (meta.getAttribute('content') ?? '').toLowerCase().replace(/\s/g, '')
      const scalable = content.match(/user-scalable=([^,]*)/)?.[1], max = content.match(/maximum-scale=([^,]*)/)?.[1]
      if (scalable === 'no' || scalable === '0') add('violations', 'meta-viewport', meta, 'user-scalable=no stops zoom')
      else if (max !== undefined && parseFloat(max) < 2) add('violations', 'meta-viewport', meta, `maximum-scale=${max} stops zoom past ${max}×`)
    }
    if (enabled('landmark-one-main')) {
      check('landmark-one-main')
      const mains = live.filter(element => element.tagName === 'MAIN' || roleOf(element) === 'main').filter(element => !hiddenFromReaders(element))
      if (mains.length !== 1) add('violations', 'landmark-one-main', mains[1] ?? null, `${mains.length} main landmarks`)
    }
  }

  const interactiveSelector = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [role="button"], [role="link"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [role="option"], [role="menuitem"], [role="slider"], [role="combobox"], [contenteditable]:not([contenteditable="false"])'
  const focusable = (element: Element) => {
    const html = element as HTMLElement
    if (html.tabIndex < 0) return false
    if ((element as HTMLButtonElement).disabled) return false
    return element.matches('a[href], button, input:not([type="hidden"]), select, textarea, summary, iframe, [tabindex], [contenteditable]:not([contenteditable="false"])')
  }

  for (const element of live) {
    const tag = element.tagName, role = roleOf(element)
    const readable = !hiddenFromReaders(element)
    // ---- Names ----
    if (readable && tag === 'IMG' && enabled('image-alt') && role !== 'presentation' && role !== 'none') {
      check('image-alt')
      if (!element.hasAttribute('alt') && !nameOf(element)) add('violations', 'image-alt', element, 'image without alt')
    }
    if (readable && (tag === 'svg' || tag === 'SVG') && role === 'img' && enabled('svg-img-alt')) {
      check('svg-img-alt')
      if (!nameOf(element) && !textOf(element)) add('violations', 'svg-img-alt', element, 'svg role="img" without a name')
    }
    if (readable && (tag === 'BUTTON' || role === 'button') && enabled('button-name')) {
      check('button-name')
      if (!nameOf(element)) add('violations', 'button-name', element, 'button without a name')
    }
    if (readable && ((tag === 'A' && element.hasAttribute('href')) || role === 'link') && enabled('link-name')) {
      check('link-name')
      if (!nameOf(element)) add('violations', 'link-name', element, 'link without a name')
    }
    if (readable && enabled('label') && (tag === 'SELECT' || tag === 'TEXTAREA' || (tag === 'INPUT' && !['hidden', 'button', 'submit', 'reset', 'image'].includes((element as HTMLInputElement).type)))) {
      check('label')
      if (!nameOf(element)) add('violations', 'label', element, `${tag.toLowerCase()}${tag === 'INPUT' ? `[type=${(element as HTMLInputElement).type}]` : ''} without a label`)
    }
    if (readable && enabled('dialog-name') && (role === 'dialog' || role === 'alertdialog' || (tag === 'DIALOG' && (element as HTMLDialogElement).open))) {
      check('dialog-name')
      if (!nameOf(element)) add('violations', 'dialog-name', element, 'dialog without a name')
    }
    if (readable && enabled('frame-title') && (tag === 'IFRAME' || tag === 'FRAME')) {
      check('frame-title')
      if (!(element.getAttribute('title') ?? '').trim() && !nameOf(element)) add('violations', 'frame-title', element, 'frame without a title')
    }
    // ---- ARIA ----
    if (enabled('aria-roles') && element.hasAttribute('role')) {
      check('aria-roles')
      const roles = (element.getAttribute('role') ?? '').trim().split(/\s+/).filter(Boolean)
      if (!roles.length || !ROLES.has(roles[0])) add('violations', 'aria-roles', element, `role="${element.getAttribute('role')}" is not an ARIA role`)
    }
    if (enabled('aria-reference')) {
      for (const attribute of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-activedescendant', 'aria-owns', 'aria-errormessage', 'aria-details']) {
        const value = element.getAttribute(attribute)
        if (!value || !value.trim()) continue
        // A collapsed popup need not be in the page (axe's aria-valid-attr-value).
        if (attribute === 'aria-controls' && element.getAttribute('aria-expanded') === 'false') continue
        check('aria-reference')
        for (const id of value.trim().split(/\s+/)) {
          const found = doc.querySelectorAll(`[id="${CSS.escape(id)}"]`)
          if (found.length === 0) add('violations', 'aria-reference', element, `${attribute}="${id}" names no element`)
          else if (found.length > 1) add('violations', 'aria-reference', element, `${attribute}="${id}" names ${found.length} elements`)
        }
      }
      if (tag === 'LABEL' && element.getAttribute('for')) {
        check('aria-reference')
        const id = element.getAttribute('for')!
        const found = doc.querySelectorAll(`[id="${CSS.escape(id)}"]`)
        if (found.length !== 1) add('violations', 'aria-reference', element, `label for="${id}" names ${found.length} elements`)
      }
    }
    if (enabled('aria-required-children') && readable) {
      const needs: Record<string, string[]> = {tablist: ['tab'], radiogroup: ['radio'], listbox: ['option', 'group'], menu: ['menuitem', 'menuitemcheckbox', 'menuitemradio', 'group'], menubar: ['menuitem', 'menuitemcheckbox', 'menuitemradio', 'group'], tree: ['treeitem', 'group']}
      if (needs[role]) {
        check('aria-required-children')
        const owned = [...element.querySelectorAll('[role]')].filter(child => child.closest('[role="' + role + '"]') === element)
        if (!owned.some(child => needs[role].includes(roleOf(child))) && element.getAttribute('aria-busy') !== 'true') add('violations', 'aria-required-children', element, `role="${role}" holds no ${needs[role][0]}`)
      }
    }
    if (enabled('aria-required-parent') && readable) {
      const parents: Record<string, string[]> = {tab: ['tablist'], option: ['listbox', 'group'], menuitem: ['menu', 'menubar', 'group'], menuitemcheckbox: ['menu', 'menubar', 'group'], menuitemradio: ['menu', 'menubar', 'group'], treeitem: ['tree', 'group'], listitem: ['list', 'directory']}
      if (parents[role]) {
        check('aria-required-parent')
        let ok = false
        for (let at = element.parentElement; at; at = at.parentElement) {
          const up = roleOf(at)
          if (parents[role].includes(up) || (role === 'option' && at.tagName === 'DATALIST') || (role === 'option' && at.tagName === 'SELECT') || (role === 'listitem' && /^(UL|OL|MENU)$/.test(at.tagName))) {ok = true; break}
          if (up && up !== 'none' && up !== 'presentation' && up !== 'generic') break
        }
        if (!ok) add('violations', 'aria-required-parent', element, `role="${role}" outside a ${parents[role][0]}`)
      }
    }
    if (enabled('aria-hidden-focus') && !readable && focusable(element)) {
      check('aria-hidden-focus')
      add('violations', 'aria-hidden-focus', element, 'focusable inside aria-hidden="true"')
    }
    if (enabled('nested-interactive') && readable && element.matches('button, [role="button"], [role="tab"], [role="option"], [role="checkbox"], [role="radio"], [role="switch"], [role="menuitem"], a[href]')) {
      check('nested-interactive')
      const inner = [...element.querySelectorAll(interactiveSelector)].find(child => child !== element && rendered(child) && (focusable(child) || child.matches('a[href], button, input, select, textarea')))
      if (inner) add('violations', 'nested-interactive', element, `${inner.tagName.toLowerCase()} inside ${role || tag.toLowerCase()}`)
    }
    if (enabled('tabindex') && element.hasAttribute('tabindex')) {
      check('tabindex')
      if ((parseInt(element.getAttribute('tabindex') ?? '0', 10) || 0) > 0) add('violations', 'tabindex', element, `tabindex=${element.getAttribute('tabindex')}`)
    }
  }

  // ---- Target size (2.5.8): 24 × 24, or a 24 px circle round its centre that meets no other target ----
  if (enabled('target-size')) {
    const targets = live.filter(element => element.matches(interactiveSelector) && !hiddenFromReaders(element) && !(element as HTMLButtonElement).disabled && (element as HTMLElement).tabIndex >= -1)
      .filter(element => {
        // Inline links in a sentence, and controls the browser draws as they are, are exempt.
        if (element.tagName === 'A' && styleOf(element).display === 'inline') {
          const parent = element.parentElement
          const text = parent ? [...parent.childNodes].some(node => node !== element && node.nodeType === 3 && (node.textContent ?? '').trim()) : false
          if (text) return false
        }
        // A label that holds the control makes the target the label.
        if (element.tagName === 'INPUT' && element.closest('label')) return false
        // Visually hidden (a 1 px clipped file input behind its button): no pointer reaches it; `label` still names it.
        const own = element.getBoundingClientRect()
        if (own.width <= 1 && own.height <= 1) return false
        // An option of a listbox is reached with the arrow keys of the field that owns it; a target of its own still.
        return true
      })
    const boxes = targets.map(element => {
      let target: Element = element.tagName === 'INPUT' && element.closest('label') ? element.closest('label')! : element
      // A stretched link (an `::after` laid over its positioned container: `EntryCard`) is as large as the container.
      const after = getComputedStyle(element, '::after')
      if (after.content && after.content !== 'none' && after.content !== 'normal' && after.position === 'absolute' && (element as HTMLElement).offsetParent) target = (element as HTMLElement).offsetParent!
      return {element, box: target.getBoundingClientRect()}
    })
    for (const {element, box} of boxes) {
      check('target-size')
      if (box.width >= minTarget - 0.01 && box.height >= minTarget - 0.01) continue
      if (box.width === 0 || box.height === 0) continue
      // The spacing exception: a circle of diameter `minTarget` on the centre of this target meets no other target's box,
      // and no other target's circle (both undersized) meets this one's.
      const cx = box.left + box.width / 2, cy = box.top + box.height / 2, r = minTarget / 2
      const clash = boxes.some(other => {
        if (other.element === element || other.element.contains(element) || element.contains(other.element)) return false
        const b = other.box
        const dx = Math.max(b.left - cx, 0, cx - b.right), dy = Math.max(b.top - cy, 0, cy - b.bottom)
        if (dx * dx + dy * dy < r * r) return true
        if (b.width < minTarget || b.height < minTarget) {
          const ox = b.left + b.width / 2, oy = b.top + b.height / 2
          return Math.hypot(ox - cx, oy - cy) < minTarget
        }
        return false
      })
      if (clash) add('violations', 'target-size', element, `${Math.round(box.width)}×${Math.round(box.height)} px, under ${minTarget} px with another target within reach`)
    }
  }

  // ---- Contrast (1.4.3) ----
  if (enabled('color-contrast')) {
    const canvasColour = (() => {
      const probe = doc.createElement('div')
      probe.style.cssText = 'position:absolute;width:0;height:0;background-color:Canvas;color:CanvasText'
      ;(doc.body ?? doc.documentElement).append(probe)
      const colour = parseColor(getComputedStyle(probe).backgroundColor) ?? {r: 255, g: 255, b: 255, a: 1}
      probe.remove()
      return {...colour, a: 1}
    })()
    const backgroundOf = (element: Element): {colour: Rgba; unsure?: string} => {
      const layers: Rgba[] = []
      for (let at: Element | null = element; at; at = at.parentElement) {
        const style = styleOf(at)
        if (style.backgroundImage && style.backgroundImage !== 'none') return {colour: canvasColour, unsure: 'background image or gradient'}
        const colour = parseColor(style.backgroundColor)
        if (!colour) return {colour: canvasColour, unsure: `background ${style.backgroundColor}`}
        if (colour.a > 0) layers.push(colour)
        if (colour.a >= 1) break
        // Positioned over something that is not its ancestor (a panel over a map): what is under it is unknown when
        // nothing opaque is found before the positioned ancestor.
        if ((style.position === 'absolute' || style.position === 'fixed') && at !== element) {
          const under = layers.reduceRight<Rgba>((bottom, top) => compositeColor(top, bottom), {r: 0, g: 0, b: 0, a: 0})
          if (under.a < 1) return {colour: canvasColour, unsure: 'translucent panel over content that is not its parent'}
        }
        if (at.tagName === 'CANVAS' || at.tagName === 'VIDEO' || at.tagName === 'IMG') return {colour: canvasColour, unsure: 'over ' + at.tagName.toLowerCase()}
      }
      let bottom = canvasColour
      for (let i = layers.length - 1; i >= 0; i--) bottom = compositeColor(layers[i], bottom)
      return {colour: {...bottom, a: 1}}
    }
    for (const element of live) {
      const own = [...element.childNodes].some(node => node.nodeType === 3 && (node.textContent ?? '').trim())
      if (!own) continue
      const tag = element.tagName
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TITLE', 'OPTION', 'OPTGROUP', 'TEMPLATE'].includes(tag)) continue
      if (element.closest('svg')) continue
      const box = (element as HTMLElement).getBoundingClientRect()
      if (box.width <= 1 || box.height <= 1) continue // clipped text for readers only
      const style = styleOf(element)
      // Disabled controls and their labels are exempt.
      if (element.closest('[disabled], [aria-disabled="true"]') || (element.closest('label') && (element.closest('label')!.querySelector(':disabled')))) continue
      let opacity = 1
      for (let at: Element | null = element; at; at = at.parentElement) opacity *= parseFloat(styleOf(at).opacity) || (styleOf(at).opacity === '0' ? 0 : 1)
      if (opacity < 0.1) continue
      check('color-contrast')
      const fgRaw = parseColor(style.color)
      if (!fgRaw) {add('incomplete', 'color-contrast', element, `colour ${style.color} not read`); continue}
      const {colour: bg, unsure} = backgroundOf(element)
      const fg = {...fgRaw, a: fgRaw.a * opacity}
      const ratio = contrastRatio(fg, bg)
      const size = parseFloat(style.fontSize), weight = parseInt(style.fontWeight, 10) || 400
      const big = size >= 24 || (size >= 18.66 && weight >= 700)
      const need = big ? large : normal
      if (ratio + 1e-6 >= need) continue
      const text = `${ratio.toFixed(2)}:1 < ${need}:1 (${style.color} on rgb(${Math.round(bg.r)} ${Math.round(bg.g)} ${Math.round(bg.b)}), ${size}px${weight >= 700 ? ' bold' : ''})`
      if (unsure) add('incomplete', 'color-contrast', element, `${text}; ${unsure}`)
      else add('violations', 'color-contrast', element, text)
    }
  }

  // ---- Headings ----
  if (enabled('heading-order')) {
    let last = 0
    for (const element of live) {
      const level = /^H[1-6]$/.test(element.tagName) ? Number(element.tagName[1]) : roleOf(element) === 'heading' ? Number(element.getAttribute('aria-level') ?? 2) : 0
      if (!level || hiddenFromReaders(element)) continue
      check('heading-order')
      if (last && level > last + 1) add('violations', 'heading-order', element, `h${level} after h${last}`)
      last = level
    }
  }
  return report
}

/**
 * The audit as a script for a page that does not have this module: an expression whose value is the report. For
 * Playwright, `page.evaluate(a11yAuditSource(options))`; CDP evaluation is not subject to the page's CSP.
 */
export function a11yAuditSource(options: A11yAuditOptions = {}): string {
  return `(() => {\n${parseColor}\n${compositeColor}\n${relativeLuminance}\n${contrastRatio}\nreturn (${auditA11y})(${JSON.stringify(options)})\n})()`
}
