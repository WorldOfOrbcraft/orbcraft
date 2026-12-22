# 让可选地图按需加载

[当前指南 · 构建、站点与测量](guides/tools.md) · [手册](README.md)

在构建配置中启用 `splitModules()`，把低频投影移到异步入口。保留一份未拆分的生产构建作基线。

**验收方法**　比较冷启动传输量、首次切换等待时间与重复依赖大小。拆分粒度以实测为准。

### 投影公式迁移验证

完整目录和 105 个单项入口都使用 `d3-geo` 与内部公式。应用可以移除专为 Orbcraft 安装的 `d3-geo-projection`。如果应用另行引入自定义投影，仍需保留自己的依赖。下方历史资料中的扩展包体积不适用于当前版本。

复测最后 42 项时，将提交 `4c40d730` 构建出的 `dist` 副本放到当前仓库的 `artifacts/projection-baseline-4c40d730`，让两版解析到同一份开发依赖。在当前版本构建后运行

```sh
rtk bun tools/perf/projection-migration.mjs artifacts/projection-baseline-4c40d730
```

每项使用相同的 2,048 个经纬度，比较正投影及同一屏幕坐标的逆投影。基线差异只衡量迁移一致性。正逆计算分别预热一次，取七轮中位数并对各项求和。超椭圆测试每轮创建 512 个默认实例，每个实例投影一个点，复用积分表，排除首次建表。单项独立打包时将 `d3-geo` 外置，逐包压缩后相加，包含重复代码，不能当作完整目录的传输量。

## 相关入口

[`./bundler`](guides/tools.md#bundler) · [`./projections`](guides/map.md#projections)

<details>
<summary>历史资料 · Bundling: d3 in chunks loaded on demand</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

A site that loads `/projections` or `/editor` on demand found the d3 functions only those use in
the chunk its first screen loads: Stellaris +4.9 kB gzip in the galaxy page's shared chunk,
Azeroth +2.0 kB brotli in the map chunk, Arda +779 B in the importer's chunk. Each site wrote a
Vite plugin that gives the lazy importers a copy of d3-geo of their own. `/bundler` replaces those
plugins with one line of configuration. Released in 0.15.3; its contract is in
`docs/integration-contract.md`, "Added in 0.15.3".

## Why

- **d3-geo 3.1.2 and d3-array 3.2.5 are one file each.** Their `package.json` sends `import` and
  `module` to `dist/d3-geo.mjs` and `dist/d3-array.mjs` (89 kB and 38 kB, `sideEffects: false`),
  and the package has no `src`. Releases before 3.1.2 pointed at `src/index.js`, a module for each
  source file. d3-geo-projection 4.0.0 still points at `src/index.js`, a file for each projection,
  and imports `d3-geo` and `d3-array` by name.
- **orbcraft's `dist` imports them by name.** It has one file for each source module
  (`preserveModules`), and those files import named bindings from `d3-geo` and `d3-geo-projection`
  (26 files, for example `import {geoContains} from "d3-geo"` in `editor/validate.js`). The import
  form does not matter. Whatever the import form, a bundler resolves `d3-geo` to the one file.
- **A bundler assigns modules, not statements, to chunks.** Rollup (Vite 7) and Rolldown
  (Vite 8) tree-shake within a module. They still place each module in exactly one chunk, together
  with every statement that any chunk uses. A module that both the first screen and a lazy chunk
  import lands in the first-screen chunk, because that chunk has already loaded by the time the
  lazy one runs. So when `/projections` is loaded on demand, d3-geo's conic, azimuthal and
  transverse Mercator projections are written into the first chunk, because `drawRegions` also
  uses d3-geo. When `/editor` is loaded on demand, `geoContains`, `geoArea`, `geoLength`,
  `geoBounds` and `geoCentroid` are. That is the bundler's correct behaviour for one module. The
  cost comes from the module being one file.
- **What should be shared is shared.** `geoPath`, `geoProjection`, the clipping and the stream
  that both sides call belong in the first chunk either way. With d3's sources split into modules,
  what only the lazy chunk calls is the part that can stay out.

`manualChunks` cannot fix this. It also places whole modules, so d3 in a chunk of its own is a
chunk that the first screen imports, carrying everything every chunk uses from d3-geo *and*
d3-geo-projection. Measured below, it costs the first screen +5.6 kB gzip when `/projections` is
loaded on demand.

## The configuration

```ts
// vite.config.ts
import {defineConfig} from 'vite'
import {splitModules} from '@dajiaohuang/orbcraft/bundler'

export default defineConfig({plugins: [splitModules()]})
```

`splitModules()` splits d3-geo's and d3-array's published files into a module for each group of
declarations, about as their sources are split (154 and 112 modules). The facade module re-exports
every export under its name, so `import {geoPath} from 'd3-geo'` works unchanged in the site, in
orbcraft and in d3-geo-projection. It runs in `vite build` only (`apply: 'build'`); the dev server
is unchanged. The same plugin object also works in Rollup's or Rolldown's own `plugins`.

- With the plugin, do not put `d3-` modules in a `manualChunks` group. A group puts them back
  into one chunk.
- A worker that imports d3 and loads parts of it on demand needs the plugin in `worker.plugins`
  too.
- `splitModules({include})` takes a RegExp or a function of the resolved id, for other single-file
  ES modules. The default is `DEFAULT_SPLIT_MODULES`.
- `splitModules({minPartSize})` (0.15.4): small parts that read only small parts become one part, so that
  no chunk is made of d3's constants alone; the default is `DEFAULT_MIN_PART_SIZE` (100 bytes of source), 0 splits
  as 0.15.3 did. `isSplitPart(id)` and `splitSource(id)` match the parts' ids (`docs/names-chunks.md`).

### Chunk groups that match a file name

A `manualChunks` function or a Rolldown `advancedChunks` group that tests a bare file name also
matches the library's files, whose names are those of its entries: `/points/` or `/data/` matches
`node_modules/@dajiaohuang/orbcraft/dist/data-points.js` as well as the site's own `src/data/points.ts`.
The library module then joins the site's group, and when that group is on the first screen, a module
the site imports with `import()` (`/data/points` for an export tool, say) is loaded with the first screen
instead of on demand. Nothing warns: the build succeeds and only the first chunk grows. Test the
module's path, anchored on the directory that owns it, and give parts made by `splitModules()` the
group of the module they come from, or none:

```ts
import {isSplitPart, splitSource} from '@dajiaohuang/orbcraft/bundler'

const own = /[\\/]src[\\/]data[\\/]/            // the site's directory, not a file name
const library = /[\\/]node_modules[\\/]@dajiaohuang[\\/]orbcraft[\\/]/

function manualChunks(id: string) {
  const path = splitSource(id) ?? id            // a part of d3-geo is judged as d3-geo itself
  if (library.test(path)) return undefined     // the library's entries keep their own chunks
  if (isSplitPart(id)) return undefined        // parts go where their importers need them
  if (own.test(path)) return 'site-data'
}
```

`firstScreenGuard()` (0.15.6, below) fails the build when a module imported only with `import()` sits in a
first-screen chunk, and lists the modules.

Evo's group (0.15.9, #30) tests the parts' ids with its own pattern on `d3-geo.mjs?orbcraft-split=N`; that
pattern can go in favour of `splitSource(id)` or `isSplitPart(id)` as above, which follow the ids if they
change. The group itself stays: it keeps d3's path code, which a map and its lazy guides share and which
holds classes (not copyable by `copySharedChunks()`), in the map's chunk.

### What the split keeps

- Each binding is declared once and in one part, so every object and function is the same in every
  chunk. The sites' copies of d3-geo instead had two `geoPath`s and two `geoProjection`s.
- The groups follow these rules:
  - A statement that assigns a top-level binding is in the part that declares the binding.
  - A statement that only sets properties of top-level bindings (`stereographicRaw.invert = …`) is
    in their part.
  - Parts that read one another in a cycle are one part.
  - Any other statement that declares nothing runs with what it reads, or from the facade.
- Scopes are resolved, so a parameter or local named like a top-level binding is not that binding.
- The parts take the module's `moduleSideEffects` (the `sideEffects: false` of d3's
  `package.json`).
- The plugin leaves a module whole if it cannot split it exactly: default or star exports,
  `export … from`, a bare `import 'x'`, `import.meta`, top-level `await`, `eval`, `with`, or parser
  offsets that do not match the code.

`tests/unit/bundler-split.spec.ts` covers this. Under both Rollup and Vite 8, it calls every
export of d3-geo, d3-array and d3-geo-projection on fixed input (all 110 projection factories
that need no arguments drawn through `geoPath`, inverted and measured) with and without the parts, and the results are equal.

## One request for a map chosen later: `copySharedChunks()` (0.15.6)

A bundler puts a module in one chunk. A module that two chunks loaded on demand import, and the first
screen does not, gets a chunk of its own. d3-geo-projection's `src/math.js` (constants and one-line
helpers, 488 bytes minified) is such a chunk beside `/projections/mollweide`, `/projections/robinson` and
`/projections/aitoff`: choosing any of them costs two requests, the map and `math-….js`. Neither Rollup
nor Rolldown copies a module into two chunks, and a plugin cannot decide to before the module graph is
complete. `copySharedChunks()` therefore works on the rendered chunks (`generateBundle`):

```ts
import {copySharedChunks, firstScreenGuard, splitModules} from '@dajiaohuang/orbcraft/bundler'
export default defineConfig({plugins: [splitModules(), copySharedChunks(), firstScreenGuard()]})
```

- **Which chunks.** A chunk that no entry loads statically, that is not itself loaded with `import()`,
  whose rendered code (minified, if the build minifies) is at most `maxBytes` (default
  the default below) and that passes the checks below. `include(moduleIds)` narrows it.
  Since 0.15.8 (#70) `maxBytes` may also be a function that gives each chunk its own limit, told the
  chunk's `fileName`, `moduleIds` and `bytes` (the length compared); a site that wants a larger d3
  chunk copied raises the limit for d3 alone, with one plugin instead of two:

  ```ts
  copySharedChunks({maxBytes: ({moduleIds}) =>
    moduleIds.every(id => /[\\/]node_modules[\\/]d3-/.test(id)) ? 2048 : DEFAULT_COPY_MAX_BYTES})
  ```

  A function that returns something other than a number copies nothing; a number copies as 0.15.7 did,
  byte for byte. Since 0.15.9 the default is itself such a function, `defaultCopyMaxBytes`: 4,096
  (`DEFAULT_LIBRARY_COPY_MAX_BYTES`) for a chunk made only of d3's modules (parts of `splitModules()`
  included) and this package's built files (`isLibraryModule(id)`), 1,024 (`DEFAULT_COPY_MAX_BYTES`) for any
  chunk with a module of the site. The function above is therefore no longer needed for d3.
- **What happens.** Each importer gets the statements it needs (what it imports and what they read),
  renamed apart, in place of its import of the chunk; the chunk's own imports come with them. Since
  0.15.7 (#63) a minified chunk (one line) is copied as a minifier would write it: the shortest names
  that neither code has (`a`, `c`, …), declarations of one kind in a row joined, no empty statement, and
  where the importer's name for a binding is a word of the chunk (a minifier's `e`), the importer's
  references take the copy's name instead of an alias. `names: 'readable'` keeps `$oc0`, `$oc1`…, the
  default for code on several lines. The chunk is removed when every importer has its copy.
  `chunk.imports`, `modules` and `moduleIds` of the importers are updated, so Vite's preload lists, its
  manifest and `firstScreenGuard()` see the result.
- **The first screen is not touched.** No chunk an entry loads statically is copied or copied into.
  Under Vite the entry's list of what each `import()` preloads loses the removed chunk, so it gets smaller.
- **Only code without state is copied**, because each importer gets its own set of the bindings
  (a value with state may be *moved*, next item):
  function declarations; `const`/`let`/`var` bound to a literal, arithmetic, a function, `Math.x(…)` or a
  call of one of the chunk's functions that only computes (no nested function, `new`, object, array or
  RegExp literal, no property set, calls only to Math and such functions); statements that set
  properties of its functions (`raw.invert = …`). No binding is assigned after its declaration and no
  property of an object of the chunk (or one it imports) is set, updated or deleted anywhere in it. No
  class, `new`, object, array or RegExp literal at the top level, no dynamic import, `import.meta`, bare
  import or re-export.
- **A value with state is moved (0.15.9).** A top-level `const` bound to `new Map()` (or another built-in
  collection or typed array), an object or array literal of such values, or a call of a chunk function
  that only *makes* things (as it runs it calls only Math, tests like `Number.isFinite` and chunk functions
  that compute or make, also through parameters bound to them; constructs only built-ins; assigns only its
  locals; sets properties only of the functions and literals it made, as `forward.invert = …`) goes to the
  one importer that needs it. The chunk is then copied only if no two importers need the same such value
  and every importer takes its copy, so each value still exists once; it is made when that importer runs
  instead of when the chunk did, which nothing can tell because making it reads nothing that changes.
  This is what kept d3-geo-projection's `mollweide.js` (`mollweideRaw = mollweideBromleyRaw(…)`) and the
  conic frames (each holds a `new Map()` cache made by a call) shared until 0.15.8.
- **Not checked.** That code elsewhere compares a function of the chunk by identity across chunks
  (each copy is a different function object). This is why copying is a plugin a site adds and not
  something `splitModules()` does by default.
- **Left alone.** A chunk with a source map (`build.sourcemap`), or one an importer reaches again
  through the chunk's own imports (a cycle); an importer whose import of the chunk is a re-export.
- **File names (0.15.7, #65).** The importers change after the bundler hashed their names. 0.15.6 kept
  the names, so one name could mean two contents, with the plugin and without, and a cache that keeps
  hashed files for good (`immutable`) could serve the old one: Warhammer's build had 8 such files,
  among them the first-screen entry, whose preload lists Vite rewrites. Now each changed chunk, and
  each chunk whose code names a renamed one (the entry that `import()`s a map, and so on up), gets a new
  hash of its final code and of the code of every chunk it names, directly or through others
  (`renameChanged`, exported). The hash keeps its length and characters (`output.hashCharacters`), so
  source map columns stay true. The code, `imports` and `dynamicImports` of every chunk and the text of
  every asset that named an old name are rewritten; Vite, which writes its preload lists, its manifest
  and the HTML after this, reads the new names. A name without a hash (`[name].js`) is kept. `onRename`
  is told what was renamed.
- **An entry without a hash (0.15.8 review).** Rollup's `entryFileNames: '[name].js'` or Vite's
  `output.entryFileNames: 'main.js'` keeps its name while its code names the renamed chunks: `main.js`
  has one content with the plugin and another without, the one name that does (checked under Rollup and
  Vite 8.4.2: every hashed name in both builds holds one content, `main.js` differs, and every chunk
  the new `main.js` names exists). A browser that keeps an old `main.js` asks for the chunks it names;
  if the deploy that removed them is live, they are 404s. This is so for any unhashed entry whose chunks
  are hashed, with or without the plugin, but turning the plugin on or off is such a change. Either give
  the entry a hash (Vite's default `assets/[name]-[hash].js`, loaded by the HTML, which is then the only
  file without one) or serve every unhashed file with `Cache-Control: no-cache` (it may be stored, but is
  checked each time) and keep hashed files `immutable`. The HTML is such a file in every Vite site.

Rollup puts a module that only one module imports into that module's chunk, so the part of #58 about
a d3 part "statically referenced by one module" needs nothing more: a part or module ends in a chunk of
its own only when two or more chunks share it, and that is the case `copySharedChunks()` handles.

Measured on this worktree's `dist` (d3-geo 3.1.2, d3-geo-projection 4.0.0) with `splitModules()` in both
columns; first screen: `createProjection('equal-earth')` and `drawRegions`, each map its own `import()`;
gzip level 9 of the map's chunk and what it imports that the first screen has not loaded:

| Bundler | Maps loaded on demand | Requests to choose a map | Bytes to choose a map (sum) | First screen | All chunks |
| --- | --- | ---: | ---: | ---: | ---: |
| Rollup 4.70.2 | Mollweide, Robinson, Aitoff | 2 → **1** each | 4,421 → 3,573 | 29,038 → 29,038 | 32,713 → 32,611 |
| Vite 8.3.6 (Rolldown), minified | Mollweide, Robinson, Aitoff | 2 → **1** each | 3,329 → 2,700 | 22,878 → 22,728 | 25,651 → 25,428 |
| Rollup 4.70.2 | all 45 `/projections/<id>` | 103 → 92 | 59,326 → 57,759 | 29,997 → 29,997 | 64,005 → 64,504 |
| Vite 8.3.6, minified | all 45 `/projections/<id>` | 103 → 53 | 44,556 → 32,498 | 25,160 → 25,053 | 51,887 → 53,809 |

With all 45 maps the copies cost 0.5 kB (Rollup) and 1.9 kB (Vite) more over all chunks, which no
page loads together; each map chosen costs fewer bytes and requests. Under Rollup unminified, math.js
renders over 1024 characters when all of it is used, so it is copied only into the three-map page;
`maxBytes` decides. What was left shared under Vite in 0.15.8: d3-geo-projection's `wagner.js` (1,450 characters,
over `maxBytes`), d3-geo's conic part (2,758) and d3-geo-projection's `mollweide.js` (650), whose
`mollweideRaw` is the function `mollweideBromleyRaw()` returns, a call 0.15.8 did not prove free of state.

0.15.9 (#53, #58) moves values with state and copies d3 and library chunks up to 4,096 characters, so every
one of the 45 maps is one request. Vite 8.4.2, first screen `createProjection('equal-earth')`, `drawRegions`,
`registerProjection`, each map its own `import()`, `splitModules()` and `copySharedChunks()`, gzip of what
the 45 maps load on demand (`docs/bundle-0159.md`):

| Register with | 0.15.8: requests / bytes | 0.15.9: requests / bytes | First screen |
| --- | ---: | ---: | ---: |
| `m.register()` | 53 / 34,527 | **45 / 31,738** | 25,354 → 25,229 |
| `registerProjection(m.definition)` | 53 / 30,095 | **45 / 28,318** | 25,428 → 25,314 |

A conic map no longer loads the other conic frames, so a reader who opens two conic maps loads their shared
code twice (about 0.9 kB gzip): the price of one request less on every first choice. Still shared: chunks
whose state every map needs. A first screen that holds d3 but not the registry (it draws with d3 alone)
and maps registered with `m.register()` leave `core/projectionRegistry.js` (50 B) and `core/frames.js`
(76 B) as chunks of their own, 2–3 requests a map; register with `registerProjection(m.definition)` there,
which puts the registry in the first chunk (+176 B gzip) and makes every map one request again.

`tests/unit/bundler-copy-guard-0156.spec.ts` checks the three-map page under Rollup and Vite 8 (2 → 1
request each, the Rollup first screen byte for byte, the Vite one not larger, the maps projecting and
inverting as the unbundled modules), every refusal above on small bundles, and that each export of
`/bundler` carries only its own code.

## The first-screen guard: `firstScreenGuard()` (0.15.6)

A chunk group (`manualChunks`, Rolldown's `codeSplitting`/`advancedChunks` groups) that matches a module
the site loads with `import()` takes it into the first screen without a warning ("Chunk groups that match
a file name" above). `firstScreenGuard()` fails the build when a chunk that an entry loads statically
holds a module that no entry reaches through static imports, and lists them, `chunk: module id`:

```
[plugin orbcraft-first-screen-guard] modules that only import() reaches are in first-screen chunks:
  map-Xc3S4GK4.js: …/dist/projections/by-id/mollweide.js
```

- `entries` (RegExp or function of the entry module's id): which entries are the first screen; the
  default is every entry chunk of the output. Vite's HTML entry is the `.html` file.
- `allow` (RegExp or function of a module id): modules allowed there anyway. The bundler's and
  plugins' own modules, whose ids start with `\0` (`BUNDLER_MODULES`: Rolldown's `\0rolldown/runtime.js`,
  which Vite 8.4 puts in the first chunk of a site with a CommonJS dependency, Vite's
  `\0vite/preload-helper.js`, Rollup's `\0commonjsHelpers.js`), are always allowed since 0.15.7 (#66);
  `allow: /^\0/` is no longer needed.
- `level: 'warn'` reports and lets the build finish. `onReport(modules)` is told the list.
- `misplacedModules(bundle, importedIds, options)` is the check alone, for a script of its own.
- It reads the bundler's graph (`getModuleInfo(id).importedIds`) in `generateBundle`, after other plugins
  (`order: 'post'`). Under Vite, add it to `worker.plugins` too for a worker's chunks. An output that
  inlines what `import()` loads (`inlineDynamicImports`, `codeSplitting: false`, or the `iife`/`umd`
  format in which Vite builds a worker by default) is one file by design and is not checked (#66); a
  worker built with `worker.format: 'es'` is.
- It does not judge size: a module the entry reaches statically is never reported, wherever it sits.

Homo's own 22-line `firstScreenStaysStatic` plugin does the same for its one entry; the tests run it on
Rollup and Vite 8 (Rolldown) builds where a group by file name takes the three maps into the entry's chunk.

## Brotli at quality 11 on Vercel: `precompressAssets()` (0.15.7)

Vercel compresses static files itself, with Brotli at quality 3: Arda found every probed file at exactly
that quality (2026-12-11), Azeroth within 14 bytes per file of a local quality 3, and on scripts that is
larger than the CDN's own gzip (Evo's 58 kB chunk: 58,456 B br, 57,460 gzip, 49,311 at quality 11). It
serves no precompressed copies, and a rewrite does not apply where a file exists. Evo, Azeroth and Arda
each wrote the same answer; `/bundler` now has it (#61):

```ts
// scripts/precompress.mjs, run after the build: "buildCommand": "vite build && node scripts/precompress.mjs"
import {precompressAssets} from '@dajiaohuang/orbcraft/bundler'
const {files, bytes, brotli} = await precompressAssets({dir: 'dist/assets'})
console.log(`precompress: ${files.length} files, ${bytes} → ${brotli} bytes`)
```

```ts
// vercel.json is JSON: write the rules once (or from a script) and put them before the project's own.
import {vercelBrotliRoutes} from '@dajiaohuang/orbcraft/bundler'
const {rewrites, headers} = vercelBrotliRoutes({path: '/assets'})   // Evo: {path: '/evo/assets'}
```

- **`precompressAssets({dir, out, quality, include, concurrency})`** compresses each file of `dir` that
  `include` takes (default `PRECOMPRESS_FILES`: scripts, stylesheets, JSON, source maps, SVG, text, XML)
  at `quality` (default 11) with Node's zlib, checks that each copy decodes to the built bytes (or
  throws), and places them as `out` says: `'vercel'` (default) moves each file to `<dir>-identity/` and
  writes its copy to `<dir>-br/` under the same path, so that `dir` keeps only the files not taken (the
  atlas `.bin`, images); `{br, identity}` names the two directories; `'sibling'` writes `<file>.br`
  beside each file, for nginx `brotli_static` or Caddy `precompressed`. Run it once, on Vercel's build
  only: a local build and its measurements keep `dist/assets` as built. It returns each file's bytes as
  built and at the quality.
- **`vercelBrotliRoutes({path, br, identity, extensions, cacheControl})`** gives the `rewrites` and
  `headers` the three sites carry: `/<path>/<file>` to `<path>-br/` with `Content-Encoding: br` when
  `Accept-Encoding` accepts Brotli (`ACCEPTS_BROTLI`), to `<path>-identity/` for the rest, `Vary:
  Accept-Encoding` on both, and `Cache-Control: public, max-age=31536000, immutable` on the path (for
  hashed names; `cacheControl: false` leaves it out). The identity branch is compressed by the CDN as
  before.
- **`br;q=0`.** `ACCEPTS_BROTLI` takes `br` as a coding of its own and refuses it with `q=0`
  (`br;q=0`, `br; q=0.000`), so such a client gets the identity file. Evo saw that the CDN then
  compresses it with its own Brotli anyway (13th round), and that a request whose `Accept-Encoding` is
  `br` or `br;q=0` alone arrives at a function rewritten by the CDN; only a header that also names gzip,
  as a browser sends, arrives as sent (14th round). Browsers do not send `br;q=0`.

What the sites measured live (each site's `docs/performance.md`):

| Site | What | Vercel (quality 3) | Quality 11 |
| --- | --- | ---: | ---: |
| Azeroth | entry `index-*.js` (458,111 B as built) | 165,854 | 135,091 (−18.5 %) |
| Azeroth | `/map` first screen, scripts and stylesheet | 290,872 | 235,224 (−19 %) |
| Arda | home page HTML, scripts and stylesheet | 130.3 KB | 109.0 KB (−16 %) |
| Arda | delivered content and two data files | 63.3 KB | 48.5 KB (−23 %) |
| Evo | first screen and the map's chunks | 192 kB | 161 kB (−16 %), LCP −0.23 s |

Arda's phone profile: the home page's first still frame 3,246 → 2,869 ms and interactive 3,331 →
2,970 ms against quality 3. `tests/unit/bundler-precompress-0157.spec.ts` checks the layouts, the
decoding, quality 11 against 3 on a real script, the rules and which `Accept-Encoding` values take the
Brotli branch.

## Measured

The repro lives in `.local/lazy-d3`; it is not committed (see "How to repeat" below).

- **The page.** The first screen is a site map: `createProjection('equal-earth')`, `drawRegions`
  and d3's `geoPath`, plus one unrelated lazy chunk, so the dynamic-import helper is part of the
  baseline.
- **The scenarios.** They add a lazy `import('@dajiaohuang/orbcraft/projections')` that calls
  `registerExtendedProjections()`, a lazy `/editor` import (`VectorEditor`, `pickFeature`), or both.
  The galaxy scenario is Stellaris's shape: the first screen draws with d3-geo alone, and a lazy
  kit imports `drawRegions`, `warmRegionPaths`, `extendedProjections`, `projectionDefinition`,
  `graticule` and `graticuleLabels`.
- **How it is counted.** "First" is the entry and every chunk it imports statically, minified by
  each Vite's default, gzip level 9 and brotli 11. "Δ" is the growth of First over the same page
  without the lazy import. Orbcraft is the worktree's packed tarball at 54d1110 plus `/bundler`.
  d3-geo 3.1.2, d3-array 3.2.5 and d3-geo-projection 4.0.0.

Vite 8.4.2 (Rolldown 1.4.0), gzip bytes:

| Scenario | No plugin: first / Δ / lazy | `splitModules()`: first / Δ / lazy | Copy of d3-geo (the sites' plugin): first / Δ / lazy | `manualChunks` d3: first / Δ / lazy |
| --- | ---: | ---: | ---: | ---: |
| first screen alone | 21,620 / — / 85 | 21,272 / — / 85 | 21,620 / — / 85 | 21,898 / — / 85 |
| + lazy `/projections` | 22,570 / **+950** / 7,769 | 21,585 / **+313** / 8,691 | 21,914 / +294 / 14,761 | 27,514 / +5,616 / 3,312 |
| + lazy `/editor` | 22,427 / **+807** / 5,924 | 21,453 / **+181** / 6,768 | 21,756 / +136 / 7,767 | 22,733 / +835 / 5,930 |
| + both | 23,309 / **+1,689** / 13,600 | 21,660 / **+388** / 15,361 | 21,970 / +350 / 21,511 | 28,273 / +6,375 / 9,163 |
| galaxy alone | 8,914 / — / 85 | 8,514 / — / 85 | 8,914 / — / 85 | 9,018 / — / 85 |
| galaxy + lazy sphere kit | 10,527 / **+1,613** / 20,409 | 8,644 / **+130** / 21,957 | 9,853 / +939 / 27,228 | 15,228 / +6,210 / 15,884 |

Vite 7.3.8 (Rollup 4.70.2), gzip bytes:

| Scenario | No plugin: first / Δ / lazy | `splitModules()`: first / Δ / lazy | Copy of d3-geo: first / Δ / lazy | `manualChunks` d3: first / Δ / lazy |
| --- | ---: | ---: | ---: | ---: |
| first screen alone | 21,986 / — / 88 | 21,754 / — / 88 | 21,986 / — / 88 | 22,279 / — / 88 |
| + lazy `/projections` | 23,107 / **+1,121** / 7,987 | 22,088 / **+334** / 8,877 | 22,375 / +389 / 15,263 | 28,078 / +5,799 / 3,541 |
| + lazy `/editor` | 22,820 / **+834** / 6,245 | 21,954 / **+200** / 7,108 | 22,121 / +135 / 7,970 | 23,150 / +871 / 6,263 |
| + both | 23,879 / **+1,893** / 14,140 | 22,178 / **+424** / 15,901 | 22,435 / +449 / 22,300 | 28,855 / +6,576 / 9,715 |
| galaxy alone | 8,769 / — / 88 | 8,551 / — / 88 | 8,769 / — / 88 | 8,856 / — / 88 |
| galaxy + lazy sphere kit | 10,602 / **+1,833** / 20,877 | 8,674 / **+123** / 22,449 | 9,880 / +1,111 / 27,922 | 15,329 / +6,473 / 16,325 |

Brotli follows gzip. Lazy `/projections`, for example: Vite 8 +858 → +306 B, Vite 7 +1,081 → +240 B.

What is left of Δ with the plugin, by module (Rollup's rendered bytes):

- No byte of d3.
- The site's own click handler and dynamic import.
- 429 bytes (`/projections`) or 230 bytes (`/editor`) of orbcraft's `core/projection.js`:
  `registerProjection` and `visiblePointProjector`, which share a module with `createProjection`.

`registerProjection` resets the camera range cache of that module, so it cannot be split off
without changing `core/projection.ts`; that file belongs to the projection-entry work.

The cost:

- **Lazy chunks.** They grow by 0.7–0.9 kB gzip in these tables. The d3 code is the same, but it
  is spread over more modules and imports more bindings from the first chunk.
- **First screen.** It shrinks by 230–400 B. The parts the page does not import are dropped whole.
- **Build.** Splitting took about 30 ms for d3-geo and 5 ms for d3-array in a warm process. A cold `vite build`
  measured on the sites' copies took 45–70 ms more with 0.15.3's plugin (Stellaris, Solar), the parse and split
  (34 ms) and the bundler's 266 more modules; in 0.15.4 it is 21–24 ms (`docs/names-chunks.md`, "Build time").
  Measured again for 0.15.9 (#29): a cold `vite build` (Vite 8.4.2, a fresh process each, nine runs, the 45-map
  page with `/editor`) took 59–66 ms without the plugins, 83–90 ms with `splitModules()` (+23 ms median) and
  82–90 ms with `copySharedChunks()` as well; importing `/bundler` takes 9 ms. Solar measured +87 ms on its
  own build, which this page does not reproduce (its machine, its modules): count on 20–90 ms.

The sites' copy keeps a few more bytes out of the first chunk in some cases, but its lazy chunks
carry a second d3-geo (+7 kB gzip for `/projections`).

### The sites, built with each configuration

These are copies of the sites' working trees at their installed 0.15.2 tarball, built by their own
Vite with three configurations:

- **theirs**: their `vite.config.ts`.
- **none**: without their d3-geo plugin.
- **split**: without it, with `splitModules()` from this worktree's `dist`.

The route figures count the entry, the route's chunks and their static imports. The lazy figures
count what a lazy module adds to that route. All figures are gzip bytes.

| Site, route or lazy module | theirs | none | split |
| --- | ---: | ---: | ---: |
| Azeroth (Vite 7.3.8), `/map` | 275,222 | 276,232 | **275,138** |
| Azeroth, + annotations (`/editor`) | 18,150 | 8,637 | **9,006** |
| Azeroth, + extra projections (`/projections`) | 16,524 | 7,009 | **7,767** |
| Stellaris (Vite 8.4.2), galaxy page | 131,239 | 136,248 | **131,082** |
| Stellaris, planet page | 171,510 | 176,516 | **170,588** |
| Stellaris, + sphere kit (`/projections`, `/guides`) on the galaxy page | 28,443 | 20,013 | **25,222** |
| Stellaris, + sphere kit on the planet page | 24,384 | 15,952 | **21,305** |

On both sites, `splitModules()` makes the route smaller than the sites' own plugin does:

- Azeroth's `/map`: −1,094 B against none, where their plugin gives −1,010.
- Stellaris's galaxy page: −5,166 B against none, where their plugin gives −5,009.

The lazy chunks it produces are 3.1–9.1 kB smaller than with their plugin. Arda no longer loads
`/projections`; its case is the "+ lazy `/projections`" row above.

## What the sites can remove

- **Stellaris.** Remove the `surface-d3-geo` plugin and its `lazyD3` pattern from
  `vite.config.ts`, and add `splitModules()`.
- **Azeroth.** Remove the `lazy-d3-geo-copy` plugin and its `lazyOnly` pattern, and add
  `splitModules()`. Keep its `manualChunks` for article metadata, which does not group d3.
- **Arda.** It can load `/projections` on demand again, with `splitModules()`.

All three need an orbcraft release with `/bundler`.

With 0.15.6:

- **Homo.** Its `firstScreenStaysStatic` plugin in `vite.config.ts` can be replaced by
  `firstScreenGuard()`.
- **Solar, Warhammer and any site that loads `/projections/<id>` one by one.** Add `copySharedChunks()`
  next to `splitModules()` (and to `worker.plugins` where a worker loads maps): choosing Mollweide or
  Robinson is one request.

With 0.15.7:

- **Evo, Azeroth, Arda.** `scripts/precompress-assets.*` becomes `precompressAssets({dir})` (Arda: once
  for `dist/assets` and once for `dist/content`); the rules in vercel.json are those of
  `vercelBrotliRoutes({path})`, the same header pattern. Keep the files moved and the rules' extensions
  in step: the defaults of both take `.svg`, `.map` and `.txt` too, so a vercel.json written for
  `js|css|json` alone needs `include: /\.(?:js|css|json)$/` (a moved file no rule rewrites is a 404).
- **Arda, Warhammer and any site with `copySharedChunks()`.** Nothing to change: the changed chunks now
  get new names, so the plugin can be turned on or off with assets cached `immutable`.
- **Homo.** `allow: /^\0/` in `firstScreenGuard()` can go; the guard may sit in `worker.plugins` with
  Vite's default `iife` worker. **Warhammer** on Vite 8.4 no longer needs an `allow` for Rolldown's runtime.
- **A site that loads several maps on demand** and draws one on the first screen (Solar, Warhammer, the
  atlas sites' map pickers) saves about 100 B gzip per map with `registerProjection(m.definition)` in the
  `import()` callback instead of `m.register()`, for about 50 B once in the first chunk
  (`docs/bundler-0157.md`, #64). Evo's workers keep `register()`.

With 0.15.8:

- **Solar.** Its d3 chunk of 1,274 B is over the default 1,024: drop the second `copySharedChunks()`
  instance and give the one plugin `maxBytes: ({moduleIds}) => moduleIds.every(isD3) ? 2048 :
  DEFAULT_COPY_MAX_BYTES` (`docs/bundler-0158.md`, #70).
- **Any site with an entry or worker named without a hash** (`main.js`, `sw.js`): serve it with
  `Cache-Control: no-cache`, or name it with a hash, before turning `copySharedChunks()` on or off.
- **`registerProjection(definition)` saves bytes only when the callback takes the definition alone**:
  `import('…/projections/<id>').then(m => m.definition)` and register that. A callback that keeps the whole
  module (`then(m => registerProjection(m.definition))` written so that `m` escapes, or `m.register` kept
  alongside) gains nothing over `m.register()`: Warhammer measured no saving that way.
- **Downstream builds are compared by pixels, not bytes.** The library's `dist` has been built with Vite 8.4.2 since
  0.15.7 (0.15.6: 8.3.6); its minifier writes the same code a little differently, so a site's hashed file names
  and contents move between those versions with no change in behaviour. Check a site's upgrade by what it draws.

With 0.15.9:

- **Solar.** The `maxBytes` function of 0.15.8 can go: the default now copies d3 and library chunks up to
  4,096 characters.
- **Solar, Warhammer, the atlas sites' map pickers.** Mollweide, Boggs, Wagner IV, VII and VIII and the three
  conic maps are one request each like the others; a site that preloaded or grouped them to hide the second
  request can drop that.
- **A site whose first screen draws with d3 alone** and loads maps on demand (Stellaris's galaxy page)
  registers them with `registerProjection(m.definition)`, or two shared chunks remain.
- **Evo.** Its pattern on `?orbcraft-split=` becomes `splitSource(id)` / `isSplitPart(id)`; its workers take
  `worker.format: 'es'` to load maps on demand. Fetch lazy maps after the first screen, as above.
- **Homo.** `matchZoom` beside `createProjection` is about 350 B gzip in production (was 0.6 kB brotli).
- **A site that looks names up by id** without families or properties imports `projectionLabels` instead of
  `projectionNames` (about 200 B gzip less).
- **Errors in production** (an unknown id, a map registered twice) throw an `Error` whose message is the id;
  the full message is written in development (Vite's dev server, Node). A site that matched the message
  text should match the id or test in development.

## Prefetch after the first screen on HTTP/2 (#62)

Evo measured (0.15.8, Vercel, HTTP/2): its first contentful paint was 0.75 s earlier when the chunks of the
maps a reader is likely to choose were fetched only after the entry had arrived and run, instead of being
listed as `<link rel="modulepreload">` in the HTML. On one HTTP/2 connection those requests share the
bandwidth with the first screen's, so preloading them early delays it. The recipe:

```ts
// after the first screen has drawn
const later = () => {
  import('@dajiaohuang/orbcraft/projections/mollweide')   // the module, not its definition: Vite preloads its imports
  import('@dajiaohuang/orbcraft/projections/robinson')
}
if ('requestIdleCallback' in window) requestIdleCallback(later, {timeout: 3000})
else setTimeout(later, 1500)
```

Keep Vite's `build.modulePreload` for what the first screen imports statically; do not add the lazy maps
to `index.html`. With `copySharedChunks()` each map is one file, so one `import()` fetches all of it.

## Maps in a worker (#31, #51)

A Vite worker that imports `createProjection` and loads maps with `import()` carries no `registerProjection`
with `m.register()` (each map registers itself); with `registerProjection(m.definition)` the worker carries it
(+54 B gzip, production). Vite's default worker format, `iife`, inlines every `import()` into the worker
(+930 B gzip for Mollweide alone); a worker that should load maps on demand takes `worker: {format: 'es'}`
(and `plugins: () => [splitModules(), copySharedChunks()]`). What a worker still carries beyond this is its
own code's use.

## How to repeat

`.local/lazy-d3` holds the repro and is not committed (`.local/` is ignored):

- `app/` holds the scenarios.
- `configs/` holds the configurations.
- `measure.mjs [--bundler vite,vite7] [--config none|split|copy|manual] [--scenarios …]` prints
  the tables.
- `attribute.mjs <bundler> <scenario> <config> [baseline]` prints the rendered bytes of each module.
- `repack.sh` builds and packs the worktree and installs the tarball.

`package.json` pins `vite@8.4.2` and `vite7` as `npm:vite@7.3.8`.

In the unit tests, `tests/unit/bundler-split.spec.ts` has two size checks:

- Under Rollup, lazy `/projections` or `/editor` adds no byte of d3 to the first screen.
- Under Vite 8, minified, lazy `/projections` adds at most 450 B gzip, and more than 800 B without
  the plugin.

</details>
