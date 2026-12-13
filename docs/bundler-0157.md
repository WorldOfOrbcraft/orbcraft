# 构建后校验块名

[当前指南 · 构建、站点与测量](guides/tools.md) · [手册](README.md)

复制和压缩结束后，从最终目录读取清单，再沿静态依赖计算首屏。

**验收方法**　换一次构建哈希，检查报告能否找到新文件，并核对 Brotli 产物实际大小。

## 相关入口

[`./bundler`](guides/tools.md#bundler) · [`./site`](guides/tools.md#site)

<details>
<summary>历史资料 · /bundler in 0.15.7: names after the copy, short copies, the guard on Vite 8.4, Brotli 11, two ways to register</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

The use and limits are in `docs/bundling.md`: "One request for a map chosen later", "The first-screen
guard" and "Brotli at quality 11 on Vercel". This page records what changed and the evidence.

## #65: a file name means one content

**Cause.** `copySharedChunks()` changes the importers of a copied chunk in `generateBundle`, after Rollup or
Rolldown hashed their names from their code. 0.15.6 kept the names, reasoning that an importer's hash already
depended on the copied chunk. It did not depend on the copy itself: the same name was written with one content
with the plugin and another without (Arda: `MapPage-BYY_9pQr.js`; Warhammer: 8 files, among them the first-screen
entry whose preload lists Vite rewrites). With hashed files cached `immutable`, turning the plugin on or off
could serve the old bytes.

**What changed.** After the copies, each changed chunk whose name has a hash, and each chunk whose code names a
renamed one (the entry that `import()`s a map, and so on up), gets a new hash (`renameChanged`, exported with
`hashIn`): SHA-256 of the chunk's own name and of the name and final code of every chunk its code names,
directly or through others, encoded in the same characters (`output.hashCharacters`, or the smallest of hex,
base36 and base64 that holds the old hash) and to the same length, so source map columns stay true. Where the
hash is comes from `preliminaryFileName` (`assets/a-!~{002}~.js`). The code, `imports` and `dynamicImports` of
every chunk and the text of every asset that named an old name are rewritten. Under Rollup the bundle's keys
move; Rolldown ignores assignments to the bundle and takes each chunk's new `fileName` (checked: the file is
written under it, Vite's manifest and HTML name it, and Vite's preload lists, written after this plugin, list
it). A name without a hash (`[name].js`) is kept; its code is rewritten. `onRename` is told the renames.

**Evidence** (`.local/measure-copy.mjs`, every `/projections/<id>` loaded with its own `import()`):

| | Rollup 4.70.2 | Vite 8.3.6, minified |
| --- | ---: | ---: |
| names in both builds (on, off) whose content differs, 0.15.6 | 7 | 37 |
| the same, 0.15.7 | 1 (`main.js`, the entry, no hash) | 0 |
| two builds with the plugin, file for file | equal | equal |

**At the release** (Vite 8.4.2): two real sites built from this release's tarball in temporary worktrees, once with
`copySharedChunks()` and once without, in the same directory: Warhammer (Vite 8.4.2; 0.15.6 gave 8 names with two
contents, among them the first-screen entry) 0 of 429 names in both; Arda (Vite 7.3.8) 0 of 27. In both the only
file in both builds that differs is `index.html`, which has no hash and names the entry and, in Arda, its route
preload lists; every script it names exists. From Vite 8.4 (Rolldown 1.4) a chunk's hash also follows the
project's root: the same code built in two directories gets two names. The test below therefore builds its three
pages in one directory (in three, "two builds with the plugin are the same" failed under 8.4 and the comparison of
names in both builds compared none); `copySharedChunks()` itself gives the same names for the same build.

`tests/unit/bundler-copy-0157.spec.mjs` builds the three-map page with an HTML entry under Rollup and Vite 8 with
the plugin on, off and on again: every hashed name in both holds the same bytes; the copied-into chunks and the
entry have names the build without the plugin does not have; under Vite the entry's preload lists no longer
name `math-….js` while the build without the plugin's do; every `./x.js` in every chunk, every preload list
entry, every manifest `file` and the HTML's script exist; two builds are equal. `renameChanged` is checked on
small bundles (a chain of renames, an unhashed entry, an asset, hex characters, keys kept for Rolldown).

## #63: the copy is written as a minifier would

**Cause.** The copied statements kept the chunk's minified text but took `$oc0`, `$oc1`… names, an alias
`const e=$oc3` where the importer's name was a word of the chunk (a minifier's `e`, almost always), and a `;`
around them (`;;`). Arda measured Mollweide +87 B and Winkel +46 B over what a minifier gives.

**What changed.** For a chunk on one line (minified), the fresh names are the shortest identifiers that are no
word of either code and no reserved word (`a`, `c`, …); the sequence starts again for each importer, so an
importer's code does not depend on the other chunks of the build. Where the importer's name for a binding is a
word of the chunk, the importer's own references are renamed to the copy's name (scopes resolved; shorthand
properties kept), unless it exports the binding by that name or holds `eval`/`with`, where the alias stays.
Declarations of one kind in a row are joined, a function declaration takes no `;`, and no `;` is added where the
code before ends a statement. `names: 'readable'` keeps `$oc…`, the default for code on several lines.

**Evidence.** Vite 8.3.6, minified, all 45 maps each with its own `import()`, bytes (minified / gzip) of a map's
chunk and what it loads that the first screen has not:

| Map | without the plugin | 0.15.6 | 0.15.7 |
| --- | ---: | ---: | ---: |
| Mollweide | 1,917 / 1,210 (3 requests) | 1,480 / 937 (2) | **1,347 / 905** (2) |
| Winkel tripel | 2,697 / 1,714 (3) | 2,117 / 1,195 (1) | **1,941 / 1,141** (1) |
| Robinson | 3,077 / 1,743 (2) | 2,615 / 1,463 (1) | **2,476 / 1,422** (1) |
| Aitoff | 1,735 / 1,156 (3) | 1,261 / 795 (1) | **1,132 / 766** (1) |
| all 45, summed | 80,706 / 48,610 (103) | 62,302 / 36,461 (53) | **57,706 / 35,146** (53) |

No `$oc` is left in any chunk under Vite (36 chunks had one in 0.15.6). Rollup without a minifier keeps the
readable names, and its sums move by renaming alone (133,022 → 132,820 B). The test file checks the short copy
on a small bundle (exact output, results equal) and loads all 45 maps under Rollup and Vite 8, each projecting
and inverting 169 points exactly as the unbundled module does.

## #66: the guard and Vite 8.4, and a worker

**Cause.** Under Vite 8.4.2 (Rolldown 1.4.0) a site with a CommonJS dependency failed its first build: Rolldown
puts `\0rolldown/runtime.js` in the first chunk and no import of the site reaches it, so the guard reported it
(Warhammer). In a worker, which Vite builds as one `iife` file with `import()` inlined, every module the worker
loads with `import()` was reported (Homo, which `docs/bundling.md` told to add the guard to `worker.plugins`).
Homo worked around the first with `allow: /^\0/`.

**What changed.** Modules whose id starts with `\0` (`BUNDLER_MODULES`, exported: Rolldown's runtime, Vite's
preload helper and module-preload polyfill, Rollup's CommonJS helpers) are always allowed. An output that
inlines `import()` (`inlineDynamicImports`, `codeSplitting: false`, or the `iife` or `umd` format) is one chunk by
design and is not checked; its report is empty. A worker built with `worker.format: 'es'` is checked as before.

**Evidence.** With the 0.15.6 guard, Vite 8.4.2 reports `\0rolldown/runtime.js` on the page and, in the `iife`
worker, the runtime and `heavy.js`; with this one both reports are empty. `tests/unit/bundler-guard-0157.spec.mjs`
builds that page (a CommonJS module, a lazy map, a worker that `import()`s a module) with the guard on the page
and in `worker.plugins`, worker format `iife` and `es`, under the installed Vite, which is 8.4.2 since the release
(the devDependency moved from 8.3.6; the test checks the version), so it runs in every `test:unit` and nothing is
skipped. `ORBCRAFT_VITE_84` may name another Vite's `dist/node/index.js` to run the same builds under it too.

## #61: `precompressAssets()` and `vercelBrotliRoutes()`

Evo, Azeroth and Arda each wrote a script that compresses the build at Brotli quality 11, moves each file to
`<dir>-identity/` and its copy to `<dir>-br/`, and a vercel.json that serves them by `Accept-Encoding`, because
Vercel's CDN compresses at quality 3 and serves no precompressed copies. `/bundler` now has the script
(`precompressAssets({dir, out, quality, include, concurrency})`, Node's zlib, each copy checked to decode to the
built bytes, also a sibling `.br` layout and named directories) and the rules (`vercelBrotliRoutes({path, br,
identity, extensions, cacheControl})`, with `ACCEPTS_BROTLI`, the sites' header pattern byte for byte, which
refuses `br;q=0`). The sites' live numbers and the CDN's handling of `br;q=0` are in `docs/bundling.md`.
`tests/unit/bundler-precompress-0157.spec.mjs` checks both layouts, the decoding, quality 11 against 3 on a real
script, the rules, 16 `Accept-Encoding` values, and that no plugin import carries zlib.

## #64: two ways to register a map loaded on demand

0.15.6 (#51) gave each `/projections/<id>` a `register()` that does what `registerProjection` does for its own
id, so that a page whose first chunk holds `createProjection` does not carry `registerProjection` for maps it may
never load. Where that first chunk also holds the registry (every site that draws a map on the first screen),
each lazy chunk then carries the check and the import of the registry's bindings.

One function cannot do both: code shared by the lazy chunks has to sit in a chunk they all load, and that is the
first one (a module of its own would be a chunk of its own, the request `copySharedChunks()` removes, or a copy
in each chunk, which is what `register()` is). Both ways exist and give the same registry:

```ts
// register(): nothing in the first chunk, the registration in each map's chunk.
const load = () => import('@dajiaohuang/orbcraft/projections/mollweide').then(m => m.register())
// registerProjection(definition): the registration once in the first chunk, each map's chunk its definition only.
import {registerProjection} from '@dajiaohuang/orbcraft'
const load = () => import('@dajiaohuang/orbcraft/projections/mollweide').then(m => registerProjection(m.definition))
```

Measured (Vite 8.3.6, minified, d3-geo-projection external; a first screen with `createProjection` and the
maps each with its own `import()`; gzip of the first chunk / of the lazy chunks summed):

| Maps | `register()` | `registerProjection(m.definition)` | difference |
| --- | ---: | ---: | --- |
| 1 (Mollweide) | 9,548 / 519 | 9,601 / 416 | first +53, lazy −103 |
| 8 | 9,698 / 3,707 | 9,744 / 2,889 | first +46, lazy −818 (−102 each) |

So: a page that loads a map on demand often (Solar, Warhammer, the atlas sites' map pickers) saves about
100 B gzip per map with `registerProjection(m.definition)` and pays about 50 B once; a page that should carry
nothing for maps it may never load (Evo's workers, the reason for #51) keeps `register()`. Nothing in the
library changed. `tests/unit/register-paths-0157.spec.mjs` builds both pages (where the check sits, the costs
within bounds) and, in fresh processes, registers eight maps each way and both after each other: the same
projections and inverses, and no error.

## Sizes of `/bundler`

Build time only, in Node. Bytes minified / gzip, bundled as `tools/perf/entry-sizes.mjs` bundles (Bun.build,
NODE_ENV production, dependencies external, `target: 'node'`); 0.15.6 from its tag's `dist`, the same numbers
as `docs/entry-sizes.md`.

| Import | 0.15.6 | 0.15.7 |
| --- | ---: | ---: |
| `./bundler`, the whole entry | 20,320 / 7,406 | 27,868 / 10,653 |
| `splitModules` | 8,958 / 3,461 | 8,958 / 3,464 |
| `copySharedChunks` (now with `renameChanged`) | 13,516 / 4,894 | 18,036 / 6,768 |
| `firstScreenGuard` | 1,075 / 614 | 1,206 / 694 |
| `precompressAssets` | — | 1,949 / 1,035 |
| `vercelBrotliRoutes` | — | 834 / 498 |
| `renameChanged` | — | 2,634 / 1,308 |

`splitModules` keeps its minified size (8,958 B, the bundle's text differs slightly, +3 B gzip); no plugin import carries
the precompression or zlib, and `splitModules` and `firstScreenGuard` carry no `node:crypto` (tests). No browser
entry changed.

## Proof at the release

On the release commit (Vite 8.4.2): `bun run check`, `bun run build:lib` and `bun run test:unit` exit 0 (1110 tests,
0 skipped, 0 failed). The 20-seed corpus with every map, framed and with `FRAMELESS=1` (`runCorpus` 650 views a seed
with meridians and crowds 0.3, and again with `whole`; Winkel tripel 100; the conic maps and transverse Mercator 130;
`runPolarCorpus` 600, and 60 each with the four and with Winkel tripel as cylinders under clip circles): wrong 0 and
differs 0 in every run. `node tools/weakenings.mjs`: 64 of 64 weakenings caught, and the tests pass without one.

</details>
