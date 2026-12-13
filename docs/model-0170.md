# 出处、年代与嵌套

[当前指南 · 内容、出处与检索](guides/content.md) · [手册](README.md)

把引文定位绑定到具体声明。相对事件保存其参照，空间包含与分类父子分别建模。

**验收方法**　分别检查悬空引用、时间循环和互相包含。

## 相关入口

[`./content/model`](guides/content.md#content-model) · [`./content`](guides/content.md#content) · [`./react/model`](guides/ui.md#react-model)

<details>
<summary>历史资料 · Content model: provenance, time and nesting (0.17.0)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Line `lib-model-0170`, from `next` at ad5df2f (0.16.0). Backlog #101, #102 (layered places, realms, relative ages),
#106 (names by language), #108 and #112 (names-only packs), #109 (locators, schematic frames, nesting diagrams),
#111 (placement status), and the content items of the new-world sites' `docs/library-needs.md` (glorantha 6–7, nirn
1–3, teyvat 4, rune-world 3, dune 6, westeros 4). The other parts of those backlog items (masks, painters, winding,
`maxDeviation`, line picking, graticules) belong to the geometry and render lines and are not touched here.

What 0.16.0 already had, and was only extended: name records with their standing and attesting claims (`NameRecord`,
`namesIn`, `displayNameStanding`, `editorial-name` in the audit; commit 3b82237), nested frames with links
(`./content/frames`, #75), `Claim.verbatim` and `nonEntityRefs` (#99, #92).

One new entry and new optional fields:

| Entry | What | min B | gzip B |
|---|---|---:|---:|
| `./content/model` (all of it) | checks (`modelProblems`, `modelProfile`, `modelRules`), `resolveRelativeTimes`, `relativeInterval`, `formatRelativeTime`, `formatLocator`, placement helpers, `eraInterval`, `checkOrdinalCalendar`, `realmTree`, `placeStacks`, `nameRecordsFrom`, `PLACEMENT_BASES`, `LOCATOR_KINDS`, `textPolicyProblems` | 22,834 | 8,446 |
| `./content/model` `modelProfile` alone | | 14,190 | 5,165 |
| `./content/model` `formatLocator, formatRelativeTime` | | 2,841 | 1,446 |
| `./content/frames` `nestedLayout, frameTree` | added to the existing entry | 1,746 | 917 |

Without the new fields every function of `./content` gives what it gave, to the byte: 22 outputs (validation, audit
with and without options, outlines, serialization, merge, split, fill, search documents, `formatTime`) of HEAD and of
this branch compared on two synthetic packs (`makePack` 300 and 120 entities) are identical.

## Where the code lives, and why

The fields are types of `./content`. Everything that checks, resolves or formats them is in `./content/model`, and it
reaches validation and the audit through extension points that already existed or are new and generic:

- **validation**: `modelProfile` is a `ContentProfile` whose `PackValidator` is `modelProblems`. Compose it into a
  world (`defineWorld({profiles: [coreProfile, modelProfile, ...]})`) or a registry, and `validateContentPack` checks the
  new fields. A pack validated without it is checked as before; only a pack that **declares** a text policy is
  reported (`textPolicy: checked only with orbcraft.model ...`), because the policy is a promise that must not pass
  unchecked. `PackValidator` now also receives the validation options (`world`).
- **audit**: `AuditRule` (new, generic): a code, a severity, and any of `check` (findings), `totals`, `coverage`. Rules
  come from `AuditOptions.rules` or `ContentProfile.auditRules` (with `AuditOptions.registry`). `modelRules` are five
  such rules.
- **in `./content` itself** (what correctness needs wherever packs travel): outlines strip a placement to its basis
  (its claims and note are evidence and long text), outlines, chunks and fills carry `textPolicy`, a merge keeps it only
  when all packs agree (else a conflict), the shared reference walker counts placement claims as used, the audit treats
  realm parents and relative-time anchors as references (`dangling-ref`, `orphan-entity`), `claims.located` accepts a
  locator, `checkPosition` does not demand longitude and latitude in a schematic frame, `defineWorld` requires a
  schematic frame to be illustrative, `frameDistanceM` refuses it, and `formatTime` shows ordinal eras by name.

Sizes of the probes of `tools/perf/entry-sizes.mjs`, HEAD (ad5df2f) → this branch, min / gzip B:

| Probe | HEAD | branch | Δ gzip | Why |
|---|---:|---:|---:|---|
| `/content parseContentPack, indexChronoScale` | 32,599 / 12,244 | 32,851 / 12,340 | +96 | text-policy guard, schematic positions, options to validators |
| `/content auditContentPack` | 11,022 / 3,768 | 11,945 / 4,092 | +324 | `AuditRule` runner, realm and anchor references, locator in `claims.located` |
| `/content outlineContentPack` | 2,124 / 870 | 2,589 / 1,035 | +165 | placement stripping, `textPolicy` carried |
| `/react/content TimeAxis` | 9,772 / 4,169 | 9,958 / 4,246 | +77 | ordinal eras in `formatTime` |
| `./react/content` (whole) | 27,596 / 10,767 | 27,970 / 10,924 | +157 | the same, through `formatTime` |
| `./content` (whole, `export *`) | 152,833 / 56,769 | 155,945 / 57,750 | +981 | the above, the registry's new maps, `eraAt`, `MODEL_PROFILE` |
| `./content/frames` (whole) | 3,881 / 1,482 | 5,617 / 2,268 | +786 | `nestingTree`, `frameTree`, `nestedLayout` |
| every other probe and entry | | | 0 | |

`tests/unit/shaking-0170-model.spec.mjs` checks that `parseContentPack`, `auditContentPack`, outlines, search,
`formatTime`/`defineWorld` and `frameToParent`/`frameConverter` carry no text of `./content/model`, that `./content`
exports none of its functions, that `modelProfile` does not bring the resolvers, formatters or name tables, and the
gzip ceilings above.

## The fields

### Placement (#111): how a position or boundary was arrived at

```ts
type PlacementBasis = 'measured' | 'stated' | 'inferred' | 'schematic' | 'unverified' | (string & {})
interface Placement {basis: PlacementBasis; note?: LocalizedText; claims?: string[]}
```

On `PlaceRef` (entity places and leg anchors), `AreaRef`, `ContentEvent` (its footprint), `RegionLayer` (default for its
regions) and `Region`. Each basis has a `nature` from the same layers as claims (`measured` scientific; `stated`,
`inferred`, `unverified` editorial; `schematic` illustrative) and a `rank`. `modelProblems` reports an unknown basis
(unless the registry is open), a scientific basis in a frame whose nature is not `measured`, anything but an
illustrative basis in a schematic frame, and unknown claims. The audit (`modelRules`) adds `placement:<basis>` totals
and lists `unverified-placement` (info). Helpers: `regionPlacement(layer, region)`, `comparePlacements`,
`placementLabel`, `placementBasis`. Profiles add bases: `placementBases: [{id, label, nature, rank}]`.

### Citation locator (#109): where in a source

`ClaimLink.locator: CitationLocator` with `kind` `book` (volume, part, chapter, section, page), `game` (area, quest,
item, version), `page` (title, revision, anchor), `url` (url, accessed), `map` (sheet, grid), a free localised `text`
("world map", "zone of the same name"), `checked` (the editors looked the place up) and `extra` for custom kinds.
Each kind declares `anyOf` / `required` fields; `modelProblems` checks them, URLs and access dates. `formatLocator`
writes "vol. 2, ch. 7, p. 113" / 「第2卷，第7章」. The audit counts a link with a locator as located and reports
`locators.checked` coverage. Profiles add kinds with their own `format`: `locatorKinds: [{id: 'wiki', required:
['title', 'revision'], format}]`. This replaces storing pointers in `pages` (nirn) and the `works`/`where`/`status`
attributes of glorantha.

### Names-only packs (#108, #112)

`ContentPack.textPolicy: {mode: 'names-only', maxLine?: number}` (default 80). `textPolicyProblems(pack, policy?)`
reports entity `summary` and `body`, event `summary`, relation `explanation`, name and placement notes, link quotes and
quoted claims as reader text, and any name, title, label, alias, edition, node label or text attribute with a line
break or longer than `maxLine`; claim statements must be one line of any length (notes on how the map was drawn).
Validation (with `modelProfile`) and the audit (`names-only`, error) report the same list; outlines, chunks and merges
carry the policy. A site can check a pack before declaring the policy: `textPolicyProblems(pack, {mode: 'names-only'})`.

### Names by language (#106)

`NameRecord.verification: 'verified' | 'unverified'` (unset: nothing said); the audit lists `unverified-name` (info).
`nameRecordsFrom(table, {standing, source, attest?, claimId?})` builds the records and the claims that attest the
official and published ones from a table `{ref: {en: 'Mondstadt', 'zh-Hans': '蒙德', ja: {text, verification, locator}}}`,
so that validation's "an official name needs a claim" holds by construction; a name that needs a claim and has no
source is a problem, not a silent gap.

### Time (#101, #102)

- **Eras with an order and no years.** `Calendar` kind `ordinal`: `{id, kind: 'ordinal', label, eras: [{id, name,
  older, younger}]}`, oldest first; the axis spans only order the eras. `eraInterval(calendar, 'green', 'storm')` gives
  an interval with `basis: 'ordinal'` (new `AgeBasis`) and the calendar as `display`; `formatTime` writes "Green
  Age–Storm Age" (never a duration); `eraAt` finds the era of a value. `checkOrdinalCalendar` and `modelProblems`
  report eras out of order or overlapping and ordinal intervals outside every era or in a system with no ordinal
  calendar. Year-count calendars sit beside it in the same system (`preferred` picks).
- **Relative ages.** `AgeInterval.relative: {anchor: ref | {value}, direction: 'before' | 'after', amount, approx:
  'exact' | 'about' | 'more-than' | 'less-than', tolerance?, upTo?, wording?}` keeps "一千多年前" as said; the stored
  bounds are its resolution (`relativeInterval`: widest reading, `more-than` without `upTo` leaves the far bound open
  with its known limit). `resolveRelativeTimes(pack, {resolveAnchor?})` sets every relative interval from its anchor,
  resolving anchors that are relative themselves in dependency order, reporting cycles and missing anchors, sharing
  unchanged items. `modelProblems` reports bounds that differ from the statement, so a re-dated anchor cannot go stale
  unnoticed. Resolved bounds are ordinary numbers: `createTimeIndex` and the other indexes work on them unchanged.
  `formatRelativeTime` gives the source's wording or "more than 1,000 years before the Sundering" /
  「大分裂之前1,000多年」.

### Realms, schematic frames, layered places (#102, #109)

- `WorldFrame.shape: 'schematic'`: a diagram (the realms of the Aurbis, the tiers of the sky). Positions are diagram
  units, no distances (`frameDistanceM` throws), no projection; `defineWorld` requires `nature: 'illustrative'`.
- `ContentEntity.realm: {frame?, within?, relation?}`: a place on no map. Its places must be in its own frame or in
  schematic frames. The audit follows `within` as a reference and does not call a nested realm an orphan.
  `realmTree(pack)` gives the nesting (with a non-realm parent as the root of its realms).
- `PlaceRef.level: {index, label?}`: stacked places at one position (Piltover above Zaun). `placeStacks(entities)`
  groups them, lowest first, for one marker per stack and a list of levels.
- `./content/frames`: `nestingTree(items, idOf, parentOf)` (cycles cut, missing parents become roots), `frameTree`, and
  `nestedLayout(roots, {layout: 'rings' | 'boxes', size, padding, header, weight})`: layout data (annulus sectors or
  nested rectangles, pre-order) for a realm or frame diagram; no rendering.

## Extension points (third parties add implementations without changing the library)

| Point | Where | What it takes |
|---|---|---|
| placement bases | `ContentProfile.placementBases` | `{id, label, nature, rank}`; the registry's definition of an id wins |
| locator kinds | `ContentProfile.locatorKinds` | `{id, label, anyOf?, required?, format?}` |
| field validators | `ContentProfile.fieldValidators` | `{target: 'entity' \| 'place' \| 'event' \| 'region' \| ..., field (or 'attributes.x'), required?, check(value, item, {pack, registry, path})}`; run by `modelProblems` |
| audit rules | `AuditOptions.rules`, `ContentProfile.auditRules` | `{code, severity, check?, totals?, coverage?}` |
| whole-pack checks | `ContentProfile.validators` (`PackValidator`, now also given the options) | as before |
| text policies | `textPolicyProblems(pack, policy)` | a site keeps stricter rules (fixed claim notes) as an `AuditRule` or `PackValidator` |

## Benchmarks

Bun 1.4.4, Windows, synthetic `makePack({entities: 5000})` (18,254 claims, 1,000 events, 4,000 relations); medians.
HEAD (its `src` extracted with `git archive`) and the branch run interleaved, 30 rounds each after 10 warm-up rounds;
the rest 15 runs after two warm-ups.

| Case | ms |
|---|---:|
| `validateContentPack`, pack without new fields: HEAD / branch | 10.15 / 9.47 |
| `auditContentPack`, same: HEAD / branch | 30.22 / 27.66 |
| `outlineContentPack`, same: HEAD / branch | 2.49 / 2.45 |
| `validateContentPack` with `modelProfile`, every new field used (placements, 6,085 locators, 1,430 name records, 100 realms) | 13.20 |
| `modelProblems` alone, same pack | 2.84 |
| `auditContentPack` with `modelRules`, same pack | 18.27 |
| names-only guard: glorantha's `scripts/map-only.ts` walk, reproduced / `textPolicyProblems` | 21.73 / 4.69 (4.6×) |
| `resolveRelativeTimes`, a chain of 5,000 anchors (each entity dated from the previous) | 3.07 |
| `resolveRelativeTimes`, already resolved (nothing copied) | 1.51 |
| `nestingTree` / `nestedLayout` rings / boxes, 20,000 nodes | 6.19 / 1.87 / 1.72 |
| `realmTree` (100 realms of 5,000 entities) / `placeStacks` (5,000 entities) | 0.83 / 0.51 |
| `nameRecordsFrom`, 5,000 entities × 3 languages | 1.62 |

The default paths have no measurable cost (within run-to-run noise). `textPolicyProblems` visits the fields it knows
instead of every key of every object, and builds paths only for findings.

## What sites can delete

- glorantha-atlas: `scripts/map-only.ts` `mapOnlyProblems` (keep only its fixed-claim-notes rule, as an `AuditRule`);
  the `provenance`/`works`/`where` attributes and `data/provenance.ts` statuses → claims with `locator` (`checked`),
  editorial name standing; the hand-drawn cosmos tiers → a schematic frame, `realm`, `realmTree` + `nestedLayout`.
- dune-atlas, westeros-atlas: the "carries setting text (map-only mode)" throw in `scripts/build-content.ts` →
  `textPolicy: {mode: 'names-only'}` with `modelProfile`.
- nirn-atlas: locators stored in `pages` → `locator: {kind: 'game', text}`; realm frames declared as illustrative
  planes with `unit: 'diagram'` → `shape: 'schematic'`; the about page's hand-written SVG nesting → `frameTree` /
  `realmTree` + `nestedLayout`.
- teyvat-atlas: the standing-table boilerplate for name records and attesting claims → `nameRecordsFrom`.
- rune-world-atlas: "one region with two places" for Piltover/Zaun → `PlaceRef.level` + `placeStacks`.
- serina-atlas: its placement field → `Placement`.

## Not done

- Search indexes no new field (realm entities and name records are searched as before; locators are evidence, not
  reader text). `placeStacks` is the hook for showing a stack from a search hit.
- No React component shows placements, locators or verification yet (`NameList` shows standings as in 0.16.0).
- `defineWorld` does not check ordinal calendars; `modelProblems` checks the pack's time system.
- Relative times are resolved into stored bounds; the time indexes do not resolve anchors themselves.
- Region labels, masks, sea borders, winding and partitions of #102/#106/#108/#109/#111/#112 are the geometry and
  render lines' work.

</details>
