import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import {existsSync} from 'node:fs'
import pkg from './package.json' with {type:'json'}

const entries = Object.fromEntries(Object.values(pkg.exports).map(target => {
  const stem = target.types.replace('./dist/types/', 'src/').replace(/\.d\.ts$/, '')
  const name = target.import.slice('./dist/'.length, -'.js'.length)
  return [name, existsSync(stem + '.ts') ? stem + '.ts' : stem + '.tsx']
}))
const externals = [...Object.keys(pkg.dependencies), ...Object.keys(pkg.peerDependencies), 'itowns']
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    copyPublicDir: false,
    emptyOutDir: true,
    lib: {
      entry: entries,
      formats: ['es'],
    },
    // Node built-ins stay imports: only the Node-only server entry uses them.
    rollupOptions: {external: id => id.startsWith('node:') || !id.includes('?url') && externals.some(name => id === name || id.startsWith(name + '/'))},
  },
})
