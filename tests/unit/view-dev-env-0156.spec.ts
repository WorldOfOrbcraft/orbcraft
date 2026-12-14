import {describe, expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {runInNewContext} from 'node:vm'

// The warning of #48 in a browser, where there is no `process` (docs/cull-dev-0156.md). Vite's dev server writes
// NODE_ENV into the package and nothing else, so the test of a build for development cannot stop at
// `typeof process`; a page loaded without a bundler writes nothing in, and the test must not throw there. Each
// bundle runs in a realm of its own without `process`, as a browser has none.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const overlays = join(root, pkg.exports['./overlays'].import)
const probe = `
import {geoOrthographic} from ${JSON.stringify(Bun.resolveSync('d3-geo', root))}
import {viewGeometry} from ${JSON.stringify(overlays)}
const projection = geoOrthographic().rotate([10, -20, 0]).clipAngle(90), original = projection.stream
projection.stream = out => {
  const s = original.call(projection, out)
  return {point: (x, y, z) => s.point(x, y, z), lineStart: () => s.lineStart(), lineEnd: () => s.lineEnd(),
    polygonStart: () => s.polygonStart(), polygonEnd: () => s.polygonEnd(), sphere: () => s.sphere()}
}
globalThis.line = viewGeometry(projection)({type: 'LineString', coordinates: [[0, 0], [10, 10]]})
`
async function run(define: { 'process.env.NODE_ENV': string; }) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-dev-env-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, probe)
    const result = await Bun.build({entrypoints: [file], target: 'browser', format: 'esm', define})
    if (!result.success) throw new Error(result.logs.join('\n'))
    const code = (await Promise.all(result.outputs.map(output => output.text()))).join('').replace(/^export\s*\{[^}]*\};?\s*$/m, '')
    const warnings: string[] = [], realm: Record<string, unknown> = {console: {warn: (message: unknown) => warnings.push(String(message)), log() {}, error() {}}}
    realm.globalThis = realm
    runInNewContext(code, realm)
    return {warnings, line: realm.line, code}
  } finally {rmSync(work, {recursive: true, force: true})}
}

describe('the culling warning without process', () => {
  test('the realm of the test has no process', () => {
    expect(runInNewContext('typeof process', {})).toBe('undefined')
  })
  test('NODE_ENV written in as Vite\'s dev server does: the browser warns', async () => {
    const {warnings, line} = await run({'process.env.NODE_ENV': '"development"'})
    expect(line).toEqual({type: 'LineString' as const, coordinates: [[0, 0], [10, 10]]})
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/view culling is off for this projection \(own-stream\)/)
  })
  test('nothing written in, as a page without a bundler: no throw and no warning', async () => {
    // Bun writes its own NODE_ENV in unless told to keep the expression as it is.
    const {warnings, line, code} = await run({'process.env.NODE_ENV': 'process.env.NODE_ENV'})
    expect(code).toMatch(/process\.env\.NODE_ENV/)
    expect(line).toEqual({type: 'LineString' as const, coordinates: [[0, 0], [10, 10]]})
    expect(warnings).toEqual([])
  })
  test('NODE_ENV production written in: no warning, and no text of it', async () => {
    const {warnings, code} = await run({'process.env.NODE_ENV': '"production"'})
    expect(warnings).toEqual([])
    expect(code).not.toMatch(/view culling is off/)
  })
})
