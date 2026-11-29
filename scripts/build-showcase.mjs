import { cp, mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { build } from 'vite'
execFileSync(process.execPath, ['scripts/itowns-compat.mjs'], { stdio: 'inherit' })
await build({ configFile: 'vite.demo.config.ts', mode: 'showcase', publicDir: false })
await mkdir('demo-dist/fixtures', {recursive: true})
await cp('public/fixtures', 'demo-dist/fixtures', {recursive: true})
execFileSync(process.execPath, ['scripts/assets.mjs', 'demo-dist/cesium'], {stdio: 'inherit'})
