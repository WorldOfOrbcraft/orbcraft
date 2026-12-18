# 名称与投影分块

[当前指南 · 构建、站点与测量](guides/tools.md) · [手册](README.md)

目录和界面以稳定 ID 关联，本地化名称按需读取。地图公式按子路径导入。

**验收方法**　切换语言时保持投影与选中项不变，检查是否误加载全部公式。

## 相关入口

[`./bundler`](guides/tools.md#bundler) · [`./projections`](guides/map.md#projections) · [`./content`](guides/content.md#content)

<details>
<summary>历史资料 · Names by id, one chunk for each projection, no chunk of d3's small parts</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Four reports from the sites on 0.15.3, and what this changes:

- **`projectionNames` does not tree-shake.** It is one array of 50 objects; a menu of a few names paid for all of
  them: Arda's map chunk +1.5 kB gzip, Azeroth +1.2 kB, Stellaris's entry pages +1.4 kB, Warhammer's map page
  +1.4 kB. Several sites copied the names out by hand or generated them at build time.
- **`/projections/<id>` took two requests on first use.** Every map shared a 535 B chunk of definition code, and the
  azimuthal four another 421 B (Solar).
- **`splitModules()` made chunks of a few bytes.** A 139 B chunk on Stellaris's galaxy page, a 34 B chunk of
  `Math.abs` on Solar's 3D view, each one more request.
- **`splitModules()` cost Solar 87 ms of `vite build`**, where `docs/bundling.md` said about 30 ms.

## The contract

### Names by id

```ts
import {mollweideName, robinsonName, type ProjectionName} from '@dajiaohuang/orbcraft' // also from /projections
const mollweideName: ProjectionName // {id: 'mollweide', name: {en: 'Mollweide', zh: '摩尔威德'}, family, properties}
const projectionNames: readonly ProjectionName[] // the 50 constants, in the order of the catalogue
```

- There is one constant for each of the 50 projections, named after its id in camel case with `Name`
  (`equal-earth` → `equalEarthName`, `eckert-4` → `eckert4Name`, `mt-flat-polar-quartic` →
  `mtFlatPolarQuarticName`).
- `projectionNames` holds the same objects (`projectionNames[19] === mollweideName`) and stays as it was: the
  core five, then the 45 of `/projections`, in catalogue order. A unit test holds every constant to its entry of
  the table and the table to the catalogue's definitions.
- A page that imports some constants carries those and no other. A page that imports the table carries all 50.

Why constants and not an entry for each name (`/projections/<id>/name`) or `projectionName(id)`:

- A function of an id needs the table, so it does not tree-shake.
- An entry for each name is a module. A page that loads its menu on demand would load six modules for six names,
  and the export pattern `./projections/*` already names the 45 maps.
- Constants tree-shake under Rollup, Rolldown and Bun (measured below and in `docs/entry-sizes.md`), cost
  nothing where unused, and need no new entry. A page that wants the names off its first screen imports them in the chunk it loads later.

### `/projections/<id>`: one chunk

- **Bounds.** Each definition of the catalogue carries its bounds as numbers: `measureUnitBounds(create,
  latitudeRange)` rounded outward to 11 significant digits. They used to be measured when first asked for, by
  code that every definition shared (`projections/define.js`). The bounds hold the measured ones and differ from
  them by less than 1e-9 relative. A unit test measures all 44 again; transverse Mercator keeps its square of 2π.
  The 0.15.3 closed forms of `fitZoom` still hold to 9 digits.
- **The azimuthal four.** Lambert azimuthal equal-area, azimuthal equidistant, stereographic and gnomonic used to
  share `projections/azimuthal.js`. All four now use D3's raw projections directly for rendering and culling.
  With normal grouping, `splitModules()` places the D3 forward and inverse azimuthal factories in one part.
  The orthographic map already uses the inverse. Exact splitting (`minPartSize: 0`) leaves the factories apart.
  The package build also inlines the registry's `registerEntry` in each of the 74 lazy projection modules.
  Source consumers call that same function. Its diagnostics stay out of the first screen in the packaged build.
  In the local `tools/perf/lazy-projections.ts` comparison, two lazy azimuthal entries fell from 1,122 to
  815 bytes combined (gzip). Their map page grew by 7 bytes and the page without lazy maps stayed at 11,931.
- **Imports.** An entry `/projections/<id>` imports only `core/projectionRegistry.js`,
  `core/frames.js` for a map with a frame, and d3. On a map page these are in the importer's chunk already,
  so the entry is one chunk. `tests/unit/package-layout.spec.ts` holds the module list.
- **What is unchanged.** `measureUnitBounds` and `measuredBounds` stay exported from `/projections` for custom
  definitions. `definition` is the same object as in `/projections`. The entries export `definition`,
  `register` and, for the eight maps with one, their frame.

A map of d3-geo-projection (Mollweide, Robinson, Winkel Tripel and the others) still takes a second chunk on
first use when a page loads two or more of them separately: d3-geo-projection's own `src/math.js` (214–250 B
gzip), which all of its projections import and which nothing on the first screen uses. orbcraft cannot remove it
without copying d3-geo-projection. A page that loads only one such map, or loads them together, takes one chunk.

### `splitModules()`: small parts as one

```ts
splitModules({minPartSize?: number}) // default DEFAULT_MIN_PART_SIZE = 100 (bytes of source); 0 splits as 0.15.3 did
isSplitPart(id: string): boolean     // `…/d3-geo.mjs?orbcraft-split=12`
splitSource(id: string): string | null // `…/node_modules/d3-geo/dist/d3-geo.mjs`
```

- **What merges.** After the split, parts smaller than `minPartSize` bytes of source, which read no other
  part except such small ones, become one part: d3's constants (`epsilon`, `pi`, `halfPi`), aliases
  (`var abs = Math.abs`) and one-line helpers (`asin`, `acos`). They were one module, `math.js`, in d3's sources.
- **Why they made chunks.** A bundler gives each module the chunk of the entries that use it. Alone, a part that
  two lazy features use, and that a third uses differently, is a chunk of its own: Solar's 34 B of `Math.abs`,
  Stellaris's 139 B of `halfPi`, `asin` and `epsilon²`. Merged, the parts are one module that most of d3 uses. It
  sits in the first chunk that uses d3, or, where the first screen uses none, in the chunk the lazy features
  share.
- **What stays the same.** Each binding is still declared once, in one part. A part that declares nothing
  (it runs for its effects from the facade) is not merged. With `minPartSize: 0` the split is byte for byte
  0.15.3's (compared on d3-geo, d3-array and d3-geo-projection's index).
- **Part ids are an interface.** A part's id is the id of the module it came from, `?orbcraft-split=` and a
  number. Evo's `codeSplitting` group matches `d3-geo.mjs(\?orbcraft-split=\d+)?$`, and that pattern still
  matches. The number of a part is not part of the interface: it changes with the split and with
  `minPartSize`. `isSplitPart` and `splitSource` are the supported way to match parts, for example to keep all
  of d3-geo with a route's group:

  ```ts
  import {splitModules, splitSource} from '@dajiaohuang/orbcraft/bundler'
  const d3geo = (id: string) => /[\\/]d3-geo[\\/]dist[\\/]d3-geo\.mjs$/.test(splitSource(id) ?? id)
  // Vite 8: build.rolldownOptions.output.codeSplitting.groups: [{name: 'map', test: d3geo, priority: 2}]
  ```

- **Cost.** Merging the small parts does not remove a shared chunk of real code: d3-geo's path code that a map
  and its lazy guides share is still a chunk of its own. Evo's group remains the way to put that into the map's
  chunk. The new merge neither makes that group unnecessary nor breaks it.

## Measured

### How

- **The repro.** It lives in `.local/nc` and is not committed. Each page is built with each Vite, minified, with
  `splitModules()`: Vite 8.4.2 (Rolldown 1.4.0) and Vite 7.3.8 (Rollup 4.70.2), d3-geo 3.1.2 and
  d3-geo-projection 4.0.0.
- **Packages.** 0.15.3 is the tarball packed at 0fa567f. The branch is this worktree's `bun run build:lib`.
- **Counting.** "First screen" is the entry and every chunk it imports statically. A lazy import counts the
  chunks it loads beyond those, as requests and gzip bytes (zlib level 9).
- **The map page.** It draws `createProjection('equal-earth')` with `drawRegions` and d3's `geoPath`, plus one
  unrelated lazy chunk.
- **The galaxy page.** It draws with d3-geo alone, as Stellaris's does.

Vite 8:

| Page | First screen: requests / gzip, 0.15.3 → branch | Each lazy import: requests / gzip, 0.15.3 → branch | Chunks |
| --- | --- | --- | ---: |
| map page alone | 1 / 21,966 → 1 / 21,945 | — | 2 → 2 |
| map + six names (0.15.3: from `projectionNames`) | 1 / 23,582 → 1 / 22,135 | — | 2 → 2 |
| map + 5 maps, each by `import('/projections/<id>')` | 1 / 22,337 → 1 / 22,266 | azimuthal-equal-area 3 / 1,266 → 1 / 508; stereographic 3 / 1,262 → 1 / 487; mollweide 3 / 1,388 → 2 / 859; conic-conformal 2 / 1,208 → 1 / 663; robinson 3 / 2,057 → 2 / 1,524 | 10 → 8 |
| map + lazy `/projections` | 1 / 22,281 → 1 / 22,224 | `/projections` 1 / 8,915 → 1 / 9,694 | 3 → 3 |
| map + lazy `/editor` | 1 / 22,137 → 1 / 22,179 | `/editor` 1 / 7,586 → 1 / 7,557 | 3 → 3 |
| map + 7 lazy features | 1 / 23,189 → 1 / 23,256 | `/editor` 1 / 10,750 → 1 / 10,700; `/guides` 1 / 3,055 → 1 / 3,051; conic-conformal 3 / 1,509 → 1 / 845; transverse-mercator 2 / 1,061 → 1 / 473; azimuthal-equal-area 3 / 1,557 → 1 / 514; `/projections` 6 / 11,484 → 4 / 12,527 | 10 → 8 |
| galaxy (d3-geo alone) | 1 / 8,514 → 1 / 8,483 | — | 2 → 2 |
| galaxy + sphere kit, `/guides`, `/editor` | 1 / 8,703 → 1 / 8,822 | sphere kit 3 / 25,840 → 3 / 26,694; `/guides` 1 / 3,060 → 1 / 3,053; `/editor` 2 / 13,000 → 2 / 12,939 | 6 → 6 |
| no d3 on the first screen; 3 lazy d3 features | 1 / 1,037 → 1 / 1,036 | A 3 / 1,177 → 2 / 1,455; B 4 / 8,307 → 2 / 8,306; C 3 / 1,427 → 2 / 1,614 | 7 → 5 |

Vite 7:

| Page | First screen: requests / gzip, 0.15.3 → branch | Each lazy import: requests / gzip, 0.15.3 → branch | Chunks |
| --- | --- | --- | ---: |
| map page alone | 1 / 22,452 → 1 / 22,418 | — | 2 → 2 |
| map + six names (0.15.3: from `projectionNames`) | 1 / 24,083 → 1 / 22,615 | — | 2 → 2 |
| map + 5 maps, each by `import('/projections/<id>')` | 1 / 22,818 → 1 / 22,751 | azimuthal-equal-area 3 / 1,280 → 1 / 516; stereographic 3 / 1,279 → 1 / 495; mollweide 3 / 1,398 → 2 / 864; conic-conformal 2 / 1,222 → 1 / 674; robinson 3 / 2,044 → 2 / 1,509 | 10 → 8 |
| map + lazy `/projections` | 1 / 22,782 → 1 / 22,719 | `/projections` 1 / 9,243 → 1 / 9,889 | 3 → 3 |
| map + lazy `/editor` | 1 / 22,641 → 1 / 22,677 | `/editor` 1 / 7,998 → 1 / 7,962 | 3 → 3 |
| map + 7 lazy features | 1 / 23,747 → 1 / 23,816 | `/editor` 1 / 11,004 → 1 / 10,971; `/guides` 1 / 3,109 → 1 / 3,098; conic-conformal 2 / 1,348 → 1 / 761; transverse-mercator 2 / 1,071 → 1 / 479; azimuthal-equal-area 2 / 1,392 → 1 / 520; `/projections` 5 / 11,453 → 4 / 12,501 | 9 → 8 |
| galaxy (d3-geo alone) | 1 / 8,551 → 1 / 8,527 | — | 2 → 2 |
| galaxy + sphere kit, `/guides`, `/editor` | 1 / 8,743 → 1 / 8,851 | sphere kit 3 / 24,179 → 3 / 24,849; `/guides` 2 / 3,352 → 2 / 3,346; `/editor` 2 / 13,285 → 2 / 13,233 | 7 → 7 |
| no d3 on the first screen; 3 lazy d3 features | 1 / 808 → 1 / 807 | A 3 / 1,198 → 2 / 1,482; B 4 / 8,557 → 2 / 8,547; C 3 / 1,477 → 2 / 1,651 | 7 → 5 |

The six names (Equal Earth, Mercator, orthographic, Lambert azimuthal equal-area, Mollweide, Robinson) are 319 B
gzip as JSON alone; in the map page they add 190 B (Vite 8) and 197 B (Vite 7), against 1,616 and 1,631 B for
the table.

### The sites

These are copies of the sites' working trees at their installed 0.15.3, built by their own Vite and configuration
with the 0.15.3 tarball and with this branch's.

| Site, build | 0.15.3 | branch |
| --- | --- | --- |
| Stellaris (Vite 8.4.2): chunks; chunks of split parts alone | 97; one of 139 B | 96; none |
| Stellaris: galaxy page, `GalaxyExplorer` loaded | 8 requests, 34,401 B | 7 requests, 34,559 B |
| Stellaris: surface map, first Lambert azimuthal equal-area | 4 requests, 7,018 B | 3 requests, 6,281 B |
| Stellaris: surface map, first Mollweide | 5 requests, 7,274 B | 4 requests, 6,603 B |
| Stellaris: entry | 1 request, 90,104 B | 1 request, 90,109 B |
| Solar (Vite 8): chunks; chunks of split parts alone | 91; 50 B (`Math.abs`) and 743 B | 88; 1,098 B |
| Solar: entry; all chunks | 2 requests, 157,951 B; 1,128,606 B | 2 requests, 157,948 B; 1,128,088 B |
| Azeroth (Vite 7.3.8): chunks; all chunks | 28; 577,672 B | 27; 577,139 B |

Notes on these rows:

- **Stellaris's surface map.** Its first screen does not create a projection, so `registerProjection` and d3's
  `geoProjection` reach it only with the first map it loads. They form a 1.1 kB chunk shared by the maps; in
  0.15.3 Rolldown had put them in the definitions chunk.
- **Solar's 1,098 B chunk.** It is d3-geo's path code that the surface map and the 3D view share, as in 0.15.3
  (743 B there), now with the small parts in it. It is the case of Evo's group above.

### `/projections/<id>`: the three ways

Vite 8, the map page with five maps each loaded by its own `import()`:

| Way | Requests on first use (aea, stereo, Mollweide, conic, Robinson) | aea on first use, gzip | Importer's first screen grows by |
| --- | --- | ---: | ---: |
| 0.15.3: shared `define.js`, `azimuthal.js` | 3, 3, 3, 2, 3 | 1,266 | +371 |
| A. their code copied into each entry | 1, 1, 2, 1, 2 | 966 | +373 |
| B. their code in `core/projection.js` (the importer's chunk) | 1, 1, 2, 1, 2 | 236 | +939 |
| C. bounds as numbers, formulas in each entry (this branch) | 1, 1, 2, 1, 2 | 508 | +321 |

Vite 7: 0.15.3 1,280 B, +366; A 979 B, +367; B 243 B, +1,013; C 516 B, +333. Each "grows by" is against the same
package's map page without the maps.

- **Variants A and B.** Both were built from the 0.15.3 tarball. A has a copy of `define.js` and `azimuthal.js`
  for each entry. In B, Rollup merged the two into `core/projection.js`.
- **Why C.** It has A's request count with half of A's bytes, because the measuring code is replaced by four
  numbers. B moves the definition code into every page that creates a projection, used or not.
- **The cost of C.** It falls on a page that loads the whole catalogue: `/projections` +779 B gzip on first use
  in the table above, `registerExtendedProjections` +591 B bundled alone (`docs/entry-sizes.md`). That is 180
  numbers of 11 digits and four copies of the azimuthal inverse, against the measuring code they replace. Such a
  page can use the entries of the maps it offers instead.

### `minPartSize`

Vite 8, branch, for each threshold (bytes of source):

| `minPartSize` | 0 | 50 | 100 | 200 | 400 | 800 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| parts of d3-geo + d3-array | 154 + 112 | 132 + 106 | 114 + 97 | 100 + 83 | 82 + 71 | 65 + 20 |
| Stellaris: chunk of parts alone | 139 B | 115 B | none | none | none | |
| Solar: chunks of parts alone | 50 B + 743 B | 854 B | 1,098 B | 1,443 B | 1,944 B | |
| galaxy + 3 lazy features: first screen | 8,705 | | 8,823 | 8,943 | 9,146 | 9,554 |
| map page alone: first screen | 21,966 | | 21,945 | 21,931 | 22,027 | 22,003 |

What the threshold decides:

- **At 100.** Stellaris's and Solar's small chunks are gone, along with those of the three-feature page (2 → 0).
- **The cost.** What a lazy feature uses of the merged parts is written where the merged part sits. That is +118
  B gzip on a galaxy page that uses little of d3, and +0 to +278 B in a lazy chunk where no d3 is on the first
  screen (the A–C rows). Under Rollup, unminified, lazy `/projections` puts 73 bytes of them in the first chunk
  and lazy `/editor` 266 (`tests/unit/bundler-split.spec.ts` holds them under 300).
- **Above 100.** Every step adds 100–400 B to that first screen, while Stellaris and Solar gain nothing.

The bundlers' own options:

- **Rollup.** `output.experimentalMinChunkSize` (Vite 7: `build.rollupOptions.output`) merges small chunks that
  have no side effects into others. At 1,000 it also merges the `/projections/<id>` chunks and d3-geo-projection's
  `math.js` into the first chunk: Mollweide takes one request, but the map page's first screen grows by 812 B.
  It is not recommended as a default.
- **Rolldown.** Rolldown 1.4 has `codeSplitting.experimentalInlineCommonChunks`, which prints a copy of a small
  common chunk into each chunk that uses it. A copy is a second binding (two `geoPath`s), and it turns on
  `strictExecutionOrder`. Its `minSize` and `minShareCount` apply to `codeSplitting.groups` only.

### Build time

A `vite build` of the sites' copies, `write: false`, one build in each Node process, so that each run is a cold
start as on the command line. The three configurations alternated; the table gives the median of 10 runs
(Azeroth 8) in ms.

| Site | No plugin | 0.15.3's `splitModules()` | branch's `splitModules()` |
| --- | ---: | ---: | ---: |
| Stellaris (Vite 8.4.2) | 219.5 | 264.5 (+45) | 241 (+21.5) |
| Solar (Vite 8) | 522.5 | 592.5 (+70) | 546 (+23.5) |
| Azeroth (Vite 7.3.8) | 1,485.5 | 1,578.5 (+93) | 1,557.5 (+72) |

Azeroth's runs spread over ±300 ms, so its differences are within the noise. Solar's +87 ms was measured
with its whole `build` script.

Where the time goes, cold, in one process:

- **The plugin itself.** In 0.15.3 parsing took 9 ms (d3-geo 6.3, d3-array 2.7) and splitting 25 ms (d3-geo 18,
  d3-array 6.5).
- **The bundler.** It has 266 more modules to resolve, load and transform. Vite's own plugins and the site's
  (`@vitejs/plugin-react`) see each of them.

What the branch changes:

- **A faster split.** It is down to 12.5 ms: the walk over the tree no longer copies each node's entries, and it
  looks for `var` in statements only.
- **Fewer modules.** Merging the small parts leaves 211 instead of 266 (d3-geo 114, d3-array 97).
- **Hook filters.** `resolveId`, `load` and `transform` carry a `filter` (Vite 7 and 8, Rollup 4.38 and later,
  Rolldown), so the plugin is not called for the site's other modules.
- **A cache.** Splits are kept by module id and code for the life of the process: each further build of the same
  d3 (a worker, SSR, a second environment) costs no parse and no split. In one process, Stellaris's second to sixth
  builds are within a few ms of the same builds without the plugin (150–175 ms both).

## What the sites can remove

- **Arda, Azeroth, Stellaris, Warhammer.** Remove the names written out by hand or generated at build time, and
  import the constants: `import {mollweideName, …} from '@dajiaohuang/orbcraft'`. A site that keeps its own
  short labels ("Globe", "方位等积") keeps those and takes the rest from the constants.
- **Solar.** Keep loading maps by `/projections/<id>`: those of d3-geo now take one chunk, and those of
  d3-geo-projection take its `math.js` beside the first such map. Its 34 B chunk of `Math.abs` is gone with the
  default `splitModules()`.
- **Stellaris.** The 139 B chunk is gone with the default `splitModules()`; there is nothing to configure.
- **Evo.** Keep the `codeSplitting` group that puts d3-geo's parts with the map. It still matches (the id format
  is unchanged), and it is what keeps the shared path code off a 16th request; the merge of small parts does not
  replace it. It may be written with `splitSource` from `/bundler` instead of the query in the pattern.

All of this is released in 0.15.4 (`docs/integration-contract.md`, "Added in 0.15.4").

## Tests

- **`tests/unit/names-chunks.spec.ts`.**
  - The constants are the table's objects.
  - Six names add at most their JSON's gzip to a Vite 8 page with `splitModules()`, and the table more than
    1.2 kB.
  - The carried bounds hold the measured ones to 1e-9.
  - Under Vite 8 and Rollup, each map of d3-geo is one chunk, and each map of d3-geo-projection is one chunk plus
    that package's `math.js`, with no definition code on the first screen.
  - The three-feature page has a chunk of parts alone with `minPartSize: 0`, none with the default, and two
    requests for each feature.
  - `isSplitPart` and `splitSource` hold, and so does Evo's pattern.
- **`tests/unit/bundler-split.spec.ts`.**
  - The bundle with the parts computes what d3 computes, under Rollup and Vite 8.
  - With `minPartSize: 0`, lazy `/projections` and `/editor` add no byte of d3 to the first screen.
  - With the default, they add at most 300 rendered bytes.
- **`tools/perf/entry-sizes.ts`.** It has the probes `. equalEarthName … robinsonName (six names)`,
  `. mollweideName`, `/projections/conic-conformal register` and `/projections/stereographic definition`.

</details>
