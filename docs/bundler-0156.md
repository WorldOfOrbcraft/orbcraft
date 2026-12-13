# 延迟加载与首屏预算

[当前指南 · 构建、站点与测量](guides/tools.md) · [手册](README.md)

把可选投影置于动态导入边界，单独为默认页面设置首屏预算。

**验收方法**　冷启动时观察请求，确认未选择的公式没有通过汇总入口提前进入依赖图。

## 相关入口

[`./bundler`](guides/tools.md#bundler) · [`./site`](guides/tools.md#site)

<details>
<summary>历史资料 · /bundler in 0.15.6: one request for a map chosen later, and a first-screen guard</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Two build plugins join `splitModules()`. Their use and limits are in `docs/bundling.md`, "One request
for a map chosen later" and "The first-screen guard".

## `copySharedChunks()` (#53, #58)

Choosing Mollweide, Robinson or Aitoff through `/projections/<id>` cost two requests: the map and
d3-geo-projection's `math.js`, a chunk of its own because several lazy chunks share it. Neither Rollup
nor Rolldown copies a module, so the plugin copies small chunks after rendering. The rules are:

- Only chunks that the entries never load statically, at most `maxBytes` (1024) of rendered code,
  without state.
- Each importer gets the statements it needs, renamed apart, and the chunk is dropped once every
  importer has a copy.
- The first-screen chunks are never changed. Under Vite only the entry's preload list loses the
  dropped file.

It is a plugin of its own rather than an option or the default of `splitModules()`. It cannot prove
that no code compares a copied function by identity across chunks, and a site that imports only
`splitModules` should not carry it.

For "only referenced by one module, merge back": a bundler already puts a module that one module
imports into that module's chunk. A small part or module gets a chunk of its own only when two or more
chunks share it, and that is the case this plugin handles.

### Evidence

`tests/unit/bundler-copy-guard-0156.spec.mjs` checks the three-map page under Rollup 4.70.2 and Vite
8.3.6 (Rolldown):

- Each map costs 2 requests before and 1 after.
- The Rollup first screen is the same byte for byte. The Vite first screen is not larger (22,878 →
  22,728 B gzip).
- The maps project and invert exactly as the unbundled modules do.

The same file checks each refusal (state, identity, effects, cycle, size, `include`) on small
bundles, and that each export of `/bundler` carries only its own code.

A local run loads each of the 45 `/projections/<id>` modules with its own `import()`. Every map's
results equal the unbundled ones under both bundlers. Requests go from 103 to 92 (Rollup) and from 103
to 53 (Vite).

## `firstScreenGuard()` (#60)

The guard fails the build when a chunk an entry loads statically holds a module that only `import()`
reaches, and lists `chunk: module`. Options:

- `entries` and `allow` take a RegExp or a function.
- `level: 'warn'` reports without failing.
- `onReport` receives the list of modules.

`misplacedModules()` is the check alone. It generalises Homo's `firstScreenStaysStatic` to several
entries. The tests run it under Rollup and Vite 8, where a chunk group matched by file name takes the
three maps into the entry's chunk.

## Sizes of `/bundler`

The entry is build-time only and runs in Node. Sizes are bytes minified / gzip, bundled as
`bun tools/perf/entry-sizes.mjs` bundles them.

| Import | 0.15.5 | 0.15.6 |
| --- | ---: | ---: |
| `./bundler`, the whole entry (`dist`; 0.15.5 from `docs/entry-sizes.md`) | 9.2 k / 3.6 k | 20,320 / 7,406 |
| `splitModules`, both from source | 9,109 / 3,460 | 9,132 / 3,467 |
| `splitModules` from `dist` | — | 8,958 / 3,461 |
| `firstScreenGuard` from `dist` | — | 1,075 / 614 |
| `copySharedChunks` from `dist` | — | 13,516 / 4,894 |

`splitModules` grows by 23 / 7 bytes from source to source. The scope walker it shares with the copy
moved to `bundler/ast.ts` and now takes an optional callback for each identifier that names a
top-level binding. The import does not carry the copy or the guard, which a test checks.

</details>
