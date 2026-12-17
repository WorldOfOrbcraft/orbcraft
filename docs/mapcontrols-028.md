# Map controls, 0.28.0: optional capabilities for five sites

Source: the 0.27 "library needs" of nirn, snaiad, ochre, azeroth and sagan4. Everything below is optional; without
the new props every component renders exactly as before (`react-content`, `shaking-*` and `site-0260` suites unchanged).

These props are on the development branch `next` and are not in a published release. The components come from `@dajiaohuang/orbcraft/react/map-ui` (`ProjectionSelect`, `ZoomControls`, `MapCard`) and `@dajiaohuang/orbcraft/react/model` (`NameCard`). The look comes from `@dajiaohuang/orbcraft/styles/ui.css` and `@dajiaohuang/orbcraft/styles/components.css`. Task-driven examples are in [UI guide](guides/ui.md#map-ui-controls).

## API

| Component | New | Meaning |
| --- | --- | --- |
| `ProjectionSelect` | `disabled` | Shown, not changeable (ochre: 3D globe). `select`/buttons `disabled`, `data-disabled` on the root, `aria-disabled` on the segments group; `choose` ignores a choice made anyway. A load already begun still finishes and is passed on. |
| `ProjectionSelect` | `hideLabel` | The `<label>` is visually hidden with `SR_ONLY` (inline style, no CSS needed) and still tied to the menu by `for`/`id`, so the accessible name stays `labels.projection`. `data-hide-label` on the root. `segments` has no visible label (group `aria-label`), so no effect. |
| `ZoomControls` | `onZoom(amount)` | A camera that is React state (azeroth). Called instead of the controller's `zoomBy`/`animateZoom` (`transition` does not apply). `controller` is now optional; buttons are enabled when either exists. Give `zoom`/`limits` to disable at the ends. |
| `ZoomControls` | `factor` | The camera zoom is a scale, not log2 levels (snaiad). `true`: a click passes `2 ** ±step`; a number > 1 (`1.6`): passes `1.6` in, `1/1.6` out. Anything else is ignored (levels). Applies to `zoomBy`, `animateZoom` and `onZoom`; `zoom`/`limits` are compared as scales. |
| `zoomStepAmount(direction, step, factor?)` | exported from `./react/map-ui` | The one place that turns a click into the amount passed on. It is in the `mapUi` barrel and in the `dist` declarations of the development build. |
| `MapCard` | `floatingClose` | With `onClose`: the close button is the first child of the card (`oc-map-card-close oc-map-card-close-floating`), the card has `data-floating-close`, and the header row exists only with a `title` (holding the title alone). Default false keeps the old header row. |
| `NameCard` | `bare` | `data-bare="true"` on the article; nothing else changes (the `.oc-name-card[data-bare]` rule is in `components.css`, see CSS below). |
| `NameCard` | `showPosition` | `false`: the coordinates fallback of a place is not written; label and level stay; the placement badge stays and is drawn with the basis word even when the card is `compact` (otherwise glyph only). A place with no label, level or placement is dropped, so no empty `<dd>`; `showPlaces={false}` still hides the line. Source pointers are unaffected. |

Decisions worth a look: `onZoom` wins over `controller` when both are given; `showPosition={false}` overrides the badge's
compact form (the snaiad need is "the basis word without the coordinates"); `floatingClose` is opt-in, not automatic for
title-less cards, to keep existing cards unchanged.

## CSS

The rules are written and ship in the stylesheets, so a host that imports `styles/ui.css` and `styles/components.css` needs nothing more.

| Prop | Stylesheet | Rule |
| --- | --- | --- |
| `ProjectionSelect` `disabled` | `ui.css` | `.oc-projection[data-disabled]` is drawn at 0.6 opacity. The menu and the buttons get `cursor: not-allowed` while `:disabled`. |
| `MapCard` `floatingClose` | `ui.css` | `.oc-map-card-close-floating` is absolute in the card's top inline-end corner with `z-index: 1`. A static card with `data-floating-close` becomes `position: relative` so the button has something to sit in. The header, or the body right after the button, gets inline-end padding of one tap target plus one step so a heading stays clear of the button. |
| `NameCard` `bare` | `components.css` | `.oc-name-card[data-bare]` drops border, radius, padding, shadow and background. |
| `ProjectionSelect` `hideLabel` | none | The label uses the inline `SR_ONLY` style, so no stylesheet is involved. |

The shipped padding rule differs from the first proposal, which padded only the first child of the body. The shipped rule pads the header when there is a title, or the body that follows the floating button when there is none. `.oc-map-card` has `overflow: hidden`, so the floating button must stay inside the card. The body scrolls but the button sits outside it, so it does not scroll away. An anchored card is a `MapPopup`, and its `data-position='anchored'` rule keeps it absolute.

## Verification status

- SSR markup and handler logic are covered by `tests/unit/mapcontrols-028.spec.ts`.
- A browser test exists in `tests/browser/shell-028.spec.ts`, which loads `tests/fixtures/ui-0270.tsx`. It checks a disabled `ProjectionSelect` that becomes enabled, `ZoomControls` with `factor={1.6}` and `onZoom` against a scale state with `limits`, and a `MapCard` with `floatingClose` around a `bare` `NameCard` with `showPosition={false}`. The card runs in the static, corner and anchored placements at 390 × 780. It asserts no header row, a border and padding of zero on the child, no coordinates, a visible placement label, the card's `position`, the button sitting to the right of the heading, and Escape closing from the focused button.
- Run `rtk bun test tests/unit/mapcontrols-028.spec.ts` and `rtk bun node_modules/@playwright/test/cli.js test tests/browser/shell-028.spec.ts` after building the library.
- Not covered by any test. Dark mode and forced-colors rendering of the disabled picker, right-to-left layout of the floating button, and the focus order inside an anchored card on a touch device.
- `hideLabel` has no pixel assertion. The browser test only finds the menu by its accessible name `Projection`.
