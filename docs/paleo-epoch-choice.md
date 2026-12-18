# Choosing an atlas frame for an age

`chooseEpoch(yearsBP, options)` in `src/paleo/epochChoice.ts` decides which paleo-atlas frame a map should open for an age, and how to describe the fit. It is pure and has no imports, so a map can call it before the atlas loads. The result feeds `PaleoButton` or `openPaleoExplorer` through `series` and `yearsBP`, plus a one-line notice.

```ts
import {chooseEpoch} from '@dajiaohuang/orbcraft/paleo/atlas'

// Evo: Ma on the map, deep time first, ice-age frames below 80 ka.
const choice = chooseEpoch(ageMa * 1e6, {series: ['scotese', 'paleomist']})
// Homo: the ice-age models only, anything older opens the default 20 ka frame.
const homo = chooseEpoch(yearsBP, {series: ['paleomist'], outside: 'fallback'})

<PaleoButton series={choice.series} yearsBP={choice.yearsBP} title={choice.detail.zh}>…</PaleoButton>
{choice.notice.zh && <small role="note">{choice.notice.zh}</small>}
```

## Coverage

| Series | Frames | Window where the nearest frame stands in |
|---|---|---|
| `paleomist` (PaleoMIST 1.0) | 0 to 80 ka every 2.5 ka | 0–80 ka |
| `scotese` (PALEOMAP PaleoDEM) | 0 Ma, then 5 to 540 Ma every 5 Ma | 5–540 Ma |

The 0 Ma PALEOMAP frame is the Holocene baseline and answers only age 0. It never stands in for a younger age. `PALEO_PACK_COVERAGE` holds the table, and `tests/unit/paleo-epoch-choice.spec.ts` checks it against `public/packs/paleo/epochs/manifest.json`, so a changed pack fails the test. A host that loads a different pack can pass its own `coverage`.

## Result kinds

| `kind` | When | `represents` | Text |
|---|---|---|---|
| `exact` | A frame at the age, within 0.5 yr (absorbs Ma × 1e6 rounding) | yes | none |
| `nearest` | Inside a window, between frames. Ties take the younger frame | yes | nearest frame and distance |
| `gap` | Between windows, for example 80 ka–5 Ma | no | no frame in that span; the nearer edge frame is shown and is not a reconstruction of the age |
| `beyond` | Older than the oldest frame (and, with `outside: 'fallback'`, older than the eligible series) | no | beyond the models; edge or default frame |
| `invalid` | Missing, NaN, infinite or negative age | no | default frame |

`outside` picks what `gap` and `beyond` open. `'edge'` (default) opens the nearest edge frame. `'fallback'` opens `fallback`, which defaults to PaleoMIST 20 ka. `series` is a preference order: at age 0, `['scotese', 'paleomist']` opens PALEOMAP and `['paleomist', 'scotese']` opens PaleoMIST. The existing `nearestTerrainEpoch` agrees with the choice for every age inside a window, and the test compares them.

## Nominal model time

Frames are snapshots at nominal model times, spaced 2.5 ka or 5 Ma apart. They do not date a fossil, a site or a route. `detail` always says so. The choice never changes the map age, fossils, sites or routes. It only tells the atlas what to open.

## Limits

- No frame exists between 80 ka and 5 Ma. A gap edge is a pointer, not a substitute.
- Frames are not interpolated in time.
- Evo's own CAO2024 frame choice in the main map (`staticDataClient`) is separate and unchanged.
