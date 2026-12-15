import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import {existsSync, readdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import pkg from './package.json' with {type:'json'}

// An export with a `*` (`./projections/*`) is one entry for each module of its folder.
// `./perf` is a Node script shipped as it is, outside dist; `./dist/standalone/` is written by scripts/build-standalone.ts.
const entries = Object.fromEntries(Object.values(pkg.exports).filter(target => target.import.startsWith('./dist/') && !target.import.startsWith('./dist/standalone/')).flatMap(target => {
  const stem = target.types.replace('./dist/types/', 'src/').replace(/\.d\.ts$/, '')
  const name = target.import.slice('./dist/'.length, -'.js'.length)
  if (stem.includes('*')) {
    const folder = stem.slice(0, stem.indexOf('*'))
    return readdirSync(folder).filter(file => file.endsWith('.ts')).map(file => [name.replace('*', file.slice(0, -3)), folder + file])
  }
  return [[name, existsSync(stem + '.ts') ? stem + '.ts' : stem + '.tsx']]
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
    rollupOptions: {
      // Node built-ins stay imports: only the Node-only server entry uses them.
      external: id => id.startsWith('node:') || !id.includes('?url') && externals.some(name => id === name || id.startsWith(name + '/')),
      // One file for each source module, under the names of the entries and the folders of src. A bundler puts a
      // file in one place: with one file for an entry, what an application loaded later from an entry came with the
      // first thing it imported from it. The entries keep their names; the files beside them are not part of the
      // interface (the exports of package.json name what is).
      output: {
        preserveModules: true,
        preserveModulesRoot: fileURLToPath(new URL('./src', import.meta.url)),
        // A module of a dependency (the MapLibre worker, kept as a data URL) would be written to a folder called
        // node_modules, which npm leaves out of a package.
        entryFileNames: chunk => chunk.name.replace(/^(?:.*\/)?node_modules\//, 'vendor/') + '.js',
      },
    },
  },
})
