import {describe, expect, test} from 'bun:test'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {brotliDecompressSync} from 'node:zlib'

// 0.15.7 (#61). Evo, Azeroth and Arda each wrote a script that compresses the build at Brotli quality 11 and a
// vercel.json that serves it by Accept-Encoding; /bundler now has both.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const {precompressAssets, vercelBrotliRoutes, ACCEPTS_BROTLI, PRECOMPRESS_FILES}: typeof import('../../src/bundler') = await import(pathToFileURL(join(root, pkg.exports['./bundler'].import)).href)

function build() {
  mkdirSync(join(root, '.local'), {recursive: true})
  const dir = mkdtempSync(join(root, '.local', 'bundler-precompress-'))
  // A real script: the core entry as built.
  const script = readFileSync(join(root, pkg.exports['.'].import), 'utf8')
  const files: Record<string, string> = {'assets/index-AbC123_-.js': script, 'assets/index-AbC123_-.css': 'body{margin:0}'.repeat(50), 'assets/nested/data-1.json': '{"a":[1,2,3]}',
    'assets/logo-x1.png': '\x89PNG not text', 'index.html': '<!doctype html>'}
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(dir, path, '..'), {recursive: true}); writeFileSync(join(dir, path), text) }
  return {dir, files}
}

describe('precompressAssets', () => {
  test('the Vercel layout: text files moved to -identity and, at quality 11 and decoding to them, -br; the rest stay', async () => {
    const {dir, files} = build()
    try {
      const result = await precompressAssets({dir: join(dir, 'assets')})
      expect(result.files.map(file => file.path)).toEqual(['index-AbC123_-.css', 'index-AbC123_-.js', 'nested/data-1.json'])
      for (const {path, bytes, brotli} of result.files) {
        const built = files[`assets/${path}`]
        expect(readFileSync(join(dir, 'assets-identity', path), 'utf8')).toBe(built)
        expect(brotliDecompressSync(readFileSync(join(dir, 'assets-br', path))).toString()).toBe(built)
        expect([bytes, brotli]).toEqual([Buffer.byteLength(built), readFileSync(join(dir, 'assets-br', path)).length])
        expect(existsSync(join(dir, 'assets', path))).toBe(false)
      }
      expect(result.brotli).toBeLessThan(result.bytes)
      // A file not taken stays, and so does its directory; the emptied nested one goes.
      expect(readFileSync(join(dir, 'assets/logo-x1.png'), 'utf8')).toBe(files['assets/logo-x1.png'])
      expect(existsSync(join(dir, 'assets/nested'))).toBe(false)
      expect(readFileSync(join(dir, 'index.html'), 'utf8')).toBe('<!doctype html>')
      // Run again on what is left: nothing to take.
      await expect(precompressAssets({dir: join(dir, 'assets')})).rejects.toThrow('no file to compress')
    } finally {rmSync(dir, {recursive: true, force: true})}
  })
  test('quality 11 is smaller than the CDN\'s quality 3; sibling .br files; named directories; bad quality', async () => {
    const {dir} = build()
    try {
      const q3 = await precompressAssets({dir: join(dir, 'assets'), out: 'sibling', quality: 3})
      const q11 = await precompressAssets({dir: join(dir, 'assets'), out: 'sibling', include: path => path.endsWith('.js')})
      expect(q11.files).toHaveLength(1)
      expect(q11.brotli).toBeLessThan(q3.files.find(file => file.path.endsWith('.js'))!.brotli)
      expect(existsSync(join(dir, 'assets/index-AbC123_-.js'))).toBe(true)
      expect(brotliDecompressSync(readFileSync(join(dir, 'assets/index-AbC123_-.js.br'))).equals(readFileSync(join(dir, 'assets/index-AbC123_-.js')))).toBe(true)
      const named = await precompressAssets({dir: join(dir, 'assets'), out: {br: join(dir, 'b'), identity: join(dir, 'i')}, include: /\.css$/})
      expect([named.br, named.identity]).toEqual([join(dir, 'b'), join(dir, 'i')])
      expect(existsSync(join(dir, 'i/index-AbC123_-.css'))).toBe(true)
      await expect(precompressAssets({dir: join(dir, 'assets'), quality: 12})).rejects.toThrow(RangeError)
      expect(PRECOMPRESS_FILES.test('a.png')).toBe(false)
    } finally {rmSync(dir, {recursive: true, force: true})}
  })
})

describe('vercelBrotliRoutes', () => {
  test('the sites\' rules, for a path and a base', () => {
    const routes = vercelBrotliRoutes({path: '/evo/assets', extensions: ['js', 'css']})
    expect(routes.rewrites).toEqual([
      {source: '/evo/assets/:file(.+\\.(?:js|css))', has: [{type: 'header', key: 'accept-encoding', value: ACCEPTS_BROTLI}], destination: '/evo/assets-br/:file'},
      {source: '/evo/assets/:file(.+\\.(?:js|css))', destination: '/evo/assets-identity/:file'},
    ])
    expect(routes.headers.map(rule => [rule.source, rule.headers.map(h => h.key).join(), !!rule.has])).toEqual([
      ['/evo/assets/(.*)', 'Cache-Control', false], ['/evo/assets/(.+\\.(?:js|css))', 'Vary', false], ['/evo/assets/(.+\\.(?:js|css))', 'Content-Encoding', true]])
    expect(vercelBrotliRoutes({path: '/assets/', cacheControl: false}).headers.map(rule => rule.headers[0].key)).toEqual(['Vary', 'Content-Encoding'])
    // The value Evo's, Azeroth's and Arda's vercel.json carry, as JSON writes it.
    expect(JSON.stringify(ACCEPTS_BROTLI)).toBe(String.raw`"(?!.*\\bbr\\s*;\\s*q\\s*=\\s*0(?:\\.0*)?\\s*(?:,|$))(?:.*[\\s,])?br(?:[\\s,;].*)?"`)
  })
  test('which Accept-Encoding values accept Brotli', () => {
    const accepts = new RegExp(`^${ACCEPTS_BROTLI}$`)
    const yes = ['br', 'gzip, deflate, br', 'gzip, deflate, br, zstd', 'br;q=1.0, gzip;q=0.8', 'gzip,br', 'br; q=0.5', 'deflate, gzip;q=1.0, br;q=0.1']
    const no = ['', 'gzip', 'gzip, deflate', 'br;q=0', 'gzip, br;q=0', 'br; q=0.000, gzip', 'brotli', 'gzip, xbr', 'identity']
    for (const value of yes) expect([value, accepts.test(value)]).toEqual([value, true])
    for (const value of no) expect([value, accepts.test(value)]).toEqual([value, false])
  })
})

describe('an import of /bundler carries only what it names (0.15.7)', () => {
  const bundle = async (names: string) => {
    mkdirSync(join(root, '.local'), {recursive: true})
    const dir = mkdtempSync(join(root, '.local', 'bundler-shaking-')), probe = join(dir, 'probe.mjs')
    try {
      writeFileSync(probe, `export {${names}} from '${join(root, pkg.exports['./bundler'].import).replaceAll('\\', '/')}'`)
      const result = await Bun.build({entrypoints: [probe], minify: true, target: 'node', format: 'esm'})
      return await result.outputs[0].text()
    } finally {rmSync(dir, {recursive: true, force: true})}
  }
  test('the plugins carry neither the precompression nor the renaming they do not use', async () => {
    for (const names of ['splitModules', 'firstScreenGuard']) {
      const code = await bundle(names)
      expect([names, /brotli|node:zlib|node:crypto|accept-encoding/.test(code)]).toEqual([names, false])
    }
    const copy = await bundle('copySharedChunks')
    expect(/brotli|node:zlib|accept-encoding/.test(copy)).toBe(false)
    expect(copy).toContain('node:crypto')
  })
  test('precompressAssets and vercelBrotliRoutes carry none of the plugins', async () => {
    for (const names of ['precompressAssets', 'vercelBrotliRoutes']) {
      const code = await bundle(names)
      expect(/orbcraft-(split|copy|first)|node:crypto/.test(code)).toBe(false)
    }
    expect(await bundle('vercelBrotliRoutes')).not.toContain('node:zlib')
  })
})
