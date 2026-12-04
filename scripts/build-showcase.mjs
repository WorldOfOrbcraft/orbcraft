import { cp, mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { build } from 'vite'
await build({ configFile: 'vite.demo.config.ts', mode: 'showcase', publicDir: false })
await mkdir('demo-dist/fixtures', {recursive: true})
await cp('public/fixtures', 'demo-dist/fixtures', {recursive: true})
await mkdir('demo-dist/packs/stellaris', {recursive: true})
await cp('public/packs/stellaris/stellaris.orbcraft.zip','demo-dist/packs/stellaris/stellaris.orbcraft.zip')
execFileSync(process.execPath, ['scripts/assets.mjs', 'demo-dist/cesium'], {stdio: 'inherit'})
