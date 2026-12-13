# 无哈希入口与复制上限

[当前指南 · 构建、站点与测量](guides/tools.md) · [手册](README.md)

为每个目标块分别设置复制预算。入口名固定时也要通过清单追踪它的依赖。

**验收方法**　用一个很大的共享块和两个小入口比较总复制量和单块开销。

## 相关入口

[`./bundler`](guides/tools.md#bundler) · [`./site`](guides/tools.md#site)

<details>
<summary>历史资料 · /bundler in 0.15.8: a copy limit per chunk, entries without a hash</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

The use and limits are in `docs/bundling.md`, "One request for a map chosen later". This page records what
changed and the evidence.

## #70: `maxBytes` per chunk

**Cause.** `copySharedChunks({maxBytes})` took one number for every chunk. Solar's shared d3 chunk renders to
1,274 B, over the default 1,024; raising the limit for every chunk would also copy the site's own larger shared
chunks, so Solar added a second plugin instance with a larger limit and an `include` for d3. Two instances
parse and rename twice and each one's renames are inputs of the other.

**What changed.** `maxBytes` is `number | ((chunk: CopyCandidate) => number)`. The function is called once per
chunk that passed the other cheap checks (not an entry, not loaded with `import()`, not on the first screen, no
source map, no `import()` or CSS of its own, with importers), with `{fileName, moduleIds, bytes}`; `bytes` is the
length of its rendered code, the number compared. A chunk is copied when `bytes <= limit`, so a limit that is not
a number (`NaN`, `undefined`) copies nothing. `CopyCandidate` is exported from `/bundler`. With a number or no
option the code path and the order of the chunks are those of 0.15.7.

```ts
import {copySharedChunks, DEFAULT_COPY_MAX_BYTES, splitModules} from '@dajiaohuang/orbcraft/bundler'
const isD3 = (id: string) => /[\\/]node_modules[\\/]d3-/.test(id)
export default defineConfig({plugins: [splitModules(), copySharedChunks({
  maxBytes: ({moduleIds}) => moduleIds.every(isD3) ? 2048 : DEFAULT_COPY_MAX_BYTES,
})]})
```

**Evidence.** `tests/unit/bundler-copy-0158.spec.mjs`:

- On small bundles: a number applies to every chunk, a function gives each its own and is told exactly the
  name, module ids and length of each candidate (and only of candidates, not the entry or the maps), `NaN`
  copies nothing, and the default, `maxBytes: 1024` and `() => 1024` write the same code.
- Every `/projections/<id>` loaded with its own `import()`, under Rollup 4.70.2 and Vite 8.4.2 (minified): the
  default, the number and the function giving the default write the same files; the d3-only limit of 4,096
  copies more. Rollup (unminified): `aitoff` (1,625 B), `math` (1,143) and `wagner` (3,368) as well, 53 → 50
  files. Vite: `wagner` (1,208 B, `wagner.js` and `math.js`), 51 → 50 files. No chunk with a module outside d3
  over 1,024 is copied. Every map still projects and inverts as the unbundled module.
- Byte for byte against 0.15.7 (`.local/compare-0157.mjs`, not committed: `src/bundler` of a7cf5ba imported as
  TypeScript beside this build's `dist`): the three-map page and the all-maps page, under Rollup and Vite 8.4.2,
  each with a hashed and an unhashed entry, 8 builds (5 to 53 files): every file identical.

## Review of #65: an entry without a hash

0.15.7 renames each changed chunk whose name has a hash and each that names one; a name without a hash keeps it
and its code is rewritten. Checked under Rollup (`entryFileNames: '[name].js'`) and Vite 8.4.2
(`output.entryFileNames: 'main.js'`) on the three-map page with the plugin off and on, in one directory: no
`main.js` in the renames, `main.js` has two contents, every chunk the new `main.js` names exists, every chunk
the old one names and the new build lacks is a renamed one, every hashed name in both builds holds one content.

So a stale `main.js` (cached, or served from a CDN edge) asks for the old names; once a deploy without them is
live they are 404s. The code cannot fix this: renaming a file the site names by hand (in HTML, a service worker,
another origin) would break those references. `docs/bundling.md` gives the two answers: give the entry a hash
(Vite's default, with the HTML the only unhashed file) or serve unhashed files with `Cache-Control: no-cache`
and keep hashed ones `immutable`.

## Sizes

`bun tools/perf/entry-sizes.mjs`, 0.15.7 (`src/bundler` of a7cf5ba, `bun run build:lib`) and 0.15.8, bytes
minified / gzip. Only `src/bundler` changed; no browser entry changed.

| Entry or import | 0.15.7 | 0.15.8 | Δ gzip |
| --- | ---: | ---: | ---: |
| `./bundler` | 27,864 / 10,650 | 27,964 / 10,702 | +52 |
| `/bundler copySharedChunks` | 18,032 / 6,767 | 18,132 / 6,823 | +56 |
| `/bundler splitModules` | 8,958 / 3,464 | 8,958 / 3,464 | 0 |
| `/bundler firstScreenGuard` | 1,206 / 694 | 1,206 / 694 | 0 |
| `/bundler precompressAssets` | 1,949 / 1,035 | 1,949 / 1,035 | 0 |
| `/bundler vercelBrotliRoutes` | 834 / 498 | 834 / 498 | 0 |
| `/bundler renameChanged` | 2,634 / 1,308 | 2,634 / 1,308 | 0 |

An import that does not use `copySharedChunks` is unchanged to the byte.

</details>
