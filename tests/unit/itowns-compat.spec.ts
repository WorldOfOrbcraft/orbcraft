import {expect, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'

const transpiler = new Bun.Transpiler({loader: 'ts'})
const runtime = new URL('../../runtime/scripts/', import.meta.url)
const cliFiles = ['itowns-compat', 'dependency-root'].map(name => [
  name + '.mjs',
  transpiler.transformSync(readFileSync(new URL(name + '.mts', runtime), 'utf8')),
] as const)

function withHost(run: (host: string) => void) {
  const host = mkdtempSync(join(tmpdir(), 'orbcraft-compat-'))
  try {
    const orb = join(host, 'node_modules', '@dajiaohuang', 'orbcraft')
    write(join(orb, 'package.json'), JSON.stringify({orbcraftLegacyPatches: {
      'itowns@2.46.0': 'fixture.patch',
      '@itowns/geographic@2.46.0': 'fixture.patch',
      'procedural-planets@0.5.1': 'fixture.patch',
    }}))
    for (const [name, source] of cliFiles) write(join(orb, 'scripts', name), source)
    write(join(orb, 'fixture.patch'), 'diff --git a/index.cjs b/index.cjs\n--- a/index.cjs\n+++ b/index.cjs\n@@ -1 +1 @@\n-before\n+after\n')
    run(host)
  } finally {
    rmSync(host, {recursive: true, force: true})
  }
}

function write(path: string, source: string) {
  mkdirSync(dirname(path), {recursive: true})
  writeFileSync(path, source)
}

function dependency(host: string, name: string, version: string, content = 'before\n') {
  const root = join(host, 'node_modules', name)
  write(join(root, 'package.json'), JSON.stringify({name, version, main: 'index.cjs'}))
  write(join(root, 'index.cjs'), content)
  return root
}

function runCompat(host: string, ...args: string[]) {
  const cli = join(host, 'node_modules', '@dajiaohuang', 'orbcraft', 'scripts', 'itowns-compat.mjs')
  return spawnSync('node', [cli, ...args], {cwd: host, encoding: 'utf8', env: {...process.env, NODE_PATH: ''}})
}

test('help and invalid targets work without optional dependencies', () => withHost(host => {
  for (const option of ['--help', '-h']) {
    const result = runCompat(host, option)
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Usage: orbcraft-compat [itowns|procedural-planets]')
  }
  const invalid = runCompat(host, 'unknown')
  expect(invalid.status).toBe(2)
  expect(invalid.stderr).toContain('Usage: orbcraft-compat')
}))

test('absent, newer and out-of-scope dependencies do not load diff', () => withHost(host => {
  const empty = runCompat(host)
  expect(empty.status).toBe(0)
  expect(empty.stdout).toContain('(0 files changed)')

  dependency(host, 'procedural-planets', '0.5.2')
  dependency(host, 'itowns', '2.46.0')
  const selected = runCompat(host, 'procedural-planets')
  expect(selected.status).toBe(0)
  expect(selected.stdout).toContain('(0 files changed)')
}))

test('matching legacy versions patch without diff installed', () => withHost(host => {
  const root = dependency(host, 'procedural-planets', '0.5.1')
  const result = runCompat(host)
  expect(result.status).toBe(0)
  expect(readFileSync(join(root, 'index.cjs'), 'utf8')).toBe('after\n')
}))

test('patches nested iTowns dependencies, preserves hard links and supports reruns', () => withHost(host => {
  const itowns = dependency(host, 'itowns', '2.46.0')
  const geographic = dependency(itowns, '@itowns/geographic', '2.46.0')
  const unselected = dependency(host, 'procedural-planets', '0.5.1')
  const cached = join(host, 'cached.cjs')
  linkSync(join(itowns, 'index.cjs'), cached)

  const result = runCompat(host, 'itowns')
  expect(result.status).toBe(0)
  expect(result.stdout).toContain('(2 files changed)')
  for (const root of [itowns, geographic]) expect(readFileSync(join(root, 'index.cjs'), 'utf8')).toBe('after\n')
  expect(readFileSync(cached, 'utf8')).toBe('before\n')
  expect(readFileSync(join(unselected, 'index.cjs'), 'utf8')).toBe('before\n')

  const rerun = runCompat(host, 'itowns')
  expect(rerun.status).toBe(0)
  expect(rerun.stdout).toContain('(0 files changed)')
}))

test('patch validation finishes before replacing dependency files', () => withHost(host => {
  const itowns = dependency(host, 'itowns', '2.46.0')
  const geographic = dependency(itowns, '@itowns/geographic', '2.46.0', 'unexpected\n')

  const result = runCompat(host, 'itowns')
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('Unexpected dependency contents')
  expect(readFileSync(join(itowns, 'index.cjs'), 'utf8')).toBe('before\n')
  expect(readFileSync(join(geographic, 'index.cjs'), 'utf8')).toBe('unexpected\n')
}))

test('applies multiple hunks at exact lines and preserves missing final newline', () => withHost(host => {
  const root = dependency(host, 'procedural-planets', '0.5.1', 'one\ntwo\nthree\nfour\nfive')
  write(join(host, 'node_modules', '@dajiaohuang', 'orbcraft', 'fixture.patch'),
    'diff --git a/index.cjs b/index.cjs\n--- a/index.cjs\n+++ b/index.cjs\n' +
    '@@ -1,2 +1,3 @@\n one\n-two\n+TWO\n+added\n' +
    '@@ -4,2 +5,2 @@\n four\n-five\n\\ No newline at end of file\n+FIVE\n\\ No newline at end of file\n')
  expect(runCompat(host).status).toBe(0)
  expect(readFileSync(join(root, 'index.cjs'), 'utf8')).toBe('one\nTWO\nadded\nthree\nfour\nFIVE')
  expect(runCompat(host).stdout).toContain('(0 files changed)')
}))

test('rejects shifted hunks, newline differences and unsupported patches', () => withHost(host => {
  const root = dependency(host, 'procedural-planets', '0.5.1', 'extra\nbefore\n')
  expect(runCompat(host).status).toBe(1)
  expect(readFileSync(join(root, 'index.cjs'), 'utf8')).toBe('extra\nbefore\n')
  write(join(root, 'index.cjs'), 'before\r\n')
  expect(runCompat(host).status).toBe(1)
  write(join(host, 'node_modules', '@dajiaohuang', 'orbcraft', 'fixture.patch'),
    'diff --git a/index.cjs b/index.cjs\n--- a/index.cjs\n+++ b/index.cjs\n@@ -1 +1 @@\n-before\n+after\nunsupported\n')
  write(join(root, 'index.cjs'), 'before\n')
  expect(runCompat(host).status).toBe(1)
  expect(readFileSync(join(root, 'index.cjs'), 'utf8')).toBe('before\n')
}))
