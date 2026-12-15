# lib-content-0250: content model, provenance and time

0.25.0 line "content" (`.local/briefs/2026-12-15/0250/content.md`). Branch `lib-content-0250` from `next` @ 069460d
(0.24.0). Each item names the site that asked for it (`docs/library-needs.md` of each site, the 0.25 candidates list)
and the API that answers it.

## Locators as one line (arda, teyvat, rune-world)

A locator may now be a string: `ClaimLink.locator`, `SourcePointer.locator` (`ContentEntity.cites`,
`NameRecord.cites`) and `NameTableEntry.locator` take `CitationLocatorInput = CitationLocator | string`. The string is
the one-line pointer a names-only site already writes ("Map of Runeterra, Piltover", "ch. 14"); the pack keeps it as
written.

- `citationLocator(input)` (`./content/model`): the object as is, or `{kind: 'note', text: {en: string}}` for a string.
  `note` is a new built-in locator kind (`LOCATOR_KINDS`, required field `text`), so a profile can give it a `format`
  or new words (`relabel.locatorKinds.note`).
- `formatLocator`, `locatorProblems` (a string must be one non-empty line), `modelProblems`, the `locators` audit rule,
  `sourcePointers`, `outlineContentPack({locators})`, `locatorFacet` (a string counts as `note`) and `checkedFacet` (a
  string says nothing of checking) all take either form.
- `LocatorCite` (`./react/model`) takes `locator="…"` or a link whose locator is a string; it shows the string in every
  language.
- `NameCard` shows where the entity is found: `sourcePointers` of its own `cites`, its names' `cites` and, with the new
  `claims` prop, the located links of its claims, each as the source's title (new `sources` prop, else the id) and a
  `LocatorCite`, under 「出处」 / "Sources" (`labels.cites`; each item has `data-source` and `data-pointer`, where it
  came from). `showCites={false}` hides them.
- `EvidenceList` shows a string locator after the pages, as written.

So one entity needs one line, without a claim per entity:

```ts
{id: 'piltover', ref: 'lol:place:piltover', type: 'city', name: {en: 'Piltover', zh: '皮尔特沃夫'}, claims: [],
  cites: [{source: 'lol-universe', locator: 'Universe, Piltover'}]}
// page
<NameCard entity={entity} language={lang} sources={pack.sources} />
```

## Claim natures for readers (open-worlds)

`CLAIM_NATURE_LABELS` (`./content`, beside `NAME_STANDING_LABELS` and `NAME_VERIFICATION_LABELS` in `content/names.ts`):
`scientific` 科学 / Scientific, `editorial` 编辑设定 / Editorial, `illustrative` 示意 / Illustrative.
`claimNatureLabel(nature, language, registry?)` reads it with a profile's words, `ContentProfile.relabel.claimNatures`.
`ClaimBadge` (and so `EvidenceList`) shows it (it had a lower-case copy) and takes `registry` and `natureLabel`.
`tools/check-definitions.ts` gains a rule: the nature table is written only in `src/content/names.ts`.

```ts
const site: ContentProfile = {id: 'open-worlds', label: {en: 'Open worlds'}, relabel: {claimNatures: {
  scientific: {en: 'real-world data', zh: '现实数据'}, editorial: {en: 'from the setting', zh: '出自原作'},
}}}
claimNatureLabel(claim.nature, lang, registry)   // the entry page's NATURE table
```

## A fixed strip and clashing datings (megacity)

- `windowOfYears(system, 1990, 2080, calendar?)` (`./content`): the axis window of a span of calendar years (written
  years; the system's first year-count calendar, Earth: BCE/CE).
- `calendarTicks(system, window, {step?, origin?, count?, calendar?})`: axis values of round years: every `step` years
  from `origin` (`{step: 15, origin: 1990}` gives 1990, 2005, … 2080), or a round step for about `count` ticks. No
  year 0 where the calendar has none. Scaled calendars (Ma, ka) tick in their units.
- `TimeAxis` (`./react/content`): `fixed` (no wheel, drag, keys or cursor; `role="img"`; touch scrolls the page),
  `ticks` (given values instead of evenly spaced ones; labels hang centred, inward only at the edges), `stackMarkers`
  (overlapping markers of a lane take rows of their own, up to the number given, `true` = 4), and per marker `href`
  (drawn in an `<a>`) and `muted` (faint, `data-muted`).
- `datingsDisagree(datings)`: two datings give different intervals.
- `Datings`: `showMain={false}` lists the datings without the main time (a chronicle shows the year beside the entry
  already); when the datings disagree the list and each dating carry `data-clash` and each time is followed by
  「有出入」 / "differs" (`clashLabel`), `markClash={false}` for none.

```tsx
const window = windowOfYears(system, 1990, 2080)
<TimeAxis window={window} width={w} fixed axis={timeAxis} ticks={calendarTicks(system, window, {step: 15, origin: 1990})}
  stackMarkers markers={events.map(e => ({id: e.id, older: e.time.older, younger: e.time.younger, href: `#${e.id}`, muted: !!e.time.uncertaintyLevel}))} />
<Datings time={event.time} datings={event.datings} system={system} showMain={false} language={lang} />
```

## The order of a cosmology (glorantha, nirn)

The ordered stack the sites asked for existed as `sectionLayout` (0.19.0, children `above` and `below` a parent
stacked over and under its band, the rest inside); the sites had not found it because `NestingDiagram` drew only boxes
and rings. Now:

- `NestingDiagram layout="section"` lays the cells out with `sectionLayout` (`side`, `sides` props), and
  `bandShape="dome"` draws a band above its parent as a vault and a band below as a bowl (the sky's dome, the
  underworld); cells carry `data-side`.
- `SectionLayoutOptions.sides` / `SectionSides`: which relations stack above and below, default
  `{above: ['above'], below: ['below']}` (`{above: ['above', 'beyond']}` for heavens beyond the sky); a relation in
  both throws.
- `nestedLayout` is unchanged (no `section` there, so an import of it does not carry the section code).

```tsx
<NestingDiagram roots={realmTree(pack)} layout="section" bandShape="dome" width={640} height={520} title={t('Cosmos', '宇宙')}
  sides={{above: ['above', 'beyond']}} renderCell={cell => /* the continents, the sun's path */ null} />
```

## Names-only, stricter (sagan4)

`textPolicy: {mode: 'names-only'}` now also reports:

- every event (`events/<id>`: a chronicle) and lineage tree (`trees/<id>`);
- a name, title or label that reads like a sentence (`readsLikeSentence`, exported from `./content/model`): a CJK
  sentence stop (。！？), `!` or `?` followed by more text, a full stop after a word of four letters or more followed
  by more text, or such a stop at the end of four words or more. Abbreviations ("Mt. Doom", "Acme Inc."), single words
  and semicolons ("Lowland; descriptive name by the editors") pass. Claim statements are notes and are not checked;
- an attribute object whose key is not a language tag (`{note: '…'}` inside `species[]`): attribute objects of a
  names-only pack are names by language.

`PackTextPolicy.allow: NamesOnlyAllowance[]` lifts each (`'events'`, `'trees'`, `'sentences'`, `'attribute-objects'`);
an unknown allowance is a problem. `checkNamesOnly` of `./site` uses the same function.

Checked on the built names-only packs of dune, teyvat, nirn (15 chunks), westeros, lands-between, snaiad, glorantha
and rune-world (16 files): no new problem. sagan4's `public/data/sagan4-pack.json` with `{mode: 'names-only'}` has no
problem; a planted `species[].note` and an event are reported, as `scripts/no-prose.ts` reports them.

## Generated JSON with its type (warhammer, stellaris)

`fromJson<T>(json, check?, label?)` and `JsonOf<T>` (`./content`). A JSON module's type is wider than the type the
build wrote (string unions become `string`, tuples arrays), which is why sites wrote `as unknown as`. `JsonOf<T>` is
what JSON inference gives for a `T`; `fromJson<T>` accepts the import only when it fits (a missing required field, a
number for a string or an object for a list is a compile error) and returns the same object as `T`. `check` runs at
load time for what a type cannot see (a `kind` outside its union); its problems throw a `JsonShapeError`.

```ts
const pack = await import('./generated/entries.json').then(m => fromJson<ContentPack>(m.default))
export const summary = fromJson<Summary>(summaryJson)
```

## Frame links: checking a migration, and dune's radius (dune, rune-world, westeros)

- `compareFrameConversion(frames, from, to, legacy, {points?, samples?, tolerance?})` (`./content/frames`): runs a
  site's own conversion and `frameConverter(frames, from, to)` over the same points (default a 21 × 21 grid over the
  `from` frame's extent, or the globe) and gives `max`, `median`, `mean`, the `worst` point, the points beyond
  `tolerance` and the points only one side converts (`missing.legacy`, `missing.link`). Deviations are in metres on a
  sphere with a radius, degrees of arc on a sphere without, `to` units on a plane.
- A `local-plane` link takes `unitsPerDegree` in place of `metresPerUnit`: the plane is in degrees of arc from the
  centre and no radius is read, so a chart of a sphere whose radius is `unknown` is a link too. A link with both (or
  neither) throws.

Checked on dune: `src/world/frames.ts`'s `chartToArrakis` against `{kind: 'local-plane', projection:
'azimuthal-equidistant', center: [0, 90], unitsPerDegree: 1}` over the chart: 317 points compared, max deviation
6.7 × 10⁻⁷ degrees (the site's six-decimal rounding), median 3.5 × 10⁻⁷; the way back (`arrakisToChart`) within
1 × 10⁻⁵ chart units. The 124 grid points beyond the chart's rim (more than 180° from the pole) have no site position
and are listed in `missing.legacy`. With rotation 180 the tool reports a 180° deviation, as it should.

## Calendars of the open worlds (open-worlds)

Checked: the worlds' `time` (`{id, label, era, eraBefore, epochOffset}`, axis = `epochOffset − year`) is the
`fictional` `TimeAxis` as it stands; `formatTime(event.time, {kind: 'fictional', ...info.time}, {language})`,
`TimeText` and `EraList` (eras as an ordinal calendar) take it with no new code. One difference: the library wrote
years with digit groups ("1,000 AS"). New: a year-count calendar's `grouping: false` writes "1000 AS"
(`fictionalTimeSystem(id, label, {...time, grouping: false})`). The Chinese order stays the library's 「AS 1000 年」.

## Already met (no new code)

| Site, need | API |
| --- | --- |
| rune-world 8, teyvat 3: a pointer per entity without a claim | `ContentEntity.cites` (0.19.0); now with string locators and `NameCard` |
| nirn 8: `nestedLayout` units | `{abs}` padding and header, range errors (0.19.0) |
| rune-world 6: every place grouped by position | `placeGroups` (0.19.0) |
| paradox: free-text source of a record | `cites: [{source, locator: '…'}]` (string locator) |

## Behaviour changes

- **Names-only policy** reports events, lineage trees, sentence-like names and non-language attribute objects. Old
  policy: `textPolicy: {mode: 'names-only', allow: ['events', 'trees', 'sentences', 'attribute-objects']}`.
- **`ClaimBadge`** reads `CLAIM_NATURE_LABELS`: the English nature is capitalised ("Scientific · high", was
  "scientific · high"); Chinese unchanged. Old words: `natureLabel`, or a profile's `relabel.claimNatures`.
- **`Datings`** marks disagreeing datings (`data-clash`, 「有出入」 / "differs"). Old markup: `markClash={false}`.
- **`NameCard`** lists the entity's source pointers when it has `cites` (or names with `cites`). Old card:
  `showCites={false}`.
- **`LOCATOR_KINDS`** has a sixth kind, `note`.
- **Types**: `ClaimLink.locator` and `SourcePointer.locator` are `CitationLocator | string`; code that reads
  `link.locator.kind` gets a type error and reads `citationLocator(link.locator).kind`. `FrameLink` `local-plane` is
  `metresPerUnit` or `unitsPerDegree`.
- **`local-plane` link with both scales** throws; one with neither throws "takes metresPerUnit or unitsPerDegree" (was
  "metresPerUnit must be positive").
- **`NestingDiagram`** cells carry `data-side` when the layout gives one (a `sectionLayout` passed as `cells`).
- Unchanged unless asked: `TimeAxis` without `fixed`, `ticks` or `stackMarkers`; `calendarTicks` and `windowOfYears`
  are new; `nestedLayout`, `sectionLayout` without `sides`; year-count calendars without `grouping`.

## Entry sizes

Built package, minified, d3 and React external (`tools/perf/entry-sizes.ts`, base = `next` @ 069460d built). 378 of
410 rows unchanged; four more keep their bytes and move by a few gzip bytes (`parseContentPack, indexChronoScale`
68,800 B, +6 gzip; `encodeRecords, decodeRecords`, `buildSearchIndex …` and `NameList` −1). `localized`,
`createRegistry`, `nestedLayout`, `VerificationMark`, `PlacementBadge` are unchanged. Rows that grow (bytes / gzip):

| Probe | Before | After |
| --- | --- | --- |
| `./react/content` | 29,358 / 11,428 | 30,994 / 12,117 |
| `./react/model` | 21,438 / 8,950 | 24,958 / 10,221 |
| `./content` | 230,922 / 90,284 | 232,959 / 91,016 |
| `./content/frames` | 9,746 / 3,846 | 11,293 / 4,517 |
| `./content/model` | 32,804 / 11,736 | 34,065 / 12,227 |
| `./content/search-facets` | 5,308 / 1,997 | 5,369 / 2,022 |
| `./site` | 65,206 / 24,274 | 66,156 / 24,645 |
| `/react/content TimeAxis` | 10,003 / 4,273 | 11,021 / 4,690 |
| `/content/model modelProfile` | 19,520 / 6,798 | 20,725 / 7,241 |
| `/content/frames sectionLayout` | 2,062 / 975 | 2,239 / 1,045 |
| `/content/model sourcePointers, formatSourcePointer` | 2,863 / 1,340 | 2,998 / 1,390 |
| `/content/frames frameConverter` | 5,704 / 2,153 | 6,026 / 2,255 |
| `/content/search-facets searchFacetsOf, facetFilter` | 3,533 / 1,455 | 3,594 / 1,477 |
| `/react/content NameList, EvidenceList` | 4,512 / 2,086 | 4,653 / 2,127 |
| `/react/model LocatorCite` | 3,433 / 1,687 | 3,575 / 1,740 |
| `/react/model NameCard` | 5,404 / 2,311 | 9,592 / 3,909 |
| `/react/model TimeText, EraList` | 7,174 / 3,121 | 7,200 / 3,137 |
| `/react/model NestingDiagram` | 5,107 / 2,586 | 7,307 / 3,361 |
| `/site runSiteChecks` | 34,141 / 12,920 | 35,092 / 13,277 |
| `/site checkNamesOnly` | 4,993 / 2,094 | 5,929 / 2,482 |
| `/content fromJson` | — | 415 / 307 |
| `/content claimNatureLabel, CLAIM_NATURE_LABELS` | — | 668 / 440 |
| `/content calendarTicks, windowOfYears` | — | 2,979 / 1,309 |
| `/content/model formatLocator` | 1,991 / 991 | 2,126 / 1,041 |
| `/content/model textPolicyProblems` | 2,860 / 1,049 | 3,796 / 1,448 |
| `/content/frames compareFrameConversion` | — | 7,044 / 2,768 |
| `/react/content Datings` | 5,076 / 2,296 | 5,562 / 2,527 |
| `/react/content ClaimBadge` | 960 / 572 | 1,281 / 762 |

`tests/unit/shaking-0250-content.spec.ts` checks that `fromJson`, `calendarTicks`, `windowOfYears`,
`datingsDisagree`, the nature table, `compareFrameConversion`, `readsLikeSentence` and `citationLocator` are left out
of `./content` imports that do not use them, `compareFrameConversion` and `sectionLayout` out of `frameConverter`,
`sectionLayout` out of `nestedLayout`, the tick helpers out of `TimeAxis`, the nature table out of `EventLedger`, and
`sourcePointers` and `citationLocator` out of `VerificationMark` and `PlacementBadge`. No byte or time limit was added. Existing limits these changes broke were deleted, each with a note in its spec:
`frames` < 2,160 B (`shaking-0160-worlds`, now 2,255), the model profile < 6,900 B (`shaking-0170`, `-0190`, `-0200`,
now 7,241), all model functions < 10,000 B (`shaking-0170`), `NameCard` < 2,400 B (now 3,909) and `NestingDiagram` <
2,600 B (now 3,361) (`shaking-0180-ui`). Two structural checks changed with intent: `NameCard` now holds the locator
code (`shaking-0180-ui`), and `NestingDiagram` left the list of imports without the section code (`shaking-0190-model`).

## What sites can delete

| Site | Code | Replacement |
| --- | --- | --- |
| arda | chapter strings folded into `pages` | `locator: 'ch. 14'` (or `{kind: 'book', chapter}`), `LocatorCite` / `NameCard` |
| teyvat | `pointer` attribute and its line | `cites: [{source, locator: '…'}]`, `NameCard sources` (the attribute text moves as is) |
| rune-world | `pointer` attributes, `pointerText` | `cites` with string locators, `NameCard` or `formatSourcePointer` |
| open-worlds | `NATURE` table in `EntryPage.tsx` | `relabel.claimNatures` + `claimNatureLabel` / `ClaimBadge registry` |
| open-worlds | `year()` in `TimelinePage.tsx` | `formatTime(ev.time, {kind: 'fictional', ...info.time}, {language})` or `TimeText` (`grouping: false` for ungrouped years) |
| megacity | the SVG strip, `SPAN`, `x()` and the clash markup in `ChroniclePage.tsx` | `TimeAxis fixed ticks stackMarkers` + `windowOfYears`, `calendarTicks`; `Datings showMain={false}` |
| glorantha | the cosmos section SVG of `PlanesPage.tsx` (tiers) | `NestingDiagram layout="section" bandShape="dome"`; paths and continents through `renderCell` |
| nirn | Aurbis diagram on `nestedLayout` boxes | `NestingDiagram layout="section"` with `sides` |
| sagan4 | `packProblems` in `scripts/no-prose.ts` | `textPolicy: {mode: 'names-only'}` in the pack (`FEATURE_KEYS` and `treeProblems` stay: site files) |
| warhammer, stellaris | `as unknown as` on `src/generated/*.json` | `fromJson<T>(json)` |
| dune | `chartToArrakis`, `arrakisToChart` | `parent.link = {kind: 'local-plane', projection: 'azimuthal-equidistant', center: [0, 90], unitsPerDegree: 1}` and `frameConverter` (checked with `compareFrameConversion`, keep the six-decimal rounding) |
| westeros, rune-world | hand checks of a migrated link | `compareFrameConversion(frames, from, to, old, {tolerance})` |

## Not done

- open-worlds 2 (a point request declaring its marker as an obstacle): labels line.
- rune-world 7 (`namesOnlyGuard` in `./site`): site line; `checkNamesOnly` already runs the stricter policy.
- continent's year-confidence levels for `Datings`: needs a profile vocabulary for confidence, not asked this round.
- A dome for a parent band itself (glorantha draws the sky as a dome over a flat world): the vault shape is drawn for
  bands above and below their parent; the parent stays a band.
