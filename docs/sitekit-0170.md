# 站点接入顺序

[当前指南 · 构建、站点与测量](guides/tools.md) · [手册](README.md)

先定义站点与资源目录，再构建并检查首屏入口和资源授权记录。

**验收方法**　用本地生产产物打开主页和深层链接，检查静态资源基址。

## 相关入口

[`./site`](guides/tools.md#site) · [`./bundler`](guides/tools.md#bundler)

<details>
<summary>历史资料 · The site kit (0.17.0, lib-sitekit-0170)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Twenty-three atlas sites each carry their own `scripts/vercel-json.ts` (or `vercel-config.ts`), `precompress.ts`,
`serve.ts` and `smoke.ts`: 2,104 lines between them, the same four jobs written again with small differences and
small mistakes. This line puts the shared part into a Node-side entry, `@dajiaohuang/orbcraft/site`, beside
`./bundler` and `./perf`, with a command, `orbcraft-site`. A site then writes a `site.config.mjs`. Branch
`lib-sitekit-0170` from `next` at ad5df2f.

Checked against 0.16.0 first: `./bundler` had `precompressAssets` and `vercelBrotliRoutes` (0.15.7) and `./perf` had
`serveStatic`, `launchBrowser`, `closeBrowser` and `killProcessTree` (0.16.0, #93); #110 (taskkill not found under a
long PATH) was fixed on `next` in 31518ab, which runs `taskkill` by its full path. Nothing wrote vercel.json, checked
.vercelignore or licensing records, served a build by its vercel.json, or ran a smoke test. `.bin` was not
compressed by default and nothing kept the compressed extensions and the routed ones in step (#105).

```js
// site.config.mjs
import {defineSite, contentGuard, forbiddenFields} from '@dajiaohuang/orbcraft/site'
export default defineSite({
  routes: ['/', '/entries/aquilonia', '/about'],
  vercel: {buildCommand: 'bun run build && orbcraft-site precompress', precompressed: ['/assets', {path: '/content', hashed: false}]},
  smoke: {routes: [{path: '/', mark: 'map-drawn', canvas: true}, {path: '/entries/aquilonia', text: 'Aquilonia'}], screenshots: '.local/shots'},
  checks: [contentGuard({name: 'names-only', files: {dir: 'content'}, audit: forbiddenFields(['body', 'summary'])})],
})
```

```
orbcraft-site vercel [--check]   orbcraft-site precompress   orbcraft-site check [name …]
orbcraft-site serve              orbcraft-site smoke [--shots dir]   orbcraft-site licensing-template record.json
```

## vercel.json: written, read as Vercel reads it, and checked against the build

- `vercelSiteConfig(options)` writes the four parts every site wrote: the Brotli rewrites and headers of each
  precompressed folder (`vercelBrotliRoutes`), `immutable` only for hashed folders (`/assets` by default; `/content`
  can be `hashed: false` and is then `no-cache`), `no-cache` for everything else, and the single-page fallback to
  `/index.html` that leaves the precompressed folders, their `-br`/`-identity` copies and the data folders
  (`/data` by default) alone — so a missing data file is a 404, not the page with status 200. `spa` can instead be a
  list of route patterns (traveller's `/(en|zh)/(.*)`); `rewrites`, `headers`, `redirects` and `extra` are appended.
- `routeVercel(config, request, exists)` answers a request as Vercel does from a static output: redirects, then a
  file at the path, then the first rewrite whose source and `has`/`missing` conditions match (a rewrite never applies
  where a file exists), else 404; the headers of every matching rule, a later one winning. Sources are read as
  path-to-regexp 6 reads them (`:name`, `:name(re)`, `:name*`/`+`/`?`, unnamed groups, lookaheads, case-insensitive,
  optional trailing slash). `cleanUrls` and `trailingSlash` are not modelled (no site uses them).
- `lintVercelConfig(config, {files, routes, data})` uses it: rules given twice; each route answers with the page,
  uncached; a missing data file not answered with the page; and, with the built files, each file requested at its
  own URL with and without Brotli: a file moved to `<dir>-identity` that no rewrite serves is a 404 (the #105 trap:
  `.bin` compressed but not routed), copies sent with `Content-Encoding: br` only to clients that accept it,
  `immutable` only on names with a hash, pages not cached. Findings are grouped by folder and kind, so a build not
  yet precompressed is one issue per folder rather than one per file.

Run on every site's committed vercel.json and local `dist` (read only): hyborian and lovecraft give
`/assets/(.*)` its `Cache-Control` twice (headers[3] repeats headers[0]; harmless, now reported); 12 sites' local
builds are not precompressed (they precompress only on Vercel), which the lint says per folder; no route or data
fallback errors. 10,000 URLs (20,001 files, two requests each) lint in 88 ms; `routeVercel` takes 2.8 µs a request.

## .vercelignore (`checkVercelIgnore`)

Read with the rules of .gitignore that Vercel applies (`parseIgnore`, `ignoredBy`: unanchored names match at every
depth, `/` anchors, `dir/` matches folders, `!` negates, a path inside an ignored folder stays ignored). It reports a
needed path that is left out (package.json, the lockfile, index.html, src, public, vite.config.* — or `keep`), and
each pattern without a slash that also hides a folder below the top, with the anchored form: `data` hiding
`public/data` (hyborian's report) is an error when inside a needed path, a warning elsewhere; `allow` acknowledges a
folder meant to go (one the build generates again).

On the sites as they are: lovecraft's `content` also leaves out `src/content` (error; that folder holds only
`data.ts`, which the next line ignores too, so it is probably generated — to confirm, then `allow` it or write
`/content`); continent, glorantha, megacity, rune-world and toril's `perf/` also hides `scripts/perf` (warning).
hyborian's and lovecraft's `/data` are already anchored.

## Precompression with the routed extensions (#105)

- `./bundler`: `precompressAssets({extensions})` takes the same list as `vercelBrotliRoutes({extensions})` (with
  `include` it throws, to keep one source); `PRECOMPRESS_EXTENSIONS` (the existing default, now named and shared by
  both), `PRECOMPRESS_DATA_EXTENSIONS` (`bin`, `pbf`, `wasm`, `geojson`, `topojson`) and `extensionPattern()`. The
  defaults of both functions are unchanged: a site that relied on them gets the same files and rules.
- `./site`: `SITE_PRECOMPRESS_EXTENSIONS` is both lists, the default of `vercelSiteConfig` via the configuration;
  `precompressSite(config)` compresses each precompressed folder with exactly the extensions the generated rules serve,
  so the two cannot differ. `orbcraft-site precompress` names files that do not shrink.
- Measured (Brotli in Node, the built files): traveller's `territory.bin`, 226,523 B: gzip -9 94,921, Brotli 3 (what
  Vercel sends) 100,590, Brotli 11 72,823 — 27.8 KB (28 %) less per first visit, 356 ms to compress. snaiad's
  `atlas.bin` (266,496 B) and `atlas-coarse.bin` are packed already: Brotli 11 gains nothing (+5 B); such files
  are better kept out (another extension or folder), which the command now points out.

## Serving the build as deployed (`serveVercel`)

A static server on 127.0.0.1 (port 0: a free one) that answers by `routeVercel` from the site's own vercel.json —
Brotli copies with their headers, cache headers, the fallback — so that local measurement and the smoke test go
through the rules that are deployed, not a copy of them (hyborian, lovecraft, open-worlds, scp and traveller each
copied the rules by hand into a serve.ts). Paths cannot leave the folder. Content types for every built type.

## Smoke test (`runSmoke`)

Serves the build (or takes an `origin`), opens each route at each viewport (desktop 1366 × 820, phone 390 × 844 @2;
or the site's), and collects page errors, console errors, failed requests and HTTP ≥ 400 (`ignore` patterns), then
runs the route's checks and takes screenshots (`<viewport>-<name>.png`). Each page has a time limit (twice
`timeoutMs`); contexts and pages close within `closeTimeoutMs`. The browser is ./perf's `launchBrowser` and is
closed with `closeBrowser`, which ends the process tree when Chrome does not close (taskkill by its full path, #93,
#110); the report says whether that happened. Nothing waits on a fixed sleep or a fixed port.

Measured on hyborian's real build with its committed vercel.json (Brotli assets): 10 page loads (5 routes × 2
viewports, `networkidle`, map canvas non-blank, texts) in 13.1 s including the browser's start, 1.1–1.3 s a page,
all clean, browser closed by itself. Its own smoke.ts used a fixed port and `Bun.sleep(600)` before the first page.

## Licensing record (`licensingTemplate`, `checkLicensing`)

The template writes docs/licensing.md from a record with every field the sites came to need: per source its link,
access date, robots.txt result (`allowed`, `disallowed`, `unreadable`, `none`, with the robots.txt URL) and use, the
short quotations relied on, the required notice and how the site complies; it throws on a malformed date, link or
robots value. The check reads hand-written prose as well as the template's table: a link, an access date near
`accessed`/`checked`/`访问`/`核对`, a quotation, a robots.txt statement; quotations over 80 words are a warning; in
the table, each row needs a link, a date and a robots result.

On the 21 sites' records: 15 pass. continent, scp, snaiad, toril and traveller say nothing of robots.txt; dune has no
quotation of the terms it relies on. These are findings for the sites' writers, not changes made here.

## Checkers and content guards (extension points)

- A checker is `{name, run(context)}` returning issues (`{checker, severity, message, file}`); `context` gives the
  root, configuration, output folder, its file list (listed once, shared) and `read(path)`. Built in:
  `vercel-json` (the file equals the configuration's, then the lint), `vercelignore`, `licensing`. A site lists its
  own in `checks`; a shared package calls `registerSiteChecker()` once and every site importing it runs it — neither
  changes the library. `default: false` runs one only when named. A checker that throws is reported as an error.
- `contentGuard({files, load, audit})` makes a checker from any `audit(pack, file)` that returns messages or
  issue-like objects. The names-only pack mode is lib-model's (this release, not merged into this branch): once it
  lands its audit is passed here, one line of configuration. Until then `forbiddenFields(['body', 'summary', …])` is a
  generic guard (any non-empty field of those names, at any depth) for the map-only sites' no-prose rule.
- The smoke test takes `SmokeCheck`s (`{name, run(page, visit)}`) per route or for all routes; the built-in ones
  (`selector`, `text`, `mark`, `canvas`) are `SMOKE_CHECKS` and can be composed the same way. `perf` can be given
  to `runSmoke` to use another browser launcher.

## Sizes and modularity

`./site` is a new entry for Node (`tools/perf/entry-sizes.mjs` measures it as Node, as /server and /bundler; one line
there). Against ad5df2f, `tools/perf/entry-sizes.mjs`: 176 of 185 rows unchanged to the byte, every browser entry
among them. Changed: `./bundler` 12,201 → 12,353 B gzip; its probes `precompressAssets` 1,035 → 1,180 B,
`vercelBrotliRoutes` 498 → 518 B (the shared list and `extensionPattern`), the rest ±3 B of minifier noise. New:
`./site` 11,180 B gzip in all; one function brings only its module (`tests/unit/shaking-0170-site.spec.mjs`):
`routeVercel`+`lintVercelConfig` 2,553 B, `checkVercelIgnore` 1,304 B, the licensing pair 1,562 B, `serveVercel`
2,183 B, `runSmoke` 4,102 B. /bundler takes nothing of ./site. ./site loads `scripts/phone-perf.mjs` (./perf) at run
time, only when a smoke test launches a browser, and depends on no new package (Playwright is the site's, as for
./perf).

## Tests

`tests/unit/site-0170.spec.mjs` (17 tests): source patterns; routing; the generated config passing its own lint on a
precompressed build with `.bin` and an unhashed `/content`; each site mistake reported (extensions compressed but not
routed, a rule twice, immutable without hash, a fallback over /data); grouping; `.vercelignore` rules and the
`data`/`public/data` trap; `serveVercel` with and without Brotli, the fallback, 404 for data, an encoded `..`; the
licensing template and check; checkers, registration, a throwing checker, `contentGuard` with `forbiddenFields`;
`orbcraft-site` vercel/check/precompress from a site.config.mjs; `runSmoke` in headless Chromium (console error,
HTTP 404, missing text, a custom check, screenshots, the browser closed) and with a browser that will not close (ended
through ./perf). `tests/unit/shaking-0170-site.spec.mjs` for the entry boundaries. package.spec lists `site`.

## Not done

- First-screen size budgets (dune, westeros `first-screen-size.ts`, scp `postbuild.ts`): ./bundler's
  `firstScreenGuard` covers the build side; a post-build budget over Vite's manifest would fit here next.
- Lighthouse runs (hyborian `lighthouse.ts`): ./perf's `measurePages` is the shared measure.
- The names-only pack mode itself (lib-model); only the pluggable guard is here.
- `cleanUrls`, `trailingSlash` and `routes` (the legacy key) in `routeVercel`.

## What sites can delete

Once on 0.17.0, with a site.config.mjs and `orbcraft-site` in package.json scripts:

| Site | Can delete |
|---|---|
| toril, continent, glorantha, megacity, rune-world | scripts/vercel-json.ts, precompress.ts, smoke.ts (smoke as config) |
| traveller | vercel-json.ts, precompress.ts, serve.ts, smoke.ts (`spa: ['/', '/(en|zh)', '/(en|zh)/(.*)']`) |
| hyborian, lovecraft | vercel-config.ts, precompress.ts, serve.ts, smoke.ts (fixes the repeated header) |
| scp | vercel-json.ts, serve.ts, smoke.ts; postbuild.ts keeps only its first-screen budget |
| open-worlds | vercel-config.ts, serve.ts; postbuild.ts keeps its own steps |
| ochre, sagan4, snaiad, serina | vercel-config.ts / vercel-json.ts, precompress.ts (snaiad: keep its packed .bin out) |
| dune, lands-between, nirn, paradox, teyvat, westeros, orions-arm | precompress.ts; smoke.ts as config |
| arda, warhammer | smoke.ts (201 and 189 lines) as config with custom `SmokeCheck`s for their interactions |

</details>
