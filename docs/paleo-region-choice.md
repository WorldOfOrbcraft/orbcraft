# Choosing a regional atlas view for a place and an age

`chooseAtlasRegion(position, yearsBP, options)` in `src/paleo/regionChoice.ts` tells a map which regional paleo-atlas views cover a place at an age: the 20 SLW140 shelf windows (land bridges, straits and gulfs, 0–26 ka every 500 years) and the dated palaeolake stages of Bonneville, Mega-Chad and Agassiz–Ojibway. It is pure and data-free, so a map can call it on every render before the atlas loads. It complements [`chooseEpoch`](paleo-epoch-choice.md), which picks a global frame by age only.

```ts
import {chooseAtlasRegions} from '@dajiaohuang/orbcraft/paleo/atlas'

// Selected site first, then the view centre. Same map age for both; at most two entries.
const entries = chooseAtlasRegions([
  {position: [site.lon, site.lat], yearsBP: age},
  {position: center, yearsBP: age},
])
entries.map(e => <PaleoButton key={e.series + e.region + e.stage} {...e.open} title={e.detail.zh}>{e.label.zh}</PaleoButton>)
```

`open` holds `series`, plus `region` for a shelf window and `yearsBP` for its frame, or `stage` for a lake stage. Positions are present-day `[longitude, latitude]` in degrees, east and north positive. Ages are years before present.

## Coverage

| Series | Regions | Stages offered | Window for an age | `basis` |
|---|---|---|---|---|
| `shelves` | 20 windows from `shelves/manifest.json`; Beringia spans 158°E–149°W | 53 frames, 0–26 ka | ±250 years; a tie at the half step opens the younger frame, as the explorer's index does | `reconstruction` |
| `bonneville` | `view.bounds` of the pack | highstand 18 ka; Provo 15 ka; Great Salt Lake 2016 | highstand 17.5–18.5 ka (the source rounds to ka); Provo 14.5–15.6 ka (the model curve's plateau); 2016 reference at age 0 only | `observed`, `model`, `modern-reference` |
| `megachad` | bbox of the 325 m outline | 308 m only | 5.7–6.3 ka (OSL 6.0 ± 0.3 ka) | `experiment` |
| `agassiz` | `bbox` of all slices | 13 mapped slices, 8.45–14.1 cal ka BP | each slice's own age or range, extended to the midpoint of the gap to its neighbours; never past the first or last slice | `mapped` |

An age outside every window returns nothing. Ages over 26 ka, gaps such as Bonneville between 15.6 and 17.5 ka, and Agassiz before 14.1 or after 8.45 ka have no regional entry. The global `chooseEpoch` atlas button still serves them.

The 325 m and 286 m Mega-Chad stages have no age in the pack (`ageMa: null`). They are returned only with `includeUndated: true`, as `fit: 'undated'` and `offsetYears: null`, and only when no dated stage of the region fits. The function never assigns them an age. All Mega-Chad stages flood present-day ETOPO relief to cited levels and carry `basis: 'experiment'`.

`includeModern: false` drops the Great Salt Lake 2016 reference. `series` limits the eligible views. `limit` (default 2) caps the result.

## Result

| Field | Meaning |
|---|---|
| `fit` | `exact` inside the stage's own age or range; `nearest` inside its window, with `offsetYears`; `undated` as above |
| `basis` | how the stage was made, so a reader can tell a reconstruction from a modern-relief experiment |
| `stageAgeBP` | the stage's own age or range; never the host's age |
| `query` | index of the place that matched |
| `label`, `notice`, `detail` | entry text, a short line on basis and offset, and a tooltip with the caveats |

Earlier queries win. Within a query the smaller window comes first, so the English Channel precedes Doggerland. A region appears once even when several places fall in it.

## Limits

- A region is the atlas window, a rectangle, not an outline. A point inside it is in the mapped area, not necessarily on the former shore, on land or in water.
- Shelf frames are categorical SLW140 classes, not elevations. Hosts with their own finer coastlines keep them; the atlas is a separate comparison.
- Lake ages follow each pack's chronology (Agassiz uses the 2003 calibration). Lake stages are named by `stage`; the explorer must honour that option to open a stage other than the default.
- `tests/unit/paleo-region-choice.spec.ts` checks the tables against `public/packs/paleo/*`, so a changed pack fails there instead of drifting.
