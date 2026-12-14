// Before/after of lib-tooling-0200 on real site builds, read only (docs/tooling-0200.md). Nothing is written into a
// site: copies go to a scratch folder.
//
//   node tools/perf/tooling-0200.ts --before <package root of next> --scratch <dir> serve <site>…      #157
//   node tools/perf/tooling-0200.ts --scratch <dir> perf <site>…                                     #157 #163 (phone)
//   node tools/perf/tooling-0200.ts --scratch <dir> upload <site>                                    #177
//   node tools/perf/tooling-0200.ts --scratch <dir> stored <site>                                    #169
import {cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync} from 'node:fs'
import {join, relative, resolve} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {brotliCompressSync, constants, gzipSync} from 'node:zlib'

const root = fileURLToPath(new URL('../../', import.meta.url))
const args = process.argv.slice(2)
const option = (name: string) => { const at = args.indexOf(name); if (at < 0) return undefined; const [value] = args.splice(at, 2).slice(1); return value }
const before = option('--before'), scratch = resolve(option('--scratch') ?? join(root, '.local', 'tooling-0200'))
const [command, ...sites] = args
const perf = await import(pathToFileURL(join(root, 'scripts', 'phone-perf.mjs')).href)
const site = await import(pathToFileURL(join(root, 'dist', 'site.js')).href)
const bundler = await import(pathToFileURL(join(root, 'dist', 'bundler.js')).href)
const bytes = await import(pathToFileURL(join(root, 'dist', 'data-bytes.js')).href)
const median = (values: number[]) => [...values].sort((a, b) => a - b)[(values.length - 1) >> 1]

/** The scripts, stylesheets and preloads index.html asks for, fetched as Chromium would (accepting Brotli). */
async function firstRequests(origin: string) {
  const html = await (await fetch(origin + '/')).text()
  const urls = [...html.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css|json|bin))"/g)].map(match => match[1])
  const out: Record<string, number> = {}
  for (const url of [...new Set(urls)]) out[url] = (await fetch(origin + url, {headers: {'accept-encoding': 'gzip, deflate, br'}})).status
  return out
}

if (command === 'serve') {
  if (!before) throw new Error('--before <package root of next>')
  const old = await import(pathToFileURL(join(resolve(before), 'scripts', 'phone-perf.mjs')).href)
  for (const dir of sites) {
    const dist = join(dir, 'dist')
    const a = await old.serveStatic(dist)
    const was = await firstRequests(a.origin)
    await a.close()
    const b = await perf.serveBuild({dist})
    const now = await firstRequests(b.origin)
    await b.close()
    const count = (statuses: Record<string, number>) => Object.values(statuses).reduce<Record<number, number>>((tally, status) => ({...tally, [status]: (tally[status] ?? 0) + 1}), {})
    console.log(JSON.stringify({site: dir, before: count(was), after: count(now), how: b.how}))
  }
}

if (command === 'perf') {
  // Alternating rounds so that load from other work on the machine falls on both.
  for (const dir of sites) {
    const served = await perf.serveBuild({dist: join(dir, 'dist')})
    try {
      const rows = await perf.measurePages({origin: served.origin, pages: ['/'], runs: Number(process.env.RUNS ?? 3), preset: 'mobile', interactions: true})
      for (const {samples, ...row} of rows) console.log(JSON.stringify({site: dir, how: served.how, ...row}))
    } finally { await served.close() }
  }
}

function filesUnder(dir: string) {
  const out: string[] = []
  const walk = (at: string) => { for (const entry of readdirSync(at, {withFileTypes: true})) entry.isDirectory() ? walk(join(at, entry.name)) : out.push(join(at, entry.name)) }
  walk(dir)
  return out
}

if (command === 'upload') {
  // The site's build as it was before precompression: each folder's -identity copies (plus any file left in it).
  for (const dir of sites) {
    const config = await site.loadSiteConfig(join(dir, 'site.config.mjs'))
    const vercel = config.vercel || {}
    const extensions = vercel.extensions
    const results: Record<string, {ms: number; uploadOfPrecompressed: number; builtBytes: number; dist: number}> = {}
    for (const fallback of [undefined, ['bin']]) {
      const work = join(scratch, 'upload', relative('D:/repo', dir).replace(/[\\/]/g, '_'), fallback ? 'gzip' : 'plain')
      rmSync(work, {recursive: true, force: true})
      mkdirSync(work, {recursive: true})
      const dist = join(dir, 'dist')
      for (const entry of readdirSync(dist)) {
        if (/-br$/.test(entry)) continue
        const target = join(work, entry.replace(/-identity$/, ''))
        cpSync(join(dist, entry), target, {recursive: true})
      }
      const started = performance.now()
      let upload = 0, built = 0
      for (const folder of site.precompressedFolders(vercel)) {
        const at = join(work, folder.path.slice(1))
        if (!existsSync(at)) continue
        const result = await bundler.precompressAssets({dir: at, extensions, gzipFallback: fallback})
        upload += result.upload; built += result.bytes
      }
      results[fallback ? 'gzipFallback bin' : 'as 0.19'] = {ms: Math.round(performance.now() - started), uploadOfPrecompressed: upload, builtBytes: built, dist: site.uploadSize(work).bytes}
    }
    console.log(JSON.stringify({site: dir, ...results}))
  }
}

if (command === 'stored') {
  // The site's .bin files (gzip-stored by its own plugin): its loader's decode against fetchBytes's, and what Brotli 11
  // transport would send instead.
  for (const dir of sites) {
    const files = filesUnder(join(dir, 'dist')).filter(file => file.endsWith('.bin') && !/-br[\\/]/.test(file))
    // The site's own function (src/map/atlas.ts), as written there.
    const siteDecode = async (raw: Uint8Array<ArrayBuffer>) => {
      if (raw[0] !== 0x1f || raw[1] !== 0x8b) return raw
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))
      return new Uint8Array(await new Response(stream).arrayBuffer())
    }
    const rows = []
    for (const file of files) {
      const stored = new Uint8Array(readFileSync(file))
      const plain = await bytes.decodeStoredBytes(stored)
      const ours = new Uint8Array(bundler.compressStored(plain))
      const time = async (fn: () => Promise<unknown>) => { const runs = []; for (let i = 0; i < 25; i++) { const t = performance.now(); await fn(); runs.push(performance.now() - t) } return +median(runs).toFixed(3) }
      // Alternate the two so that neither has the warm caches.
      const a = [], b = []
      for (let round = 0; round < 3; round++) { a.push(await time(() => siteDecode(stored))); b.push(await time(() => bytes.decodeStoredBytes(stored))) }
      rows.push({file: relative(dir, file), plain: plain.length, siteStored: stored.length, storeCompressed: ours.length, sameBytes: Buffer.from(ours).equals(Buffer.from(stored)),
        brotli11: brotliCompressSync(plain, {params: {[constants.BROTLI_PARAM_QUALITY]: 11}}).length, siteMs: median(a), fetchBytesMs: median(b)})
    }
    console.log(JSON.stringify({site: dir, files: rows}, null, 1))
  }
}
