# 地图中的放置依据

[当前指南 · 内容、出处与检索](guides/content.md) · [手册](README.md)

将记录的精度与地图显示符号分开。文字推断的位置保留原始描述和方法。

**验收方法**　关闭辅助图层后仍应能从详情查看依据，缺少坐标的记录仍可检索。

## 相关入口

[`./content/model`](guides/content.md#content-model) · [`./content`](guides/content.md#content) · [`./react/model`](guides/ui.md#react-model)

<details>
<summary>历史资料 · Content model and map-only tools (0.19.0)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Line `lib-model-0190`, from `next` at 72473b7. Backlog #115, #119, #129, #131, #135, #137, #139, #141, #144, #153 (the
adoption feedback of glorantha, teyvat, rune-world, snaiad, serina, nirn and hyborian on 0.17.0). Checked against
`next` first: none of them was covered (no source pointer without a claim, no locator in outlines, no evidence
companion of an outline, no layout by side, no checks of `nestedLayout` lengths, no two-ended relative time, no place
shape, no reader text for placement bases, `placeStacks` only returns stacks).

Two new entries, one new function in an existing entry, new optional fields; packs without the new fields give what
they gave (the outline of `makePack({entities: 5000})` is byte-identical to HEAD's; all earlier tests pass unchanged
except two size ceilings, below).

## What is new

### Placing from descriptions (#135): `./content/placing`

`placeDescribed(items, {regions, frame, describers?, nameOf?, pullIn?, minSeparationM?, round?})` places points from
descriptions in words, for map-only atlases that must not copy a publisher's coordinates:

| kind | description |
|---|---|
| `centre` | the region's label point |
| `tenths` | `across` tenths of the region's extent from its west end, `up` from its south end (0–10, fractions allowed) |
| `beside` | `distanceM` metres at a `bearing` (16 compass points or degrees) from another place |
| `between` | at share `t` on the line (plane) or great circle (sphere) between two places |
| `stacked` | at the point of another place, `level` levels above (negative: below) |
| `at` | a position the work gives (basis `stated`) |

Each point carries a `Placement` (`inferred` unless the item or description says otherwise, the item's `claims`) whose
`note` is the description written out in English and Chinese ("about 40 km north-east of Noxus" / 「诺克萨斯东北约40公里」),
so a reader can trace how it was arrived at. Plane frames take `unitM` (metres per unit), sphere frames an explicit
`radiusM` (degrees, great-circle destination). A point outside its region is pulled towards the region's label point
(15 % per step, 40 steps, as rune-world does; `pullIn: false` reports it). Unknown regions or places, cycles,
malformed descriptions and, with `minSeparationM`, two unstacked places on one spot are returned as `problems` (the
site's code threw on the first); the other places are still placed. `placedRef(point, {frame, ref})` gives the
`PlaceRef`; `lineAnchor(line)` the midpoint by length of a line, for a line place's `position`.

### Source pointers without claims (#139, #131)

- `ContentEntity.cites` and `NameRecord.cites: SourcePointer[]` (`{source, locator?}`): where a thing is found, one
  pointer per entity or name, without one claim per entity. `modelProblems` checks the source id and the locator; the
  shared reference walker counts them as source use (the audit's `unused-source`, `splitContentPack` carries the
  source with the item).
- Outlines keep `cites` and the sources they point at (pointers, not evidence); `outlineContentPack(pack, {locators:
  true})` also turns the located links of the claims it drops into `cites` on the entity (its own and its places'
  claims) and on each name record (its claims), each pointer once.
- `./content/model`: `sourcePointers(entity, claims?)` lists an entity's own, its names' and (given the claims) its
  claims' pointers with where each came from; `formatSourcePointer(pointer, {sources, language})` writes
  "Guide, ch. 3, p. 41" / 「Guide，第3章，第41页」.

### Evidence beside an outline (#119): `./content/evidence-chunks`

`splitEvidence(pack, {buckets?, targetClaims?, chunkOf?, subjects?})` writes the claims and their sources as chunks
(`<pack>#evidence-<id>`, each a pack that validates alone and fills an outline through `fillContentOutline`) and an
`orbcraft.evidence-manifest/v1`. The default scheme needs no index: a claim is in chunk `evidenceBucket(id, buckets)`
(FNV-1a 32 over the id's UTF-16 code units, modulo the bucket count; ~400 claims a chunk), so the manifest holds the
bucket count and each chunk's bytes and SHA-256. `subjects: true` adds ref → chunks. `createEvidenceLoader(manifest,
fetchChunk)` gives `claims(ids)` and `about(ref)` with the cited sources; each chunk is fetched once (concurrent calls
share it, a failed fetch is retried next time). The page that reads evidence does not carry the writer (no digest, no
serialization: 797 B gzip).

### Place shapes (#141)

`PlaceRef.geometry?: LineString | MultiLineString | Polygon | MultiPolygon` (frame coordinates): a mountain range or a
river is one place with one `placement`; `position` stays its anchor (marker, label, `placeStacks`, nearest searches
keep working). `modelProblems` checks the shape (`placeGeometryProblem`).

### Places grouped by position (#137)

`placeGroups(entities, {epsilon?, filter?})`: every place grouped by position, singletons included, stacks lowest
level first, in the order of their first place: one group is one marker. `placeStacks` is the same grouping keeping
only stacks (unchanged results).

### Placement explanations for readers (#129)

`PlacementBasisDefinition.description?: LocalizedText` (profiles), built-in `PLACEMENT_DESCRIPTIONS` (en, zh for the
five bases) and `placementDescription(basis, language, registry)`. `PlacementLegend` (`./react/model`) takes
`describe={basis => placementDescription(basis.id, language, registry)}`; without it nothing changes and the legend
does not carry the texts.

### Two-ended relative spans (#153)

`AgeInterval.relativeOlder` / `relativeYounger`: each end stated relative to its own anchor ("from five hundred years
after the Cataclysm to the fall of Acheron"). The older bound is the older bound of the reading of `relativeOlder`, the
younger the younger bound of `relativeYounger` (widest readings, open far ends stay open); an end without a statement
keeps its stored bound. `resolveRelativeTimes` resolves them in dependency order (an end anchored on a span resolves
that span first); `modelProblems` reports stale bounds, crossing ends and `relative` given together with them; the audit
follows both anchors; `relativeBounds(time, anchorOf)` and `formatRelativeSpan(time, {anchors, language})` ("500 years
after the Cataclysm – about 100 years before the Fall" / 「大灾变之后500年至陷落之前约100年」).

### Nesting layouts (#144, #115): `./content/frames`

- `padding` and `header` (`NestLength`) are a share of a box's smaller side, or `{abs: n}` in the units of `size`. A
  share that leaves no room (padding ≥ 0.5, header ≥ 1, both together ≥ 1, negative) throws a `RangeError` that says
  `pass {abs: 8}` instead of laying out empty boxes. Valid options give the same cells as before.
- `sectionLayout(roots, {size, padding, header, weight, side})`: a cosmology in section. Children `above` or `below`
  their parent (`side`, default the item's `realm.relation`, so `realmTree` output works as is) are bands over and under
  its band, the nearest first; the others are boxes side by side inside it. Cells carry `side`.
- `NestingDiagram` takes `cells` laid out beforehand (`sectionLayout` or any layout of one's own), so the diagram does
  not carry the section code when it is not used.

## Extension points

| Point | Where | What it takes |
|---|---|---|
| description kinds | `placeDescribed({describers})` | `{resolve(where, context), describe(where, language, name, region)}`; the context gives regions, extents, label points, places already placed, the frame's destination and distance |
| evidence grouping | `splitEvidence({chunkOf})` | any claim → chunk id (by subject, source, page); the manifest then carries the index |
| chunk transport | `createEvidenceLoader(manifest, fetchChunk)` | any fetch (content-addressed URL from `sha256`, a cache, a worker) |
| placement explanations | `PlacementBasisDefinition.description` on a profile | localised text; wins over the built-in one |
| locator kinds in pointers | `ContentProfile.locatorKinds` | as for claim links (checked and formatted the same way) |
| section sides | `sectionLayout({side})` | any node → `above` / `below` / other |
| diagram layouts | `NestingDiagram({cells})` | any rectangles or (with `layout: 'rings'`) annulus sectors |

## Sizes

`tools/perf/entry-sizes.mjs`, HEAD (72473b7) → this branch, min / gzip B:

| Probe | HEAD | branch | Δ gzip |
|---|---:|---:|---:|
| `./react/model` | 19,130 / 8,061 | 20,022 / 8,458 | +397 |
| `./content` | 156,714 / 58,043 | 157,767 / 58,436 | +393 |
| `./content/frames` | 5,617 / 2,268 | 7,657 / 3,052 | +784 |
| `./content/model` | 22,834 / 8,446 | 28,145 / 10,317 | +1871 |
| `./content/placing` (new) | — | 13,115 / 5,717 | |
| `./content/evidence-chunks` (new) | — | 4,525 / 2,084 | |
| `/content/model modelProfile` | 14,302 / 5,165 | 16,835 / 5,932 | +767 |
| `/content/placing placeDescribed, placedRef` (new) | — | 12,631 / 5,488 | |
| `/content/evidence-chunks createEvidenceLoader, evidenceChunkOf` (new) | — | 1,481 / 797 | |
| `/content/evidence-chunks splitEvidence` (new) | — | 3,122 / 1,501 | |
| `/content/frames sectionLayout` (new) | — | 2,080 / 989 | |
| `/content/model placeGroups` (new) | — | 688 / 401 | |
| `/content/model placementDescription` (new) | — | 1,008 / 706 | |
| `/content/model sourcePointers, formatSourcePointer` (new) | — | 2,510 / 1,206 | |
| `/content auditContentPack` | 11,945 / 4,092 | 12,103 / 4,139 | +47 |
| `/content outlineContentPack` | 2,589 / 1,035 | 3,482 / 1,418 | +383 |
| `/content/frames frameConverter` | 3,824 / 1,455 | 3,824 / 1,456 | +1 |
| `/react/model LocatorCite` | 3,179 / 1,582 | 3,179 / 1,584 | +2 |
| `/react/model TimeText, EraList` | 6,452 / 2,874 | 6,452 / 2,873 | -1 |
| `/react/model NestingDiagram` | 4,398 / 2,270 | 5,119 / 2,591 | +321 |
| every other probe and entry | | | 0 |

Why: `/content outlineContentPack` +383 keeps the sources that `cites` point at and the `locators` option (#131);
`auditContentPack` +47 follows both span anchors; `./content` +393 is those two and the reference walker. `modelProfile`
+767 checks spans, pointers and shapes. `NestingDiagram` +321 is the length checks of `nestedLayout` (#144) and the
`cells` prop; `./react/model` +397 adds `PlacementLegend describe`. `./content/frames` +784 is `sectionLayout` and the
checks. The ±1–2 B of `frameConverter`, `LocatorCite`, `TimeText` are minifier naming (same byte count or same code).

`tests/unit/shaking-0190-model.spec.mjs` checks that `parseContentPack`, outlines, the audit, `splitContentPack`,
`frameConverter`, `nestedLayout`, the model formatters, `NestingDiagram` and `PlacementLegend` carry none of the new code
they do not use, that `./content` exports none of the new functions, and the gzip ceilings. Two ceilings of
`shaking-0170-model.spec.mjs` were raised: `nestedLayout, frameTree` 1,100 → 1,300 (the length checks of #144, +141 B)
and the whole model set 9,000 → 9,500 (two-ended spans, pointers and shapes in checks and resolver).

## Benchmarks

`bun tools/perf/model-0190.mjs --head <HEAD checkout>`; Bun 1.4.4, Windows; medians of interleaved rounds. Other agents'
builds and browsers ran on the machine at the same time; each comparison runs its two sides in the same rounds.

| Case | ms (or as said) |
|---|---:|
| placing 22,500 places (30 × 30 regions): rune-world `placing.ts` / `placeDescribed` (`round: 2`) | 42.20 / 42.42 |
| identical points, rune-world / `placeDescribed` (5,720 pulled in) | 22,500 / 22,500 |
| one-spot check: rune-world's all pairs on 4,000 places / grid of `minSeparationM` on 22,500 | 146.1 / 26.5 |
| placing 22,500 places on a sphere (great circles, explicit radius) | 43.10 |
| evidence of `makePack` 5,000 (18,027 claims): chunks / largest chunk / manifest with subjects | 46 / 120,050 B / 213,998 B |
| bytes fetched for 3 claims / one evidence file | 335,650 / 4,194,501 B |
| `splitEvidence`, 18k claims (with SHA-256 of each chunk) | 79.70 |
| parse one evidence file / one chunk | 17.15 / 1.85 |
| `outlineContentPack` 5,000 entities, no new fields: branch / HEAD (output identical) | 3.80 / 3.60 |
| `outlineContentPack({locators: true})`, 9,000 located claims | 16.85 |
| `modelProblems`, 5,000 entities with `cites` | 6.63 |
| groups by position, 6,000 places: `placeStacks` + the site's merge / `placeGroups` | 2.72 / 2.02 |
| `nestedLayout` boxes 20,000 nodes: branch / HEAD | 2.49 / 2.32 |
| `sectionLayout` 20,000 nodes (above, below, inside) | 2.54 |
| `resolveRelativeTimes`, 5,000 chained two-ended spans / already resolved | 3.16 / 1.73 |

The default paths have no measurable cost (outline and boxes within run-to-run noise of HEAD under the machine's
load).

## What sites can delete

- rune-world-atlas: `scripts/placing.ts` (about 120 lines) → `placeDescribed` (`round: 2` gives its points to the
  last digit: 22,500 of 22,500 identical in the benchmark) + `placedRef`; the feature `pointer` attributes →
  `ContentEntity.cites`; the merge of `placeStacks` with the unstacked places → `placeGroups`.
- teyvat-atlas: the `pointer` attribute stored beside the locator → `cites`, or `outlineContentPack({locators: true})`.
- glorantha-atlas: `evidence.json` and the lookup by `name:<ref>:<language>` → `splitEvidence` + `createEvidenceLoader`;
  the hand-drawn section of the planes page → `sectionLayout` (+ `NestingDiagram cells`).
- snaiad-atlas: one `PlaceRef` per control point of a range or river → one `PlaceRef` with `geometry` and
  `position: lineAnchor(line)`.
- serina-atlas: the hand-written basis explanations → `placementDescription` / `PlacementLegend describe`.
- hyborian-atlas: its own numeric axis of ages → `relativeOlder` / `relativeYounger` + `resolveRelativeTimes`.
- nirn-atlas: nothing to delete; its shares (0.025, 0.11) are valid, and `{abs}` is there for pixel insets.

## Not done

- Search does not index `cites` (pointers are not reader text); `fillContentOutline` replaces an outlined entity with
  its full form, whose claims hold the locators again.
- Evidence chunks repeat the sources their claims cite (all chunks together are ~24 % larger than one evidence file in
  the benchmark); a page fetches only the chunks it needs.
- Region tests of `placeDescribed` on a sphere are planar in longitude and latitude, as regions are stored after
  `splitAtAntimeridian`; rings around a pole are not supported.
- `TimeText` of `./react/model` shows a two-ended span by its bounds; it does not yet call `formatRelativeSpan`.

## Checks run

`bun run check` 0, `bun run build:lib` 0, `bun test tests/browser/package.spec.mjs` (Playwright, one worker) 0,
`bun run test:unit` 1: 1,854 pass, 1 fail, the fail being `content-audit-0160.spec.mjs` "lovecraft-atlas: quotations
and works", which reads `D:/repo/lovecraft-atlas`'s current pack and fails on HEAD (72473b7) the same way; nothing of
this line is involved. No view filtering, painter, `featurePaths` or projection detection was touched, so weakenings
and frame-corpus were not run.

</details>
