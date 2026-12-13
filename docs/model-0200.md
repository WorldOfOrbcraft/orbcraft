# 组合内容规则

[当前指南 · 内容、出处与检索](guides/content.md) · [手册](README.md)

按数据实际使用的关系注册 profile。扩展类型应说明允许的端点、时间和引用约束。

**验收方法**　用缺失来源、重复 ID 和未解析时间分别检查导入报告。

## 相关入口

[`./content/model`](guides/content.md#content-model) · [`./content`](guides/content.md#content) · [`./react/model`](guides/ui.md#react-model)

<details>
<summary>历史资料 · Content model breadth (0.20.0)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Line `lib-model-0200`, from `next` at e1c9717. Backlog #158, #159, #173 (lovecraft and scp on 0.17.0), the search
item of the brief (`cites` as a facet), the "Not done" of `docs/model-0190.md` (TimeText of two-ended spans, evidence
chunks repeating their sources), and the content-model needs still open in the sites' `docs/library-needs.md` (toril
#10 = backlog #164 part two: the slots of a year). Checked against `next` first: none of these was covered.

No new entries; new functions in `./content/model`, `./content/frames`, `./content/placing`, `./content/search-facets`,
`./content/evidence-chunks`, `./content/days` and `./react/model`, and new optional fields. Packs without the new fields
give what they gave; all earlier tests pass with two expected updates (below).

## What is new

### Frames with directions and no distances (#158)

`WorldFrame.metric: false` on a `plane` or `sphere`: positions keep relative directions, order and adjacency ("north
of Ulthar", "in the valley of the Skai"), and distances, areas and scales mean nothing. Unlike `shape: 'schematic'`
(which takes `schematic` placements only, unchanged), such a frame takes `stated`, `inferred`, `schematic` and
`unverified` placements: what the text gives and what the editors infer. `modelProblems` reports a measured nature, a
`metric: false` on schematic or inertial frames, a `local-plane` or `cylindrical` link (they need distances) and a
`local-plane` child of such a parent; `frameToParent` refuses a local plane on it as on a sphere of unknown radius.

`frameMetric(frame)` (`./content/frames`) says what a frame can be measured by: `distances`, `directions` (`metric:
false`, or a sphere of unknown radius) or `arrangement` (schematic). One question for scale bars, distance readouts
and distance-based placing.

`placeDescribed` takes `frame: {shape: 'relative', step?}` and a new built-in description `toward` (`{kind: 'toward',
of, bearing, steps?}`: "north of Ulthar", no distance; `step` frame units per step in a relative frame, `stepM` metres
in a plane or sphere frame). In a relative frame `beside` (metres) is reported, not guessed; `minSeparation` is in
frame units (`minSeparationM` throws there). Notes: "north of Ulthar" / 「乌撒北方」.

Lovecraft's Dreamlands sheet: `shape: 'plane', metric: false, nature: 'editorial'` instead of `plane` +
`illustrative` + `unit: 'site unit'`, with its stated and inferred placements as they are.

### Approximate relative times with an open far end (#159)

`RelativeTime.openFar`: the far end (older for `before`, younger for `after`) is open, the reading's far bound being
the latest known limit. "When the world was young, some twelve thousand years before the story": `{approx: 'about',
amount: 11500, tolerance: 500, openFar: true}` resolves to 12,000–11,000 before the anchor with `openOlder`, the
interval lovecraft stores. With `more-than` + `upTo` the open limit is `upTo`; with `less-than` it is malformed.
Works in `relative`, `relativeOlder` and `relativeYounger` (0.19.0) alike; `modelProblems` and `resolveRelativeTimes`
check and carry the flag. Reader text: "about 11,500 years or more before the Dream-Quest" / 「梦寻之前约11,500年以上」.

### Placement precision (#173)

`Placement.precision` (open vocabulary; built-in `site`, `city`, `county`, `region`, `country`, `sea`, `continent`,
finest first) and `Placement.radiusM` (metres, when better known than the precision's typical radius), beside `basis`.

- Profiles add precisions: `ContentProfile.placementPrecisions` (`{id, label, rank, radiusM?, description?}`), collected
  by `createRegistry` / `extendRegistry` as `registry.placementPrecisions`.
- `./content/model`: `PLACEMENT_PRECISIONS`, `placementPrecision(id, registry)`, `precisionLabel`, `placementPrecisions(registry)`
  (all, finest first), `comparePrecisions`, `placementRadiusM(placement, registry)` (own radius, else the precision's;
  a map draws a coarse point as a disc of it), `formatPlacement` ("Inferred, city" / 「推定，城市级」).
- `modelProblems` reports an unknown precision (unless the registry is open) and a non-positive `radiusM`; the audit's
  `unverified-placement` totals add `precision:<id>` beside `placement:<basis>`.
- `PlacementBadge` carries `data-precision`; `renderPrecision={p => precisionLabel(p, language, registry)}` shows it.
- `precisionFacet` (below).

The built-in radii are illustrative typical sizes for drawing, not measurements; they are documented as such.

### Pointers and sources as facets (search)

`./content/search-facets`: `citesFacet` (`cites`: the source ids of an entity's and its names' pointers), `sourceFacet`
(`source`: every source id behind an item, its claims' links and its pointers) and `precisionFacet`. Optional: they are
not in `PROVENANCE_FACETS` (default output unchanged); pass `[...PROVENANCE_FACETS, citesFacet, precisionFacet]`.
Pointers stay out of the reader's full text (`searchDocumentsOf` never reads `cites`; tested).

### Evidence chunks with shared sources (0.19 not done)

`splitEvidence(pack, {sources: 'shared'})` writes the cited sources once, in a chunk of their own (`manifest.sources`,
id `sources`); claim chunks carry none. All chunks together are then the size of one evidence file (+0.1 % against
+17.1 % inline on the benchmark pack). `createEvidenceLoader` fetches the sources chunk once, with the first claims;
it finds sources by id in a map (it scanned every loaded chunk before). `inline` stays the default (each chunk
validates alone).

### TimeText of two-ended spans (0.19 not done)

`TimeText` shows `relativeOlder` / `relativeYounger` through `formatRelativeSpan` ("500 years after the Fall – about
100 years before the Quest"), beside or instead of the bounds as for `relative`; an end without a statement shows its
bound in the calendar (`formatTimeValue`). `data-relative="span"`.

### The slots of a year (toril #10, backlog #164)

`yearSlots(calendar, year, {empty?})` (`./content/days`): the months and festival days of a year with their first day
number, day of year, length and `intercalary`, leaving out slots with no days that year (a leap day in a common year)
unless `empty`. Same results as toril's `src/calendar/harptos.ts` adapter on 200 of 200 years, 2.7× faster.

## Extension points

| Point | Where | What it takes |
|---|---|---|
| precisions | `ContentProfile.placementPrecisions` | `{id, label, rank, radiusM?, description?}`; a profile's id wins over the built-in one |
| frame measures | `WorldFrame.metric` + `frameMetric` | any plane or sphere; consumers ask `frameMetric` before measuring |
| description kinds | `placeDescribed({describers})` | as 0.19.0; the context now has `step(from, bearing, steps)` for directions without distances |
| facets | `FacetDefinition` | the three new ones are ordinary definitions; write others the same way |
| evidence layout | `splitEvidence({sources, chunkOf})` | shared sources combine with any grouping |
| precision display | `PlacementBadge renderPrecision` | any label or glyph per precision id |

## Sizes

`tools/perf/entry-sizes.mjs`, HEAD (e1c9717) → this branch, min / gzip B (unchanged probes and entries omitted):

| Probe | HEAD | branch | Δ gzip |
|---|---:|---:|---:|
| `./content` | 157,807 / 58,460 | 157,918 / 58,476 | +16 |
| `./content/model` | 28,145 / 10,318 | 30,967 / 11,159 | +841 |
| `./content/frames` | 9,315 / 3,533 | 9,507 / 3,610 | +77 |
| `./content/placing` | 13,115 / 5,717 | 14,200 / 5,996 | +279 |
| `./content/evidence-chunks` | 4,525 / 2,084 | 4,908 / 2,258 | +174 |
| `./content/search-facets` | 4,447 / 1,797 | 5,210 / 1,977 | +180 |
| `./content/days` | 5,071 / 2,191 | 5,326 / 2,296 | +105 |
| `./react/model` | 20,022 / 8,463 | 20,946 / 8,779 | +316 |
| `/content/model modelProfile` | 16,835 / 5,932 | 18,194 / 6,369 | +437 |
| `/content/placing placeDescribed, placedRef` | 12,631 / 5,488 | 13,716 / 5,763 | +275 |
| `/content/evidence-chunks splitEvidence` | 3,122 / 1,501 | 3,407 / 1,639 | +138 |
| `/content/evidence-chunks createEvidenceLoader, evidenceChunkOf` | 1,481 / 797 | 1,579 / 834 | +37 |
| `/content/frames frameConverter` | 5,482 / 1,935 | 5,497 / 1,942 | +7 |
| `/react/model PlacementBadge` | 1,725 / 946 | 1,883 / 1,000 | +54 |
| `/react/model NameCard` | 4,787 / 2,095 | 4,945 / 2,149 | +54 |
| `/react/model TimeText, EraList` | 6,452 / 2,873 | 7,207 / 3,117 | +244 |
| `/content/model formatPlacement, placementRadiusM` (new) | — | 1,564 / 702 | |
| `/content/frames frameMetric` (new) | — | 206 / 179 | |
| `/content/search-facets citesFacet, sourceFacet, precisionFacet` (new) | — | 969 / 423 | |
| `/content/days yearSlots` (new) | — | 264 / 217 | |
| `/content/search-facets searchFacetsOf, facetFilter`, `/react/model NestingDiagram`, `./react`, `/site …` | | | ±1–2 (minifier naming) |

Why: `modelProfile` +437 checks precisions (built-in ids only, not the label table: that saved 131 B), frames without
distances and `openFar`; `./content` +16 is `createRegistry` collecting precisions; `frameConverter` +7 refuses a local
plane under a frame without distances. `placeDescribed` +275 is the relative frame and `toward`; `splitEvidence` +138
and the loader +37 are shared sources and the source map. `TimeText` +244 now carries `formatRelativeSpan` and
`formatTimeValue`; `PlacementBadge` and `NameCard` (which shows badges) +54 are `data-precision` and `renderPrecision`.

`tests/unit/shaking-0200-model.spec.mjs` checks that `parseContentPack`, `createRegistry`, the audit, outlines,
`frameConverter`, `nestedLayout`, the model formatters, `placeGroups`, pointers, the default facets, the evidence
loader, `createDayCalendar`/`formatDay`, `PlacementBadge`, `PlacementLegend` and `NameCard` carry none of the new texts
they do not use, that `./content` exports none of the new functions, and gzip ceilings for the new probes. Ceilings
raised: `modelProfile` 6,000 → 6,500 (`shaking-0170-model`, `shaking-0190-model`) and the whole model set 9,500 →
10,000 (`shaking-0170-model`; it measured 9,503). One assertion updated: the list of built-in describers in
`content-model-0190.spec.mjs` now includes `toward`.

## Benchmarks

`bun tools/perf/model-0200.mjs --head <HEAD checkout>`; Bun 1.4.4, Windows; medians of interleaved rounds. Other
agents' builds and browsers ran on the machine at the same time; each comparison runs its sides in the same rounds.

| Case | ms (or as said) |
|---|---:|
| `resolveRelativeTimes`, 5,000 chained: plain / `openFar` / HEAD plain | 2.45 / 2.25 / 3.27 |
| `modelProblems`, 5,000 placed places: no precision / with precision / HEAD | 0.61 / 0.70 / 0.72 |
| audit totals with precisions, 5,000 places | 2.01 |
| placing 22,500 places: `toward` in a relative frame / `beside` in a plane frame | 10.44 / 12.06 |
| facets of `makePack` 5,000: provenance / cites / source / precision / all / HEAD provenance | 16.4 / 5.4 / 14.3 / 5.2 / 28.0 / 18.0 |
| evidence bytes of `makePack` 5,000: inline chunks / shared chunks + sources / one file | 5,190,018 / 4,436,825 / 4,431,277 (+17.1 % / +0.1 %) |
| evidence fetched for 3 claims, then 2 more: inline / shared | 343,483 → 572,267 / 318,796 → 513,510 B |
| `splitEvidence` with SHA-256: inline / shared | 61.2 / 54.5 |
| `TimeText` 1,000: plain intervals / two-ended spans | 2.27 / 4.88 |
| slots of 10,000 years: toril adapter / `yearSlots` (200 of 200 years identical) | 7.45 / 2.72 |

The default paths have no measurable cost (checks, resolver and provenance facets within run-to-run noise of HEAD,
or faster).

## What sites can delete

- lovecraft-atlas: the Dreamlands frame as `plane` + `illustrative` + `unit: 'site unit'` → `metric: false` with its
  stated and inferred placements; the event "when the world was young" can carry its relative statement (`about` +
  `openFar`) instead of none; with `frame: {shape: 'relative'}` and `toward`, placing from "north of" without inventing
  distances.
- scp-atlas (and lovecraft, any "set in our world" site): the precision entity attribute → `Placement.precision`
  (+ `formatPlacement`, `placementRadiusM` for discs, `precisionFacet`, audit totals).
- toril-atlas: the slot loop of `src/calendar/harptos.ts` (`slotDays` + `dayNumber` per slot) → `yearSlots`.
- glorantha-atlas (and any site on 0.19 evidence chunks): `sources: 'shared'` drops the ~17 % repeated sources.
- teyvat, rune-world (pointer sites): a "found in" filter → `citesFacet` / `sourceFacet` instead of a site table.
- hyborian-atlas: `TimeText` now shows its two-ended spans by their anchors.

## Not done

- The site-specific open items of `library-needs.md` that are not content model: traveller's hex lattice (#3, a frame
  helper of its own size; left for a frames/geometry line), rune-world's names-only guard (sitekit), and the rendering,
  label, topology and sitekit items (#155–#157, #160–#172, #174–#181 belong to other lines).
- open-worlds #4 (model checks without closing the vocabulary) needs nothing new: `createRegistry([...], {open: true})`
  already skips the attribute check (`src/content/pack.ts:147`) while `modelProfile` still runs.
- megacity #5, toril #12, westeros #5, glorantha #7 (React for placements, names, verification, locators) are covered by
  0.18.0 `./react/model` (`PlacementBadge`, `NameCard`, `VerificationMark`, `LocatorCite`).
- No map painter draws precision discs yet; `placementRadiusM` gives the radius, the drawing is the render line's.
- `toward` steps on a sphere are great-circle steps of `stepM`; a relative frame is planar (as a plane's region tests).

## Checks run

`bun run check` 0, `bun run build:lib` 0, `bun run test:unit` 0 (1,959 pass, 0 fail). No package
entry was added (entry table unchanged), and no view filtering, painter, `featurePaths` or projection detection was
touched, so the package spec, weakenings and frame-corpus were not run.

</details>
