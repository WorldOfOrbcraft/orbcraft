import {expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gzipSync} from 'node:zlib'

const root = new URL('../../', import.meta.url)
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const entry = (key: string) => import(new URL(pkg.exports[key].import, root).href)
const {measureFirstScreen}: typeof import('../../src/site') = await entry('./site')
const {fetchBytes, decodeStoredBytes}: typeof import('../../src/data/bytes') = await entry('./data/bytes')
const {createDrawMarker}: typeof import('../../src/view') = await entry('./view')

test('every include must match, including overlapping patterns and manifest entries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbcraft-size-'))
  try {
    mkdirSync(join(dir, 'assets-identity'))
    writeFileSync(join(dir, 'index.html'), '<script src="/assets/app.js"></script>')
    for (const file of ['app', 'MapPage-X_Y-1234', 'MapPageExtra-12345678', 'base']) {
      writeFileSync(join(dir, 'assets-identity', file + '.js'), file.startsWith('MapPage') ? 'import "./base.js"' : '0')
    }
    const include = ['MapPage', /^MapPage-/g, 'app']
    const report = measureFirstScreen(dir, {include, encoding: 'raw'})
    expect(report.issues).toEqual([])
    expect(report.files.map(f => f.path)).toEqual(['/assets/MapPage-X_Y-1234.js', '/assets/app.js', '/assets/base.js'])
    expect(measureFirstScreen(dir, {include: [...include, 'Missing']}).ok).toBe(false)
    mkdirSync(join(dir, '.vite'))
    writeFileSync(join(dir, '.vite/manifest.json'), JSON.stringify({main: {file: 'assets/app.js', isEntry: true, name: 'app'}}))
    expect(measureFirstScreen(dir, {include: ['app', 'main']}).ok).toBe(true)
    expect(measureFirstScreen(dir, {include: ['app', 'typo']}).ok).toBe(false)
  } finally {rmSync(dir, {recursive: true, force: true})}
})

test('independent limits on stored, plain and decompressed bytes', async () => {
  const plain = new Uint8Array(4096)
  const zipped = gzipSync(plain)
  const fetch = async () => new Response(zipped)
  expect(await fetchBytes('x', {fetch, maximumEncodedBytes: zipped.length, maximumBytes: plain.length})).toEqual(plain)
  await expect(fetchBytes('x', {fetch, maximumEncodedBytes: zipped.length - 1})).rejects.toThrow('exceeds')
  await expect(fetchBytes('x', {fetch, maximumBytes: plain.length - 1})).rejects.toThrow('exceeds')
  await expect(decodeStoredBytes(plain, {maximumBytes: 0})).rejects.toThrow('exceeds')
  await expect(fetchBytes('x', {fetch, maximumBytes: -1})).rejects.toThrow('Invalid')
  expect(await fetchBytes('x', {fetch: async () => new Response(null), maximumBytes: 0})).toHaveLength(0)
})

test('one draw mark per view or shared by the page', () => {
  const name = 'orbcraft-test-drawn'
  try {
    const mark = createDrawMarker(name)
    mark()
    mark()
    createDrawMarker(name, 'page')()
    expect(performance.getEntriesByName(name, 'mark')).toHaveLength(1)
    createDrawMarker(name)()
    expect(performance.getEntriesByName(name, 'mark')).toHaveLength(2)
  } finally {performance.clearMarks(name)}
})
