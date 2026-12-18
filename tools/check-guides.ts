// Check against the same package a consumer imports. Requires build:lib, Node and the dev peers.
// TypeScript 7 resolves aliases and export * for us. The built JavaScript decides what exists at runtime.
import {readFileSync, readdirSync, writeFileSync} from 'node:fs'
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

// Only delimited lists may be regenerated. The prose and examples belong to the guide author.
const syncLists = process.argv.includes('--write')
const files = new Map<string, string>()
const origins = new Map<string, string>()
const marker = /<!-- exports:start -->[\s\S]*?<!-- exports:end -->/
function exportList(runtime: string[], types: string[]) {
  const count = runtime.length + types.length
  const lines = ['<!-- exports:start -->']
  if (count > 12) lines.push('<details><summary>展开 ' + count + ' 个导出名称</summary>')
  function section(title: string, names: string[]) {
    if (!names.length) return
    lines.push('**' + title + '**')
    const sorted = [...names].sort()
    for (let i = 0; i < sorted.length; i += 10)
      lines.push(sorted.slice(i, i + 10).map(name => '`' + name + '`').join('、'))
  }
  section('运行时', runtime)
  section('仅类型', types)
  if (count > 12) lines.push('</details>')
  lines.push('<!-- exports:end -->')
  return lines.join('\n\n')
}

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
    const path = 'docs/guides/' + file
    const guide = read(path)
    files.set(path, guide)
    for (const section of guide.split(/^### /m)) {
      const title = section.match(/^`(@dajiaohuang\/orbcraft[^` ]*)`\s*\n/)
      if (!title) continue
      const key = '.' + title[1].slice(pkg.name.length)
      if (guides.has(key)) problems.push('Duplicate guide entry ' + key)
      guides.set(key, section)
      origins.set(key, path)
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
    let block = guides.get(key)
    if (!block) {problems.push('Missing guide entry ' + key); continue}
    if (!key.startsWith('./gpu/') && !index.includes('`' + key + '`')) problems.push('Missing index link ' + key)
    const source = program.getSourceFile(resolve(entry.types))
    const symbol = source && checker.getSymbolAtLocation(source)
    if (!symbol) throw Error('Missing built declarations for ' + key + '. Run bun run build:lib first.')
    const declarations = new Set(checker.getExportsOfModule(symbol).map(s => s.name))
    const values = Object.keys(await import(pathToFileURL(resolve(entry.import)).href))
    for (const name of values) if (!declarations.delete(name)) problems.push(key + ' missing declaration for ' + name)
    if (syncLists && marker.test(block)) {
      const path = origins.get(key)!
      const markdown = files.get(path)!
      const next = block.replace(marker, () => exportList(values, [...declarations]).replaceAll('\n', markdown.includes('\r\n') ? '\r\n' : '\n'))
      files.set(path, markdown.replace(block, () => next))
      block = next
    }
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

// The regenerated lists are written even when other problems remain, so that --write narrows a stale guide down to
// what needs an author (hand-kept lists, new entries, index links) rather than writing nothing.
if (syncLists) for (const [path, markdown] of files) if (read(path) !== markdown) writeFileSync(path, markdown)
if (problems.length) throw Error(problems.length + ' guide problems:\n' + problems.join('\n'))
console.log(entries + ' concrete entries, ' + names + ' export names match the built package.')
