// Differences and three-way merges of content packs and world projects, from the command line (0.49).
//
//   bun tools/packs/diff.ts <a.json> <b.json> [--json] [--ops] [--limit N]
//   bun tools/packs/diff.ts --base <base.json> <ours.json> <theirs.json> [--out merged.json] [--force]
//                           [--prefer ours|theirs|base|provenance] [--json] [--limit N] [--no-validate]
//
// A content pack (`orbcraft.content/v1`) or a world project (`version: 1` with `layers`, as the studio saves it) is
// told by its contents; the files of one call must be of one kind. Two files: what changed from the first to the second,
// item by item and field by field. With --base: the merge of ours and theirs, each conflict by item and field and the
// side kept, and (for packs) the problems the merge has that ours did not (a claim one side removed and the other
// cites). Nothing is written without --out, and an existing file only with --force.
// Exit code: 0 no differences / a clean merge, 1 differences / conflicts or new problems, 2 a usage or read error.
import {existsSync, readFileSync, writeFileSync} from 'node:fs'
import {diffContentPacks, formatMergeConflict, mergeContentPacks3, type DocumentDiff, type ItemChange, type MergeConflict, type MergeOptions} from '../../src/content/packDiff'
import {serializeContentPack, validateContentPack} from '../../src/content/pack'
import {formatDocPath} from '../../src/content/docPath'
import type {ContentPack} from '../../src/content/types'
import {decodeProject, encodeProject, type WorldProject} from '../../src/editor/project'
import {diffWorldProjects, mergeWorldProjects3} from '../../src/worlds/diff'

export interface PackDiffIO {
  read(path: string): string
  write(path: string, text: string): void
  exists(path: string): boolean
  out(line: string): void
}
const nodeIO: PackDiffIO = {
  read: path => readFileSync(path, 'utf8'),
  write: (path, text) => writeFileSync(path, text),
  exists: path => existsSync(path),
  out: line => console.log(line),
}

type Loaded = {kind: 'pack'; value: ContentPack; text: string} | {kind: 'world'; value: WorldProject; text: string}
function load(io: PackDiffIO, path: string): Loaded {
  const text = io.read(path)
  const json = JSON.parse(text)
  if (json?.format === 'orbcraft.content/v1') return {kind: 'pack', value: json as ContentPack, text}
  if (json?.version === 1 && Array.isArray(json.layers)) return {kind: 'world', value: decodeProject(text), text}
  throw new Error(`${path}: neither a content pack (orbcraft.content/v1) nor a world project`)
}

const SIGN: Record<ItemChange['change'], string> = {added: '+', removed: '-', changed: '~', moved: '↕'}
function describeDiff(diff: DocumentDiff, limit: number, out: (line: string) => void) {
  const byCollection = new Map<string, Record<string, number>>()
  for (const item of diff.items) {
    const counts = byCollection.get(item.collection) ?? {}
    counts[item.change] = (counts[item.change] ?? 0) + 1
    byCollection.set(item.collection, counts)
  }
  const summary = [...byCollection].map(([collection, counts]) => `${collection}: ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')}`)
  out(`${diff.items.length} items, ${diff.fields.length} document fields, ${diff.ops.length} edits${summary.length ? ` (${summary.join('; ')})` : ''}`)
  for (const item of diff.items.slice(0, limit)) out(`  ${SIGN[item.change]} ${item.collection}/${String(item.key)}${item.fields.length ? `  ${item.fields.join(', ')}` : ''}`)
  if (diff.items.length > limit) out(`  … ${diff.items.length - limit} more (--limit)`)
  if (diff.fields.length) out(`  document: ${diff.fields.join(', ')}`)
}

/** Runs the tool with arguments (without the program); returns the exit code. */
export function runPackDiff(argv: readonly string[], io: PackDiffIO = nodeIO): number {
  const files: string[] = []
  let base: string | undefined, out: string | undefined, prefer: MergeOptions['prefer'] = 'ours', json = false, ops = false, force = false, validate = true, limit = 50
  try {
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i]
      const value = () => {const v = argv[++i]; if (v === undefined) throw new Error(`${arg} needs a value`); return v}
      if (arg === '--base') base = value()
      else if (arg === '--out') out = value()
      else if (arg === '--prefer') {const v = value(); if (!['ours', 'theirs', 'base', 'provenance'].includes(v)) throw new Error(`--prefer: ${v}`); prefer = v as MergeOptions['prefer']}
      else if (arg === '--limit') {limit = Number(value()); if (!(limit >= 0)) throw new Error('--limit needs a number')}
      else if (arg === '--json') json = true
      else if (arg === '--ops') ops = true
      else if (arg === '--force') force = true
      else if (arg === '--no-validate') validate = false
      else if (arg === '--help' || arg === '-h') {io.out(HELP); return 0}
      else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`)
      else files.push(arg)
    }
    if (base === undefined ? files.length !== 2 : files.length !== 2) throw new Error(base === undefined ? 'give two files, or --base and two files' : 'give --base and two files (ours, theirs)')
    if (out !== undefined && base === undefined) throw new Error('--out writes a merge: give --base')
  } catch (error) {io.out(`pack diff: ${(error as Error).message}\n${HELP}`); return 2}

  let loaded: Loaded[]
  try {loaded = [...(base !== undefined ? [base] : []), ...files].map(path => load(io, path))}
  catch (error) {io.out(`pack diff: ${(error as Error).message}`); return 2}
  if (new Set(loaded.map(l => l.kind)).size > 1) {io.out('pack diff: the files are not all of one kind'); return 2}
  const kind = loaded[0].kind

  if (base === undefined) {
    const [a, b] = loaded
    const diff = kind === 'pack' ? diffContentPacks(a.value as ContentPack, b.value as ContentPack) : diffWorldProjects(a.value as WorldProject, b.value as WorldProject)
    if (json) io.out(JSON.stringify({kind, items: diff.items, fields: diff.fields, ...(ops ? {ops: diff.ops} : {edits: diff.ops.length})}))
    else {
      io.out(`${files[0]} → ${files[1]}`)
      describeDiff(diff, limit, io.out)
      if (ops) for (const op of diff.ops) io.out(`  ${op.op} ${formatDocPath(op.path)}`)
    }
    return diff.ops.length ? 1 : 0
  }

  const [b, o, t] = loaded
  let conflicts: MergeConflict[], text: string, problems: string[] = [], changes: DocumentDiff | undefined
  if (kind === 'pack') {
    const result = mergeContentPacks3(b.value as ContentPack, o.value as ContentPack, t.value as ContentPack, {prefer})
    conflicts = result.conflicts
    changes = result.changes
    const indent = /\n\s/.test(o.text) ? 2 : undefined
    text = serializeContentPack(result.pack, indent) + (indent ? '\n' : '')
    if (validate) {
      const before = new Set(validateContentPack(o.value as ContentPack).map(p => `${p.path}: ${p.message}`))
      problems = validateContentPack(result.pack).map(p => `${p.path}: ${p.message}`).filter(p => !before.has(p))
    }
  } else {
    const result = mergeWorldProjects3(b.value as WorldProject, o.value as WorldProject, t.value as WorldProject, {prefer})
    conflicts = result.conflicts
    changes = diffWorldProjects(o.value as WorldProject, result.project)
    text = encodeProject(result.project) + '\n'
  }
  if (json) io.out(JSON.stringify({kind, conflicts: conflicts.map(({base: _b, ours: _o, theirs: _t, value: _v, ...rest}) => rest), problems, changes: {items: changes.items, fields: changes.fields}}))
  else {
    io.out(`merge of ${files[0]} (ours) and ${files[1]} (theirs) from ${base}: ${conflicts.length} conflicts, ${problems.length} new problems`)
    io.out('changes taken into ours:')
    describeDiff(changes, limit, io.out)
    for (const c of conflicts.slice(0, limit)) io.out(`  ! ${formatMergeConflict(c)}`)
    if (conflicts.length > limit) io.out(`  … ${conflicts.length - limit} more conflicts`)
    for (const p of problems.slice(0, limit)) io.out(`  ? ${p}`)
  }
  if (out !== undefined) {
    if (io.exists(out) && !force) {io.out(`pack diff: ${out} exists (use --force to replace it)`); return 2}
    io.write(out, text)
    if (!json) io.out(`written ${out}`)
  }
  return conflicts.length || problems.length ? 1 : 0
}

const HELP = `usage: bun tools/packs/diff.ts <a.json> <b.json> [--json] [--ops] [--limit N]
       bun tools/packs/diff.ts --base <base.json> <ours.json> <theirs.json> [--out merged.json] [--force]
                               [--prefer ours|theirs|base|provenance] [--json] [--limit N] [--no-validate]`

if (import.meta.main) process.exit(runPackDiff(process.argv.slice(2)))
