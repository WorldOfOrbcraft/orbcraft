import {test, expect} from 'bun:test'
import {execFileSync} from 'node:child_process'
import {copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'

test('core tarball runs offline and exposes self-contained public declarations', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'orbcraft-core-host-'))
  try {
    const name = '@dajiaohuang/orbcraft-core'
    copyFileSync('artifacts/orbcraft-core.tgz', join(cwd, 'core.tgz'))
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({private: true, type: 'module', dependencies: {[name]: 'file:./core.tgz'}}))
    execFileSync(process.execPath, ['install', '--ignore-scripts', '--offline'], {cwd})
    const pkg = JSON.parse(readFileSync(join(cwd, 'node_modules', name, 'package.json'), 'utf8'))
    for (const key of ['dependencies', 'peerDependencies', 'optionalDependencies']) expect(pkg[key]).toBeUndefined()
    expect(readdirSync(join(cwd, 'node_modules')).filter(x => !x.startsWith('.'))).toEqual(['@dajiaohuang'])
    const imports = Object.keys(pkg.exports).map((key, i) =>
      `import * as entry${i} from '${name}${key.slice(1)}'`).join('\n')
    const code = imports + `
import {executionProfile, wrapLongitude} from '@dajiaohuang/orbcraft-core'
import {sphereInertia} from '@dajiaohuang/orbcraft-core/physics'
if (wrapLongitude(190) !== -170 || executionProfile('offline').mode !== 'offline' ||
    executionProfile('realtime').mode !== 'realtime' || typeof sphereInertia !== 'function') throw Error('core smoke failed')
`
    writeFileSync(join(cwd, 'host.mjs'), code)
    writeFileSync(join(cwd, 'host.mts'), code)
    execFileSync('node', ['host.mjs'], {cwd})
    execFileSync(process.execPath, ['--no-install', 'host.mjs'], {cwd})
    execFileSync(process.execPath, [resolve('node_modules/typescript/bin/tsc'), '--strict', '--noEmit',
      '--module', 'nodenext', '--target', 'es2022', 'host.mts'], {cwd, stdio: 'inherit'})
  } finally {
    rmSync(cwd, {recursive: true, force: true})
  }
}, 30000)
