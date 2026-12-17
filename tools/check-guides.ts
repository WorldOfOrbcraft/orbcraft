// Check against the same package a consumer imports. Requires build:lib, Node and the dev peers.
// TypeScript 7 resolves aliases and export * for us. The built JavaScript decides what exists at runtime.
import {readFileSync, readdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {API} from 'typescript/unstable/sync'

const read = (file: string) => readFileSync(file, 'utf8')
type Entry = {types: string; import: string}
const pkg: {name: string; exports: Record<string, Entry | string>} = JSON.parse(read('package.json'))
const index = read('docs/README.md')
const guides = new Map<string, string>()
const problems: string[] = []
const api = new API({cwd: process.cwd()})
let names = 0, entries = 0

function listed(block: string, title: string) {
  const list: string[] = []
  const group = block.split('**' + title + '**')[1]?.trim()
  if (group) for (const line of group.split(/\r?\n/)) {
    if (!line.trim()) continue
    if (!line.startsWith('`')) break
    for (const m of line.replace(/（[^）]*）/g, '').matchAll(/`(\w+)`/g)) list.push(m[1])
  }
  return list
}

function compare(section: string, expected: string[], documented: string[]) {
  const remaining = new Set(expected)
  for (const name of documented) if (!remaining.delete(name)) problems.push(section + ' unexpected or repeated ' + name)
  for (const name of remaining) problems.push(section + ' missing ' + name)
}

try {
  for (const file of readdirSync('docs/guides').filter(f => f.endsWith('.md'))) {
    const guide = read('docs/guides/' + file)
    for (const section of guide.split(/^### /m)) {
      const title = section.match(/^`(@dajiaohuang\/orbcraft[^` ]*)`\s*\n/)
      if (!title) continue
      const key = '.' + title[1].slice(pkg.name.length)
      if (guides.has(key)) problems.push('Duplicate guide entry ' + key)
      guides.set(key, section)
    }
    // Each one-projection GPU entry has a single row in the guide.
    for (const [, key, value] of guide.matchAll(/^\| `@dajiaohuang\/orbcraft(\/gpu\/[\w-]+)` \| `(\w+)` \|/gm)) {
      guides.set('.' + key, '**运行时**\n\n`' + value + '`')
    }
  }

  const snapshot = api.updateSnapshot({openProjects: [resolve('tsconfig.guides.json')]})
  const {program, checker} = snapshot.getProjects()[0]
  for (const [key, entry] of Object.entries(pkg.exports)) {
    if (typeof entry === 'string' || key.includes('*')) continue
    const block = guides.get(key)
    if (!block) {problems.push('Missing guide entry ' + key); continue}
    if (!key.startsWith('./gpu/') && !index.includes('`' + key + '`')) problems.push('Missing index link ' + key)
    const source = program.getSourceFile(resolve(entry.types))
    const symbol = source && checker.getSymbolAtLocation(source)
    if (!symbol) throw Error('Missing built declarations for ' + key + '. Run bun run build:lib first.')
    const declarations = new Set(checker.getExportsOfModule(symbol).map(s => s.name))
    const values = Object.keys(await import(pathToFileURL(resolve(entry.import)).href))
    for (const name of values) if (!declarations.delete(name)) problems.push(key + ' missing declaration for ' + name)
    compare(key + ' runtime', values, listed(block, '运行时'))
    compare(key + ' types', [...declarations], listed(block, '仅类型'))
    const count = values.length + declarations.size
    const shown = block.match(/展开 (\d+) 个导出名称/)
    if (shown && Number(shown[1]) !== count) problems.push(key + ' expected count ' + count)
    entries++
    names += count
    guides.delete(key)
  }
  for (const key of guides.keys()) problems.push('Unknown guide entry ' + key)
  snapshot.dispose()
} finally {api.close()}

if (problems.length) throw Error(problems.join('\n'))
console.log(entries + ' concrete entries, ' + names + ' export names match the built package.')
