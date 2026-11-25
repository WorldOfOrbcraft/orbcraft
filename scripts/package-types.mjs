import {existsSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {dirname, resolve} from 'node:path'

const root = resolve(process.argv[2] ?? 'dist/types')
for (const entry of readdirSync(root, {recursive: true, withFileTypes: true})) {
  if (!entry.name.endsWith('.d.ts') || !entry.isFile()) continue
  const file = resolve(entry.parentPath, entry.name)
  const before = readFileSync(file, 'utf8')
  // TypeScript's declaration emitter writes imports, re-exports and import types
  // in these forms. Preserve comments and unrelated quoted strings.
  const specifiers = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|\b(from\s+|import\s*(?:\(\s*)?|require\(\s*)(['"])(\.{1,2}(?:\/[^'"\r\n]+)?)\2|(["'])(?:\\.|(?!\4)[^\\\r\n])*\4/g
  const after = before.replace(specifiers, (match, prefix, quote, specifier) => {
    if (!specifier || /\.(?:[cm]?js|json)$/.test(specifier)) return match
    const target = resolve(dirname(file), specifier)
    if (specifier.includes('/') && existsSync(target + '.d.ts')) return `${prefix}${quote}${specifier}.js${quote}`
    if (existsSync(resolve(target, 'index.d.ts'))) return `${prefix}${quote}${specifier}/index.js${quote}`
    throw Error(`Cannot resolve declaration import ${specifier} in ${file}`)
  })
  if (after !== before) writeFileSync(file, after)
}
