import {describe, expect, test} from 'bun:test'
import {makePack} from './content-tooling-fixture'
import {runPackDiff, type PackDiffIO} from '../../tools/packs/diff'
import {serializeContentPack} from '../../src/content/pack'
import type {ContentPack} from '../../src/content/types'

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))
function memory(files: Record<string, string>) {
  const lines: string[] = []
  const io: PackDiffIO = {read: path => {if (!(path in files)) throw new Error(`ENOENT ${path}`); return files[path]}, write: (path, text) => {files[path] = text}, exists: path => path in files, out: line => lines.push(line)}
  return {io, lines, files}
}

const base = makePack({entities: 40, seed: 5}) as unknown as ContentPack
const ours = clone(base), theirs = clone(base)
ours.entities![0].name = {...ours.entities![0].name, en: 'Ours'}
theirs.entities![1].name = {...theirs.entities![1].name, en: 'Theirs'}
const clash = clone(base)
clash.entities![0].name = {...clash.entities![0].name, en: 'Clash'}
const text = (pack: ContentPack) => serializeContentPack(pack, 2)

describe('tools/packs/diff', () => {
  test('two equal packs: exit 0; changed: exit 1 with items and fields', () => {
    const m = memory({'a.json': text(base), 'b.json': text(base), 'c.json': text(ours)})
    expect(runPackDiff(['a.json', 'b.json'], m.io)).toBe(0)
    expect(runPackDiff(['a.json', 'c.json'], m.io)).toBe(1)
    expect(m.lines.join('\n')).toContain(`~ entities/${base.entities![0].ref}  name.en`)
    const json = memory({'a.json': text(base), 'c.json': text(ours)})
    expect(runPackDiff(['a.json', 'c.json', '--json', '--ops'], json.io)).toBe(1)
    const report = JSON.parse(json.lines[0])
    expect(report.kind).toBe('pack')
    expect(report.ops).toEqual([{op: 'set', path: ['entities', base.entities![0].ref, 'name', 'en'], value: 'Ours', prior: base.entities![0].name.en}])
  })

  test('a clean merge writes the merged pack only with --out, and never over a file without --force', () => {
    const m = memory({'base.json': text(base), 'ours.json': text(ours), 'theirs.json': text(theirs)})
    expect(runPackDiff(['--base', 'base.json', 'ours.json', 'theirs.json'], m.io)).toBe(0)
    expect(Object.keys(m.files)).toHaveLength(3)
    expect(runPackDiff(['--base', 'base.json', 'ours.json', 'theirs.json', '--out', 'merged.json'], m.io)).toBe(0)
    const merged = JSON.parse(m.files['merged.json']) as ContentPack
    expect(merged.entities![0].name.en).toBe('Ours')
    expect(merged.entities![1].name.en).toBe('Theirs')
    expect(m.files['merged.json'].endsWith('\n')).toBe(true)
    expect(runPackDiff(['--base', 'base.json', 'ours.json', 'theirs.json', '--out', 'merged.json'], m.io)).toBe(2)
    expect(runPackDiff(['--base', 'base.json', 'ours.json', 'theirs.json', '--out', 'merged.json', '--force'], m.io)).toBe(0)
  })

  test('conflicts are reported by item and field; --prefer picks the side kept', () => {
    const m = memory({'base.json': text(base), 'ours.json': text(ours), 'clash.json': text(clash)})
    expect(runPackDiff(['--base', 'base.json', 'ours.json', 'clash.json', '--json'], m.io)).toBe(1)
    const report = JSON.parse(m.lines[0])
    expect(report.conflicts).toHaveLength(1)
    expect(report.conflicts[0]).toMatchObject({kind: 'both-changed', collection: 'entities', key: base.entities![0].ref, field: 'name.en'})
    expect(runPackDiff(['--base', 'base.json', 'ours.json', 'clash.json', '--prefer', 'theirs', '--out', 'm.json'], m.io)).toBe(1)
    expect((JSON.parse(m.files['m.json']) as ContentPack).entities![0].name.en).toBe('Clash')
  })

  test('usage and read errors exit 2', () => {
    const m = memory({'a.json': text(base), 'w.json': '{"hello": 1}'})
    expect(runPackDiff(['a.json'], m.io)).toBe(2)
    expect(runPackDiff(['a.json', 'missing.json'], m.io)).toBe(2)
    expect(runPackDiff(['a.json', 'w.json'], m.io)).toBe(2)
    expect(runPackDiff(['a.json', 'a.json', '--prefer', 'mine'], m.io)).toBe(2)
    expect(runPackDiff(['a.json', 'a.json', '--out', 'x.json'], m.io)).toBe(2)
  })
})
