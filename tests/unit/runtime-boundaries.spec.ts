import {expect, test} from 'bun:test'
import {readdirSync, readFileSync} from 'node:fs'
import {dirname, resolve} from 'node:path'
import {parseAst} from 'rollup/parseAst'

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))

// Traverse actual static imports and re-exports, including generated shared chunks.
// Optional dynamic imports are exercised separately by the packed consumer tests.
function externals(entry: string) {
  const pending = new Set<string>([resolve(pkg.exports[entry]?.import ?? pkg.exports['./projections/*'].import.replace('*',entry.slice('./projections/'.length)))])
  const deps = new Set<string>()
  for (const file of pending) {
    for (const node of parseAst(readFileSync(file, 'utf8')).body) {
      if (node.type !== 'ImportDeclaration' && node.type !== 'ExportNamedDeclaration' && node.type !== 'ExportAllDeclaration') continue
      const name = node.source?.value
      if (typeof name !== 'string') continue
      if (name.startsWith('.')) pending.add(resolve(dirname(file), name))
      else if (!name.startsWith('node:')) deps.add(name)
    }
  }
  return [...deps].sort()
}

for (const entry of ['./core', './geometry/convex', './agent', './production', './physics', './data', './data/pmtiles']) {
  test(entry + ' starts without external packages', () => expect(externals(entry)).toEqual([]))
}
test('Three hosts need React only at the React entry', () => {
  for (const entry of ['./three', './procedural']) {
    expect(externals(entry).filter(name => /^react(?:-dom)?($|\/)/.test(name))).toEqual([])
  }
  expect(externals('./three')).not.toContain('d3-geo')
  expect(externals('./three/react')).toContain('react')
})

test('standalone formula entries do not import the extended projection library', () => {
  expect(pkg.peerDependencies?.['d3-geo-projection']).toBeUndefined()
  expect(externals('./projections')).not.toContain('d3-geo-projection')
  for (const file of readdirSync('dist/projections/by-id')) {
    if (!file.endsWith('.js')) continue
    const id = file.slice(0, -3)
    expect(externals('./projections/' + id)).not.toContain('d3-geo-projection')
  }
})
