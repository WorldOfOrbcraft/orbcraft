# lib-content-0240: content model, encoding and labels

0.24.0 line "content" (`.local/briefs/2026-12-15/0240/content.md`). Branch `lib-content-0240` from `next` @ 7bf5985
(0.23.0). Each item below names the site that asked for it (`docs/library-needs.md` of each site) and the API that
answers it.

## Region encoding: where the ring starts went (arda)

**Cause.** Not a 0.23.0 change. The ring starts moved in 0.20.0, commit de63610 (lib-topology-0200, #161):
`buildRegionTopology` and `encodeRegionLayers` default to `ringStarts: false`, so arcs break only at junctions and a
decoded ring starts at one of its junctions instead of where the source ring started. arda's committed
`atlas.generated.bin` had been encoded with 0.14.1 and was not rebuilt by the 0.20–0.22 upgrades; the 0.23.0 upgrade
was the first rebuild under the new default.

Checked on arda's atlas (66 layers, 20,367 rings): v0.22.0 and `next` encode it to the same 391,695 bytes, with the
same 4,805 rings starting elsewhere; `ringStarts: true` gives back the 0.14.1 file byte for byte (394,857 B) with no
ring moved.

**Switch.** `ringStarts: true` (since 0.20.0) keeps every source start, at the cost of an arc end at each start
(arda +3,162 B). The default stays false: smaller output, and starts that do not depend on the source.

**New: `sameRegionLayers(a, b)`** (`./content`, with `sameRegionGeometry` and `sameRing`). Round-trip equality with
rings compared as cycles: same layers and regions in order, every other field structurally equal (an undefined field
counts as absent), each ring the same vertices in the same direction from any start (a reversed ring is not the same).
Exact coordinates. On arda's atlas, median of 7 alternating rounds: the site's start-at-lowest normalisation plus JSON
comparison 374.7 ms, `sameRegionLayers` 15.0 ms; both say true.

## Partial texts (glorantha, dune, teyvat, rune-world)

`localized` and `localizedOptional` take `Partial<LocalizedText>` (0.24.0). The run-time reading was already the
same as the sites' `pick` (the language, else English, else the first text); only the type required `en`. For every
combination of `{en?, zh?}` (empty strings included) and both languages `localized(text, lang)` equals the sites'
`pick(text, lang)` (tested). The sites' one-line `pick` can go: `localized(text, lang)`.

## Verification labels (teyvat) and names with their verification (westeros #5)

- `NAME_VERIFICATION_LABELS` (`./content`, beside `NAME_STANDING_LABELS`): `verified` 已核 / Checked,
  `unverified` 待核 / To be checked. `verificationLabels` of `./react/model` is now this object (it was a copy).
  `nameVerificationLabel(state, language, registry?)` and `nameStandingLabel(standing, language, registry?)` read
  them with a profile's wording.
- `NameList` (`./react/content`) shows each name's `verification` with `VerificationMark` (one implementation for the
  mark), sets `data-verification` on the item, and takes `verificationLabels` and `registry`.
- `tools/check-definitions.ts` gains a rule: the standing and verification tables are written only in
  `src/content/names.ts` (it reports the old copy in `react/model/Verification.tsx`).

## Wording per site without copying a table (scp)

`ContentProfile.relabel` (0.24.0): new words for labels by id, for `placementBases`, `placementPrecisions`,
`locatorKinds`, `nameStandings` and `nameVerifications`. Only the label changes; rank, radius, nature and fields stay
the built-in (or an earlier profile's) definition. A language left out keeps its built-in text:
`{region: {en: 'state, province or region'}}` keeps 「地区级」. Profiles merge in order (a later one wins per id and
language); `extendRegistry` keeps them. `createRegistry` stores the merged words in `ContentRegistry.relabel` without
reading any built-in table; the lookups apply them: `placementBasis`, `placementPrecision`, `locatorKind`,
`placementLabel`, `precisionLabel`, `formatPlacement`, `formatLocator`, `placementPrecisions`, `placementBases`,
`PlacementBadge`, `LocatorCite`, `NameCard`, `NameList`, `VerificationMark`, `nameStandingLabel`,
`nameVerificationLabel`. A component's `labels` prop still wins over the registry.

```ts
const site: ContentProfile = {id: 'scp', label: {en: 'SCP'}, relabel: {placementPrecisions: {
  site: {en: 'the named site', zh: '具体地点'}, region: {en: 'state, province or region', zh: '州/省/地区'}, sea: {en: 'sea or coast', zh: '海域/近岸'},
}}}
precisionLabel(place.placement.precision, lang, createRegistry([coreProfile, modelProfile, site]))
```

## Placing from descriptions (rune-world)

- **Rounding.** `round` (0.19.0) existed; it rounds each point as it is placed, so a place described from another
  starts at the other's rounded point. New `roundAnchors: false` keeps exact points while placing and checking and
  rounds every position at the end: the points of rounding the result afterwards.
- **`where` shorthand.** `PlaceShorthand`: `'centre'`, `{across, up}`, `{beside, side, km}` / `{beside, side, m}`,
  `{between: [a, b], t?}`, `{stacked, level?}`, `{at}`, `{toward, side, steps?}`. `placeDescribed` takes it wherever
  it takes a description; `expandWhere(where)` gives the description (`PlacedPoint.where` is the description).
- Checked on rune-world: its `scripts/build-map.ts` with `where: place.where` (no `describe` mapping) and
  `round: 2, roundAnchors: false` (no post-rounding), run against this branch's sources, passes its own `--verify`:
  `world.bin`, `lines.bin` and `places.json` byte-identical (54 regions, 163 arcs, 99 places). With `round: 2` alone
  `places.json` differs (anchors rounded), which is why the switch exists.

## Line places with several placements (snaiad)

`PlaceRef.geometry` with one `placement` (0.19.0) already lets a line place carry one placement for the whole line
(snaiad's need 4: one `PlaceRef` with `position: lineAnchor(line)`, `geometry: {type: 'LineString', coordinates:
line}` instead of one point per control point). New, for lines placed in stretches: `PlaceRef.sections` —
`{part?, from?, to?, placement}` over vertices of a part of `geometry` (inclusive; default the whole part).
`modelProblems` checks each section's range against the geometry and its placement as any placement (basis, frame
nature, claims, precision); `placementAlong(place, vertex, part?)` gives the placement of a vertex (last covering
section, else the place's own); `placePlacements(place)` lists them all. The `placement` and `precision` facets and
the claim references (`packrefs`) include section placements.

## More places for region labels in the shared layout (toril, megacity, open-worlds)

One design, on top of the anchors the painter keeps (`labelAnchors`, 0.21.0):

- `offsetLabelCandidates(candidates, offsets)` and `nudgeOffsets(width, height)` (`./labels`): shifted copies of
  candidates after the candidates themselves, `[dx, dy, extraCost]` in pixels. `nudgeOffsets` is toril's pattern (a
  line above and below 0.4, a third of the width to either side 0.6, two lines 0.9). `regionLabelCandidates` and
  `visibleRegionLabelCandidates` take `offsets`. toril's `nudged(candidates, width)` is
  `offsetLabelCandidates(candidates, nudgeOffsets(width, 13))`, the same triples in the same order (tested).
- `RegionPaintStyle.labelCandidates(region, {width, height}, project)` (`./overlays` region painter): the candidates of
  a region's name, in place of the one at its label point. The painter's own placement takes the cheapest free one;
  with `labelLayout` each request carries them, so one `layoutLabels` call ranks region names among point, line and
  graticule labels:

```ts
painter.draw(ctx, projection, {label, labelMinSize: 46,
  labelCandidates: (r, {width, height}, project) => regionLabelCandidates(painter.labelAnchors(r.id, regionLabelAnchors), project,
    width, height, {minSize: 46, offsets: nudgeOffsets(width, height)}),
  labelLayout: (regions, options) => (placed = layoutLabels([...regions, ...pointRequests], {...options, order: POINTS_FIRST, keepOut: [controls, ...markers]})),
})
```

  megacity (item 4) and open-worlds (item 1) get region and point labels in one pass this way; the painter draws its
  names where the layout puts them, the page draws the rest of `placed`.

## Already met (no new code)

| Site, need | API |
| --- | --- |
| serina #7, a reader description per placement basis | `PLACEMENT_DESCRIPTIONS`, `placementDescription` (0.19.0), `PlacementLegend describe` |
| continent, paradox: region label anchors from the painter | `painter.labelAnchors(id, regionLabelAnchors)` (0.21.0); now also `labelCandidates` |
| snaiad 4, one placement per line place | `PlaceRef.geometry` + `placement`, `lineAnchor` (0.19.0) |

## Behaviour changes

- **0.20.0, noted here as asked (#161), seen by arda in its 0.23.0 rebuild:** `encodeRegionLayers` /
  `buildRegionTopology` default `ringStarts: false`; decoded rings may start at another vertex, the figure is the
  same. Old behaviour: `ringStarts: true`. Round-trip checks: `sameRegionLayers` (or pass `ringStarts: true`).
- **`NameList` shows each name's verification** (待核 / 已核 with a glyph) and adds `data-verification`. Old
  output: `showVerification={false}`.
- `NameCard`, `NameList`, `VerificationMark`, `PlacementBadge`, `LocatorCite` and the label functions read a
  registry's `relabel`; without one, output is unchanged. `ContentRegistry.relabel` is unset when no profile rewords.
- `regionLabelCandidates`, `visibleRegionLabelCandidates`, the region painter and `placeDescribed` give the same
  results as 0.23.0 unless `offsets`, `labelCandidates` or `roundAnchors: false` is passed.

## Entry sizes

Built package, minified, d3 and React external (`tools/perf/entry-sizes.ts`, base = `next` @ 7bf5985). 349 of 384
rows unchanged, among them `/content encodeRegionLayers, decodeRegionLayers`, `/content parseContentPack,
indexChronoScale`, `/content decodeRecords`, `/labels` point and graticule probes. Rows that grow (bytes, gzip):

| Probe | Before | After |
| --- | --- | --- |
| `/content createRegistry` | 883 / 442 | 1,133 / 553 |
| `/content/model formatPlacement, placementRadiusM` | 1,621 / 743 | 1,954 / 860 |
| `/content/model modelProfile` (sections check) | 18,194 / 6,370 | 19,520 / 6,798 |
| `/content/placing placeDescribed, placedRef` (shorthand) | 13,996 / 6,014 | 15,026 / 6,385 |
| `/labels layoutLabels, regionLabelAnchors, regionLabelCandidates` | 10,183 / 4,643 | 10,434 / 4,734 |
| `/labels visibleRegionLabelCandidates` | 5,029 / 2,596 | 5,272 / 2,692 |
| `/overlays createRegionPainter` | 95,961 / 40,277 | 96,425 / 40,453 |
| `/react/content NameList` (verification mark) | 1,324 / 738 | 2,620 / 1,272 |
| `/react/model VerificationMark` | 855 / 553 | 1,249 / 735 |
| `/react/model NameCard` | 4,950 / 2,152 | 5,404 / 2,311 |
| `/react/model PlacementBadge` | 1,884 / 1,003 | 2,182 / 1,118 |
| new `/content sameRegionLayers` | — | 1,509 / 631 |
| new `/content/placing expandWhere` | — | 1,013 / 505 |
| new `/labels offsetLabelCandidates, nudgeOffsets` | — | 359 / 247 |

Whole entries: `./content` 227,997 → 230,540, `./content/model` 31,007 → 32,804, `./labels` 38,062 → 38,492,
`./overlays` 142,003 → 142,472, `./react/content` 28,023 → 29,358, `./react/model` 20,898 → 21,438.
`tests/unit/shaking-0240-content.spec.ts` checks that the new functions are left out of imports that do not use them,
and that `createRegistry` carries no built-in label table. Earlier lines' gzip budgets raised to the measured sizes,
each with its reason in the spec: model profile 6,500 → 6,900 (0170, 0190, 0200 specs), placing 6,050 → 6,450
(0190) and 6,300 → 6,450 (0200), `visibleRegionLabelCandidates` 2,600 → 2,750, `PlacementBadge` 1,100 → 1,150,
`VerificationMark` 700 → 800; `./react/content` may now hold the verification mark (`NameList`).

## What sites can delete

| Site | Code | Replacement |
| --- | --- | --- |
| arda | `startAtLowest`, `cycles` in `scripts/build-map.ts` | `sameRegionLayers(atlasLayers(decoded), atlasLayers(dataset))`, or `ringStarts: true` for the old bytes |
| glorantha, dune, teyvat, rune-world | `pick` in `src/i18n.ts` | `localized` of `./content` |
| teyvat | `STANDING_LABEL.unverified` | `NAME_VERIFICATION_LABELS.unverified` (its lower-case wording: `relabel.nameVerifications`) |
| scp | `PRECISION` table in `EntryPage.tsx` | a profile's `relabel.placementPrecisions` and `precisionLabel(p, lang, registry)` |
| rune-world | `describe()` mapping and post-rounding in `scripts/build-map.ts` | `where: place.where`, `round: 2, roundAnchors: false` (verified byte-identical) |
| toril | `nudged()` in `MapPage.tsx` | `offsets: nudgeOffsets(width, 13)` of `regionLabelCandidates` |
| megacity, open-worlds | two layouts chained by `labelKeepOut: placedLabelBoxes(...)` | painter `labelCandidates` + `labelLayout` (one `layoutLabels`) |
| westeros | `check` / `zhCheck` attributes and their marks on the names page | `NameRecord.verification` shown by `NameList` / `NameCard` |
| snaiad | one `PlaceRef` per control point | one `PlaceRef` with `geometry` and `placement` (or `sections`) |

## Not done

- open-worlds 2 (a point request that declares its marker as an obstacle): it needs the same change in `layoutLabels`
  and `createLabelLayoutCache`'s incremental path; `keepOut: markers` already says it in one line.
- arda's string shorthand for `ClaimLink.locator`, sagan4's stricter names-only text policy and warhammer's typed JSON
  loader: outside this line's items; left for the content-model follow-up.
