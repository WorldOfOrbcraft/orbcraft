# 分块体积的比较口径

[当前指南 · 构建、站点与测量](guides/tools.md) · [手册](README.md)

分别记录入口、首次切换投影、第二次切回时的请求。共享块只计入首次实际下载的那一组。

**验收方法**　同时保留原始和压缩字节数，避免混用两种口径得出性能结论。

## 相关入口

[`./bundler`](guides/tools.md#bundler) · [`./site`](guides/tools.md#site)

<details>
<summary>历史资料 · Chunks, sizes and the remaining notes in 0.15.9 (lib-bundle)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

The use is in `docs/bundling.md` ("One request for a map chosen later") and the sizes in `docs/entry-sizes.md`
("0.15.8 and 0.15.9, lib-bundle"). This page records what changed, what was found already done, and the evidence.
Numbers: Vite 8.4.2 (Rolldown), minified, gzip level 9, this machine (Windows, Bun 1.4.4), against 0.15.8 as
`bun run build:lib` built it at b15097e.

## #53, #58, #26, #28, #29: every map chosen later is one request

**What was left.** 0.15.6–0.15.8 removed the small chunks the sites reported: the 34 B `Math.abs` and 139 B facade
chunks (`minPartSize`, 0.15.4), the 535 B definitions and 421 B azimuthal chunks (each `/projections/<id>` one
module, 0.15.4), d3-geo-projection's math.js (`copySharedChunks()`, 0.15.6). On a page whose first screen draws a
core map (`createProjection('equal-earth')`, `drawRegions`) and that loads each of the 45 `/projections/<id>` with
its own `import()`, with `splitModules()` and `copySharedChunks()`, eight maps still took two requests:

| Shared chunk (0.15.8) | Minified | Maps | Why it stayed |
| --- | ---: | --- | --- |
| d3-geo-projection `mollweide.js` (with math.js where it was the only other user) | 519 B | Mollweide, Boggs eumorphic, Wagner IV | `mollweideRaw = mollweideBromleyRaw(…)`: a call whose result the copy could not prove free of state |
| d3-geo's `conicProjection` part and `overlays/frames/conic.js` | 2,758 B | the three conic maps | over 1,024 characters, and each conic frame holds a cache (`new Map()`) made by a call |
| d3-geo-projection `wagner.js` | 1,208 B | Wagner VII, Wagner VIII | over 1,024 characters |

Rolldown already puts a module that one chunk alone imports into that chunk (checked: Mollweide alone, a conic map
alone, Wagner VII alone are one request in 0.15.8), so "merge back what one module uses" needed nothing; what was
left was code shared by two or three maps.

**What changed** (`src/bundler/copy.ts`):

- **A value with state is moved, not copied.** A top-level `const x = new Map()`, an object or array literal, or the
  result of a call of a chunk function that only *makes* things may now be in a copied chunk. Such a function, as
  it runs (nested functions are made, not entered), calls only `Math`, `Number.isFinite`-like tests, the chunk's
  functions that compute or make (also through parameters bound to them at the call, as the conic frame's
  `conicFamily(conformal, …)` passes `conformal`), constructs only built-in collections and typed arrays, assigns
  only its own locals and sets properties only of the functions and literals it made (`forward.invert = …`). The
  value goes to the one importer that needs it (what it imports and what that reads): a chunk with such a value is
  copied only when no two importers need the same one and every importer takes its copy, so the chunk is dropped
  and each value exists once, as before. It is made when that importer runs instead of when the chunk did; making
  it reads nothing that changes, so nothing can tell. A function bound to a name (`var d = e => …`) now counts as a
  function of the chunk where a declaration did.
- **The default limit is per chunk** (`defaultCopyMaxBytes`, exported with `DEFAULT_LIBRARY_COPY_MAX_BYTES` = 4,096
  and `isLibraryModule`): 4,096 characters for a chunk made only of d3's modules (`node_modules/d3-*/`, parts of
  `splitModules()` included) and this package's built files (`node_modules/@dajiaohuang/orbcraft/dist/`, or the
  `dist` the plugin itself was loaded from, for a workspace or link), 1,024 (`DEFAULT_COPY_MAX_BYTES`) for any
  other. A number, or a function, given as `maxBytes` decides as in 0.15.8.

**Evidence.** The page above, both ways to register (`docs/bundler-0157.md`), 0.15.8's package (its `dist` and its
`/bundler`) against this one; requests are the chunks a map's `import()` loads that the first screen has not:

| Register with | 0.15.8: requests / bytes of the 45 maps | 0.15.9 | First screen |
| --- | ---: | ---: | ---: |
| `m.register()` | 53 / 34,527 | **45 / 31,738** | 25,354 → 25,229 |
| `registerProjection(m.definition)` | 53 / 30,095 | **45 / 28,318** | 25,428 → 25,314 |
| (0.15.9, `splitModules()` alone, `m.register()`) | | 103 / 47,021 | 25,227 |

Each of the eight, `m.register()`, gzip bytes of the map's chunk and what it loads that the first screen has not:

| Map | 0.15.8 | 0.15.9 |
| --- | ---: | ---: |
| Mollweide | 876 (2 requests) | **728** (1) |
| Boggs eumorphic | 1,016 (2) | **675** (1) |
| Wagner IV | 830 (2) | **618** (1) |
| Wagner VII | 1,019 (2) | **889** (1) |
| Wagner VIII | 1,012 (2) | **847** (1) |
| Lambert conformal conic | 2,029 (2) | **1,705** (1) |
| Albers equal-area conic | 1,925 (2) | **1,570** (1) |
| Equidistant conic | 1,895 (2) | **1,526** (1) |

Each importer takes only what it reads, so a conic map no longer loads the other two frames; a reader who opens two
conic maps loads the shared code twice (about 0.9 kB gzip), which the default limit accepts for one request less on
each first choice.

Where the first screen holds d3 but not the registry (it draws with d3 alone and registers maps with `m.register()`),
`core/projectionRegistry.js` (50 B) and `core/frames.js` (76 B) are shared chunks that hold state *every* map needs,
so they cannot be moved: 2–3 requests a map (0.15.8: 111 for the 45, now 103). Registering with
`registerProjection(m.definition)` puts the registry in the first chunk (+176 B gzip there) and every map is one
request (45 / 28,738 B). `docs/bundling.md` gives this as the recipe.

`tests/unit/bundler-0159.spec.mjs`:

- small bundles: a closure made by a call goes to its one importer and the functions are copied to both, the chunk
  dropped, the results the same; a counter and a `Map` cache stay one (`[1, 2, 1, 1]`); a value with state that two
  importers need, or where one importer cannot take its copy (a source map), is neither moved nor copied; ten
  calls that do more than make things (call an import, set a property of a parameter or of a local it did not
  make, assign a global, construct a `URL`, call a method, call a parameter bound to `Math.random`, `Object.freeze`,
  spread, `async`) leave the chunk alone; `isLibraryModule` and the default limit on ids of both separators;
- Vite 8.4.2 (the test checks the version), the page above with all 45 maps, both ways: every map one request, more
  than eight maps over one request without the plugin; **#65 holds: every hashed name in the builds with and without
  the plugin holds one content**; every map projects and inverts 169 points, and where its definition carries a frame
  that reads the map (the conic maps) reads three boxes, exactly as the unbundled module;
- Rollup 4.70.2, unminified, the same page: the same results (the larger unminified chunks are copied where they fit).

`tests/unit/bundler-copy-0158.spec.mjs` compares 0.15.8's default as the number `DEFAULT_COPY_MAX_BYTES` and checks
that the new default differs from it on a d3 chunk. The other copy tests (0.15.6–0.15.8 refusals, renames, the
three-map page under Rollup and Vite) pass unchanged.

## #64, #59, #33: what a lazy map and matchZoom carry

**#64.** One function cannot both keep the registration out of the first chunk (#51, Evo's workers) and out of
every lazy chunk; 0.15.7 gave both ways (`docs/bundler-0157.md`). What each lazy chunk carries is now smaller: the
messages of the projection functions' errors are written for a build for development only (below), so `register()`
throws `Error('mollweide')` in a production build. `tests/unit/register-paths-0157.spec.mjs`, Vite 8.4.2, eight
maps: `registerProjection(m.definition)` costs the first chunk 23 B and saves each lazy chunk 83 B against
`m.register()` (0.15.7 under Vite 8.3.6, with the messages: 53 and 103).

**#59, #33.** matchZoom's table of the maps it knows without their definitions (#33 put the four azimuthal maps in
it in 0.15.5) holds one number per map, the quotient of the scale at the middle over the width, instead of a pair
divided at each call; a unit test holds every pair of them to 0.15.8's zoom to the bit
(`tests/unit/proj-0159.spec.mjs`). The messages:

- `registerProjection`, `register()` of each `/projections/<id>`, `createProjection` and `fitZoom` of an unknown id,
  `matchZoom` of a definition without `centreScale`, `fitZoom` of one without bounds, a definition without
  `unitWidth` or bounds: the message is written when
  `(typeof process !== 'undefined' || nodeEnvWritten()) && process.env.NODE_ENV !== 'production'`, the test of the
  culling's development warning (`docs/cull-dev-0156.md`), so Vite's dev server and Node keep the full message;
- a production build folds the test away with the message, and throws an `Error` whose message is the id alone;
  without a bundler and without `process` (a browser loading `dist` directly) it is the id alone too;
- the `RangeError` of a margin that leaves no room is unchanged.

`tests/unit/proj-0159.spec.mjs` builds a page with Vite for production and for development and catches the five
errors: the ids, and the full messages; the production build carries none of the messages and not
`nodeEnvWritten`. Bun keeps `nodeEnvWritten`'s body (40 characters) where the test folded, as it does for the
culling's warning; Vite and Rollup drop it. The function is written in `core/projectionRegistry.ts` (the same as
`/overlays`'s, which core may not import: `tests/unit/boundaries.spec.mjs`), so `register()` of a map brings no
module more (`tests/unit/package-layout.spec.mjs`).

Sizes, Vite 8.4.2 production (`define` NODE_ENV), d3 external, gzip: `registerProjection` 374 → 335,
`createProjection` 1,694 → 1,593, `createProjection, matchZoom` 2,041 → 1,946, `matchZoom` 796 → 695,
`/projections/mollweide register` 657 → 626, `/projections/conic-conformal register` 1,671 → 1,638. Homo's 0.6 kB
brotli for matchZoom beside `createProjection` is now about 0.35 kB gzip (1,593 → 1,946). The tool's (Bun) numbers
are in `docs/entry-sizes.md`.

## #37: names alone, by id

0.15.5 gave each projection a `Label` constant (`mollweideLabel`, the name alone). A page that looks names up by id
at run time and needs no family or properties (Stellaris generates its table at build time for that) now has
`projectionLabels` (`.` and `/projections`): the 50 labels by id, the same objects. Bundled alone 3,525 / 1,528 B
against `projectionNames` 6,359 / 1,724 (Bun, `tools/perf/entry-sizes.mjs`; 3,001 and 5,835 characters, the names
not in ASCII taking more bytes than characters; Vite 1,347 against 1,573): the strings are most of either. A named
`Label` import is unchanged (85 B). `tests/unit/proj-0159.spec.mjs` holds the keys to `projectionNames` and the
definitions, each value to its `Label` constant, and the size.

## Found done, with the evidence

- **#1–5** (VectorEditor `surface: 'plane'`, `addOn: 'click'`, `subscribeHover`, `projectionNames`, `fitZoom`): a4ca20a,
  0.15.3 (`docs/editor-api.md`). **#22** (names by id without the first screen): the name constants, 0.15.4
  (`docs/names-chunks.md`), and `projectionLabels` above. **#23** (`pointerDown` returns whether a drag starts):
  2930bf4, 0.15.5 (`PointerDownResult`). **#24** (Winkel tripel frame): 0.15.4 (`winkelTripelFrame`,
  `src/projections/by-id/winkel-tripel.ts`). **#25** (`matchZoom(from, to, camera)`): 0.15.4. **#52**
  (`keepSelection`): 9fe5add, 0.15.6.
- **#8** (drawPlaneRegions and drawRegions about 850 B apart): 03080bf moved the shared drawing into
  `overlays/regionDraw.ts` (0.15.5). Bundled together they are 13 B gzip over `drawRegions` alone (33,170 / 13,464 and
  33,241 / 13,477 B, 0.15.8), so nothing is written twice; nothing changed here.
- **#36** (a dynamically imported library file caught by a site's group by file name): `docs/bundling.md`, "Chunk
  groups that match a file name", ed8b0b7 (0.15.5).
- **#21** (cull-split.md's Azeroth figure): corrected in 0.15.4 (`docs/cull-split.md`, "Sizes"); the map chunk now
  is in the same section (below).

## The notes written now

- **#7** (`docs/entry-sizes.md`, "d3-geo functions of lazy chunks land on the first screen under Vite"): the
  section of 0.15.2 explained it and gave the copy of d3-geo and `manualChunks`; it now opens with what replaced
  both (`splitModules()`, 0.15.3; `copySharedChunks()`, 0.15.6) and keeps `manualChunks` for caching only.
- **#21**: Azeroth's map chunk (`bun tools/perf/chunk-modules.mjs --probe='azeroth map'`): 0.15.3 44,633 / 17,264,
  0.15.4 45,999 / 17,891, 0.15.5 48,080 / 18,746, 0.15.8 49,345 / 19,229, 0.15.9 49,182 / 19,132 (the messages).
  What grew after 0.15.4 is the culling's fixes and features of each release (transverse Mercator +549 B in 0.15.5,
  the canvas culling of #68 +327 B in 0.15.8); taking more back means changing `/overlays`, which is not this line's.
- **#29** (`docs/bundling.md`, "Measured"): `splitModules()` measured again: a cold `vite build` (Vite 8.4.2, a
  fresh process each, the 45-map page with `/editor`) took 59–66 ms without it and 83–90 ms with it, nine runs
  each: +23 ms median; with `copySharedChunks()` as well, the same (82–90 ms). Importing `/bundler` takes 9 ms.
  Solar measured +87 ms on its own build; this measurement does not explain the difference (its machine, its
  environments), so the page now gives both instead of the 30 ms estimate.
- **#30** (`docs/bundling.md`, "Chunk groups that match a file name"): Evo's pattern on
  `d3-geo.mjs?orbcraft-split=N` can be deleted in favour of `splitSource(id)` (the interface since 0.15.4); the
  group itself is still what keeps d3's path code, which a map and its lazy guides share and which holds classes
  (not copyable), in the map's chunk.
- **#31, #51** (`docs/bundling.md`): measured on a Vite worker that imports `createProjection` and loads Mollweide
  with `import()`: with `m.register()` the worker carries no `registerProjection` (iife and es formats); with
  `registerProjection(m.definition)` it does (+54 B gzip in production, es). An `iife` worker (Vite's default) also
  inlines every `import()` (+930 B for Mollweide), so a worker that should load maps on demand takes
  `worker.format: 'es'`. What Evo still sees is one of these, the site's own use.
- **#62** (`docs/bundling.md`, "Prefetch after the first screen on HTTP/2"): Evo's recipe, with its numbers.

## Sizes

`bun tools/perf/entry-sizes.mjs` (and `--d3`) on 0.15.8 and this line: `docs/entry-sizes.md`, "0.15.8 and 0.15.9,
lib-bundle". `splitModules`, `firstScreenGuard`, `precompressAssets` and `vercelBrotliRoutes` are unchanged to the
byte; `copySharedChunks` (build time, Node) is +1,494 B gzip.

</details>
