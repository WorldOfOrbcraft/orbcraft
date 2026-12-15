# Style foundation and components without inline looks (0.27.0, lib-styles)

The user (2026-12-15): presets and display components, front-end styles — what several sites share goes into the main
library, what is one work's own stays with its site. The 28 sites each wrote a `:root` of tokens (same roles, other names),
a page base (focus, reduced motion, print: in a handful of them) and `!important` rules against the inline styles of the
library's components. This line gives the library one token set, one base, a default look for its components, five general
presets, and removes the visual inline styles of the components.

Nothing here is required: the library's JavaScript never imports a style sheet, and a site that imports none gets the same
JavaScript as before and components that still work (laid out, readable, only unstyled). `tests/unit/styles-0270.spec.ts`
bundles a site with and without every sheet and compares the JavaScript.

## Files

```ts
import '@dajiaohuang/orbcraft/styles/tokens.css'          // --oc-* custom properties, light and dark
import '@dajiaohuang/orbcraft/styles/base.css'            // page colour and type, focus ring, sr-only, skip link, reduced motion, contrast, print
import '@dajiaohuang/orbcraft/styles/components.css'      // the look of ./react/content, ./react/model, ./react/popup, ./react/ui
import '@dajiaohuang/orbcraft/styles/themes/parchment.css' // optional presets (below); any of the five
import './style.css'                                       // the site's own rules, last
```

- `package.json`: `exports["./styles/*"]` is `./dist/styles/*` (a folder of files, not a module), and `sideEffects` is
  `["*.css"]` — the JavaScript is still tree-shaken, the style sheets are kept when a site imports them.
- The build (`vite.config.ts`, the `orbcraft-styles` plugin) copies `src/styles/**/*.css` to `dist/styles/` unchanged.
  The files are plain, unminified, commented CSS; a site's bundler minifies and merges them into its entry CSS.
- `tokens.css` and a preset load in any order and with any other file: every file begins with the same
  `@layer oc.tokens, oc.base, oc.components;`, which fixes the order of the layers for good.

## `@layer`: the site wins without `!important`

The library's rules are in the layers `oc.tokens`, `oc.base` and `oc.components`, in that order. CSS that is in no layer —
every ordinary stylesheet of a site — beats every layered rule whatever its selector or the order of the files. So:

```css
/* style.css of a site */
:root { --oc-accent: #8a3b2a; --oc-radius: 3px; }            /* tokens: wins over the defaults and over a preset */
.oc-ledger-card { border-color: var(--oc-accent); }          /* a rule: wins over components.css, no !important */
.hits .oc-facet-option { display: inline-flex; }             /* one selector is enough */
```

What is not covered: a declaration the site makes `!important` itself, and a declaration inside the site's own layer that
the site orders before the library's (declare `@layer oc.tokens, oc.base, oc.components, site;` to put yours last).
Inline `style=""` of a component was the reason for `!important`; the components keep only layout and data inline now
(below), so nothing of it is left to beat.

Zero-specificity selectors (`:where`) carry the tokens and the element rules of `base.css`, so even two layered files
cannot fight each other by selector weight.

## Light, dark and forced

`tokens.css` is light; `@media (prefers-color-scheme: dark)` switches to dark. Force either with an attribute on `<html>` —
or on any element, for the subtree it holds:

```html
<html data-oc-theme="dark">                       <!-- always dark -->
<aside data-oc-theme="light">…</aside>            <!-- a light part of a dark page -->
```

A site that keeps one set for everybody (a dark-only work) sets the attribute and nothing else; a site that has a
switch writes `document.documentElement.dataset.ocTheme = 'light' | 'dark'` (remove it to follow the system).
`color-scheme` follows, so form controls and scrollbars match.

## The token table (frozen for 0.27.0)

Colour (a light and a dark value each; neutral defaults, every pair checked for contrast in
`tests/unit/styles-0270.spec.ts`: text 7:1, muted text and the five status colours 4.5:1 on the surface):

| Token | Role |
|---|---|
| `--oc-bg` | page background |
| `--oc-surface` | panels, cards, inputs |
| `--oc-surface-raised` | a panel on a panel; popups and things that float |
| `--oc-line` | borders that must be seen (buttons, inputs) |
| `--oc-line-subtle` | separators, card edges |
| `--oc-text`, `--oc-muted` | body text, secondary text |
| `--oc-accent`, `--oc-accent-text` | the accent, and text on it |
| `--oc-danger`, `--oc-warn`, `--oc-ok` | status colours (text-grade) |
| `--oc-illustrative` | material that is illustrative (not data, not canon): `Badge tone="illustrative"` |
| `--oc-unverified` | material not yet checked: `Badge tone="unverified"`, the placement basis `unverified` |
| `--oc-focus` | the focus ring |

Type: `--oc-font-sans` (the body and chrome face), `--oc-font-serif`, `--oc-font-mono`, `--oc-font-size` (`1rem`),
`--oc-line-height` (`1.5`). Shape and space: `--oc-radius` (`8px`), `--oc-radius-small` (`4px`), `--oc-shadow`,
`--oc-space-1` … `--oc-space-4` (`.25rem`, `.5rem`, `.75rem`, `1rem`), `--oc-tap` (`44px`, the smallest touch target; set `32px`
for a dense tool). Safe areas: `--oc-safe-top`, `-right`, `-bottom`, `-left` (`env(safe-area-inset-*, 0px)`).

Map (what the map renderers read — `themeFromCss` of the map-themes line — and CSS-drawn maps use directly):
`--oc-map-bg`, `-ocean`, `-land`, `-stroke`, `-graticule`, `-label`, `-halo`, `-selected`, `-hovered`.

Component variables (not part of the frozen set; each is read with a fallback and is set where you want it — on `:root`
for all, on a class for one place):

| Variable | Read by | Default |
|---|---|---|
| `--oc-ledger-border`, `-track`, `-range`, `-value`, `-card-min`, `-bar-width` | `EventLedger` | card border `--oc-line-subtle`; bar track grey, range and value `--oc-danger`; cards at least 300px; bar 80px |
| `--oc-axis-band`, `-band-stroke`, `-band-text`, `-marker`, `-selected`, `-cursor`, `-line`, `-text` | `TimeAxis` | `--oc-line-subtle`, `--oc-line`, `--oc-text`, `--oc-accent`, `--oc-text`, `--oc-warn`, `--oc-muted`, `--oc-muted` |
| `--oc-nesting-fill-0` … `-4`, `--oc-nesting-text` | `NestingDiagram` | 5 % … 29 % of `--oc-text` in `--oc-surface`; `--oc-text` |
| `--oc-dispersal-route` | `DispersalLegend` | `#f2b05e` (what `drawDispersals` draws with) |
| `--oc-badge-color` | `Badge` (set by `data-tone`) | by tone |

The `--oc-axis-*` and `--oc-ledger-*` names are the ones 0.26 had; their defaults now refer to the semantic tokens, so a site
that set the tokens gets a matching axis and ledger without setting these. The defaults are read where used
(`var(--oc-axis-line, var(--oc-muted, …))`), not copied on `:root`, so a preset on a part of a page changes the axis in it.

## Presets: `styles/themes/*.css`

Five general styles — they override tokens only and name no work: `parchment` (warm paper and ink), `dark-scientific` (cool,
dim, quiet), `dark-terrain` (moss, soil, water), `star-chart` (ink-blue night, fine grid), `print` (black on white, thin
rules). Each has a light and a dark set (the `print` preset is the plain, high-contrast one in both). Load the ones the
site uses (they can all be loaded), and choose with an attribute on the element they style:

```html
<html data-oc-preset="parchment">                 <!-- light or dark by the system -->
<html data-oc-preset="star-chart" data-oc-theme="dark">
<section data-oc-preset="print" data-oc-theme="light">  <!-- put the two attributes on the same element -->
```

A preset sets the colours, the map colours and, for `parchment`, `dark-terrain` and `print`, a serif `--oc-font-sans`, and
the radius. A site's own `:root { --oc-… }` still wins over it. The presets are starting points for a site's own work
(its colours are the site's, an IP's identity stays in the site): `data-oc-preset="parchment"` plus a `:root` with the
site's accent is the whole of a themed site.

## `base.css`

- the page: `body` takes `--oc-bg`, `--oc-text`, `--oc-font-sans`, size and line height, and keeps clear of the safe
  areas (padding by `--oc-safe-*`, which is `0` unless the page asks for `viewport-fit=cover`); links take `--oc-accent`.
- focus: one ring (`2px solid var(--oc-focus)`) for what a keyboard reaches, shown for keyboard focus only.
- `.oc-sr-only` (and `.oc-sr-only-focusable`): text for screen readers. The components do not depend on it (they use the
  inline `SR_ONLY` of `./react/model`, so sight-hidden labels stay hidden without any sheet).
- `.oc-skip-link`: first in the tab order, off screen until focused: `<a class="oc-skip-link" href="#main">…</a>`.
- `prefers-reduced-motion: reduce`: durations 0.01 ms, one iteration, no smooth scrolling — on `:where(*)`, so a site's own
  rule (which has more specificity and is not in a layer) keeps an animation it wants.
- `prefers-contrast: more`: `--oc-line` and `--oc-muted` take the text colour; links are underlined.
- `print`: light tokens whatever the screen showed, no shadows, `.oc-skip-link` and `.oc-no-print` hidden.

## The components

### What stays inline

Only what layout or data needs: the caller's own `style`, the sight-hidden clip (`SR_ONLY`), the offsets of a measure bar
(`left`, `width`: data), the size of a `Skeleton`, `max-width: 100%; height: auto` of a `NestingDiagram`, and the
`display`/`touch-action` of a `TimeAxis` (its interaction). `tests/unit/styles-components-0270.spec.ts` lists them and
fails on any other. SVG paints (`TimeAxis`, `NestingDiagram`) are presentation attributes with `var(--oc-…, fallback)`:
a site's CSS rule beats an attribute without `!important`, and the fallback keeps them visible with no sheet at all.

Every component writes `oc-*` classes and `data-*` attributes; `components.css` is the default look for each of them
(`.oc-ledger-*`, `.oc-claim-badge`, `.oc-evidence`, `.oc-dispersal-legend`, `.oc-relations`, `.oc-names`, `.oc-datings`,
`.oc-facet-*`, `.oc-name-card*`, `.oc-placement*`, `.oc-verification`, `.oc-locator*`, `.oc-time`, `.oc-eras`, `.oc-nesting*`,
`.oc-axis*`, `.oc-popup`, `.oc-badge`, `.oc-state`, `.oc-skeleton`). A unit test checks that every class the components
write is styled there or is a named hook for sites. Touch targets: the ledger's buttons and select, the title button, a
facet option, an era button and a state's action are at least `--oc-tap` (44 px) tall.

### New variants

- **`NameCard`** (warhammer-atlas, paradox-atlas):
  - `compact`: for a list or a side panel — `data-compact`, tighter spacing, the terms ("Names", "Placed", …) stay for
    screen readers and leave the sight, the verification and placement marks are glyph only.
  - `hideTitle`: no heading is drawn (the page shows the name); the card is named by `aria-label`. Wins over `subtitle`.
  - `subtitle`: a node after the name **inside the heading**, so it is in the heading line and in the accessible name;
    `subtitleLanguage`: the entity's name in that language as the subtitle (with its own `lang`), when it differs from the
    shown name. `<NameCard entity={e} language="en" subtitleLanguage="zh" />` → "Wales 威尔士".
- **`EventLedger`** (evo-neon, scp-atlas): `controls={false}` leaves the built-in controls out (state comes from `sort`,
  `comparison`, `view`, `pickedKinds`); `renderControls(context)` draws the host's own and gets `state`, `change`,
  `comparisons`, `kinds`, `labels`, `language` and `defaults` (the built-in controls as an element, to wrap or extend).
  `renderControls` wins over `controls`. Exported type: `EventLedgerControls`.
- **`MapPopup`**: carries `oc-popup` (your `className` follows); `data-placement` was there already.
- **`NestingDiagram`** (glorantha-atlas): `bandShape` also takes a function `cell => 'vault' | 'bowl' | 'box' | undefined`, so
  a parent can be drawn as a dome itself — the sky as the root with the world inside it:
  `bandShape={cell => cell.node.id === 'sky' ? 'vault' : cell.side === 'below' ? 'bowl' : undefined}`. `'dome'` is as in 0.25.
  A vault that holds cells keeps its label high under the curve; give the layout a `header` or padding so children stay
  clear of the corners. Exported type: `BandShape`.

### `./react/ui`: Badge, StateMessage, Skeleton

```tsx
import {Badge, StateMessage, Skeleton, claimBadgeTone} from '@dajiaohuang/orbcraft/react/ui'
<Badge tone="illustrative" />                       // "Illustrative" / 「示意」; tones: illustrative, unverified, provisional, estimate
<Badge tone={claimBadgeTone(claim)}>{claim.confidence}</Badge>
<StateMessage kind="loading"><Skeleton lines={3} /></StateMessage>   // role=status, aria-busy
<StateMessage kind="error" action={<button onClick={retry}>Retry</button>} />   // role=alert
<StateMessage kind="empty" language="zh" />
```

The words of a `Badge` and a `StateMessage` without children are in English and Chinese (`badgeLabels`, `stateLabels`;
the first two tones are the content model's own `CLAIM_NATURE_LABELS` and `NAME_VERIFICATION_LABELS`); a site that words
them differently passes children. Colour is never the only signal. `Skeleton` pulses only when
`prefers-reduced-motion` is not `reduce`.

## Behaviour changes (what to switch when a site depends on the old behaviour)

| Before (0.26) | Now | If you need the old |
|---|---|---|
| Components carried colour, border, padding and margin as inline styles | Those are classes in `components.css`; without it they are unstyled | import `styles/components.css` (and `tokens.css`); the look is close, not byte for byte |
| `EvidenceList`/`NameCard`/… `style` merged over inline defaults (`PlacementLegend`: over a list reset) | `style` is passed through alone | put the reset in your CSS (`.oc-placement-legend { list-style: none }` is in `components.css`) |
| `TimeAxis` colours were dark-theme constants (`#c8d3db` text, `#3b4c5a` bands) | semantic tokens with neutral fallbacks; the svg has class `oc-axis` | set `--oc-axis-*` to the old values |
| `NestingDiagram` fills were literal greys and `textColor` `#111` | `var(--oc-nesting-fill-N, grey)` and `var(--oc-nesting-text, #111)` (tints of the surface and text tokens with the sheet) | pass `fill` and `textColor` |
| `DispersalLegend` default `color` `#f2b05e` | `var(--oc-dispersal-route, #f2b05e)` | set the variable, or pass `color` |
| `NameCard` heading and lists had inline `margin: 0` | classes `oc-name-card-title`, `-list`, `-term`, `-type` (margin 0 in the sheet) | — |
| class lists such as `oc-ledger ` ended in a space when no `className` was given | joined without empty parts (`cx`) | — |

## Migrating a site's CSS

1. Import `tokens.css`, `base.css`, `components.css` (and a preset, if one fits) in `main.tsx`, before the site's own
   stylesheet. Add `data-oc-preset` / `data-oc-theme` to `index.html` if used.
2. Map the site's tokens onto the table above (`--bg` → `--oc-bg`, `--panel` → `--oc-surface`, `--fg`/`--ink`/`--text` →
   `--oc-text`, `--muted`, `--accent`/`--gold`/`--sand` → `--oc-accent`, `--line`/`--border` → `--oc-line`, serif →
   `--oc-font-serif`); keep the site's values in one `:root` block of `--oc-*` (and its dark block). Delete the site's
   own `color-scheme`, `:focus-visible`, `.sr-only`, skip link, `prefers-reduced-motion` and print rules that `base.css` has.
3. Delete every `!important` and every `.oc-*` rule that only restyled a component to its default look (the table below);
   look at the page in light and dark; keep what is the work's own look.
4. Replace the site's own copies of `Badge` (`.claim.illustrative`, `.badge.fiction`, …), loading/empty/error classes and
   skeletons with `./react/ui`.
5. Stay inside the IP boundary: copyright and source notices, faction colours, lettering and decoration stay in the site.

### What each site's `oc-*` override becomes (from the 0.27 style inventory, §4.2)

| Site | Override in the site | Now |
|---|---|---|
| arda | `.oc-evidence`, `.oc-datings(-calendars)`, `.oc-relations`, `.oc-dispersal-legend` with `!important`; four `--oc-axis-*` | default look; delete. `--oc-axis-*` still work, or set the tokens |
| azeroth | `.oc-facet-filter`; `.map-aside details .oc-dispersal-legend{…!important}`; `.timeline{--oc-axis-*}` | default look; the legend has no inline style now (`--oc-dispersal-route` for its line colour); keep the axis variables or use tokens |
| warhammer | `.names .oc-name-card>h3{display:none}`, hidden `dt`, rewritten `.oc-verification` | `<NameCard hideTitle compact />` |
| stellaris | `.oc-evidence` | default look |
| scp | `--oc-ledger-border`, `.oc-ledger-card/-controls`, `.oc-evidence li[data-relation]`, `.hits .facets label{display:inline-block !important}` | default look (`supports`/`contradicts` colours are in `components.css`); `--oc-ledger-border` still works; `.hits .oc-facet-option{display:inline-flex}` without `!important` |
| paradox | `.name-card dl{margin-top … !important}` | no inline style: `.oc-name-card-list { margin-block-start: … }`; or `compact`. The subtitle need: `subtitle` / `subtitleLanguage` |
| continent | `.oc-datings`, `.oc-datings-clash` | default look (the clash and confidence marks are styled) |
| hyborian, ochre | `.oc-placement*` legend markers | `glyphs` of `PlacementLegend`/`PlacementBadge` for the shapes, `[data-basis]` rules without `!important` for colour |
| nirn | `.oc-name-card-type` | the class has a default look; a site rule wins without `!important` |
| evo-neon | `.oc-ledger-*` rewrites, forced 44 px targets, `.oc-ledger-controls` hidden and `LedgerControls.tsx` | `--oc-tap` is 44 px by default; `controls={false}` or `renderControls` with the site's controls; the ledger card, table, bar and rank have their default look |
| solar-clean | `.oc-evidence`, `.oc-relations`: overflow-wrap, link colour, spacing, `max-height` | overflow-wrap, `--oc-accent` links and spacing are the default; `max-height` stays the site's own |

## Needs of the 0.26 site round

- glorantha-atlas: a parent band drawn as a dome → `NestingDiagram` `bandShape` function (above).
- paradox-atlas: `NameCard` subtitle → `subtitle`, `subtitleLanguage` (above).
- lovecraft-atlas: `roundingGuard` across the layers of a topology, and a baseline. **Already in the library since 0.20.0**
  (#155; the site's `docs/library-needs.md` was written against 0.17.0): `roundingGuardWith({baseline: true})` resolves a
  region's `parent` in every layer of the topology by default (`parents: 'topology'`) and fails only on problems the rounding
  introduced (`baseline: true`: the exact source is checked first and what it already has is not counted), with
  `repair: false` when measured geometry must not change. `tests/unit/topology-0200.spec.ts` ("#155 #175 the rounding
  guard across layers, with a baseline and a typed error") pins both; nothing is added for it here. The site's plain
  `roundingGuard` is `roundingGuardWith()` — cross-layer parents without the baseline.

## Not done

- A per-component split of `components.css` (`styles/components/ledger.css`, …) for lazily loaded pages: the whole file is
  one cascade layer. The sheet is small; add the split if a site's first screen asks.
- `Chips`, `Card`/`MapCard`, `Legend`, `Drawer`, a table style and `RelationGraph` — display components for the shell and
  map-controls lines (3) or later.
- `themeFromCss` and the JS preset objects — the map-themes line (2) reads `--oc-map-*` from these files.
- No CSS-in-JS and no per-component CSS import from the JavaScript, by design (first-screen weight, Vite's CSS extraction,
  precompression, `measureFirstScreen`).

## Tests

`tests/unit/styles-0270.spec.ts` (the files: layers, no `!important`, every frozen token, the dark set stated twice
identically, presets complete and free of work names, contrast, every `--oc-` variable and every component class accounted
for, the package entries, `dist/styles` identical to `src/styles`, the same JavaScript with and without the sheets, an
import of one component carrying none of the others), `tests/unit/styles-components-0270.spec.ts` (inline styles,
`controls`, `renderControls`, `NameCard` variants, band shapes, `MapPopup`, `Badge`/`StateMessage`/`Skeleton`),
`tests/browser/styles.spec.ts` (Chromium: computed styles and screenshot pixels in light and dark, forced themes, a
preset, a site rule without `!important`, no sheet at all, print, reduced motion and contrast, focus rings, 44 px targets).
