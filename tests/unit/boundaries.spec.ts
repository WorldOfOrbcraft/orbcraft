import {test, expect} from 'bun:test'
import {readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'

const src = join(import.meta.dir, '../../src')
const files = (dir: string) => readdirSync(join(src, dir), {recursive: true, encoding: 'utf8'}).filter(name => /\.tsx?$/.test(name))
function imports(dir: string) {
  const found = new Set<string>()
  for (const name of files(dir)) {
    const depth = name.split(/[\\/]/).length
    for (const [, path] of readFileSync(join(src, dir, name), 'utf8').matchAll(/from '([^']+)'/g)) {
      const up = path.match(/^(?:\.\.\/)+/)!?.[0].length / 3
      found.add(up === depth ? path.slice(up * 3).split('/')[0] : path.startsWith('.') ? dir : path.split('/')[0])
    }
  }
  found.delete(dir)
  return [...found].sort()
}

test('core depends only on its projection library', () => {
  expect(imports('core')).toEqual(['d3-geo', 'geojson'])
})

test('renderer and world packs stay independent of each other', () => {
  expect(imports('three')).not.toContain('worlds')
  for (const dir of ['core', 'terrain', 'data', 'render', 'view', 'overlays', 'geometry', 'graph', 'server']) {
    expect(imports(dir)).not.toContain('react')
    expect(imports(dir)).not.toContain('three')
  }
})

test('the server entry is Node-only and nothing in the browser layers imports it', () => {
  expect(imports('server').every(name => name.startsWith('node:'))).toBe(true)
  for (const dir of ['core', 'data', 'render', 'view', 'overlays', 'terrain', 'geometry', 'react', 'three']) {
    expect(imports(dir)).not.toContain('server')
  }
})
