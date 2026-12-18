import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import {existsSync, readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import pkg from './package.json' with {type:'json'}

// An export with a `*` (`./projections/*`) is one entry for each module of its folder.
// `./perf` is a Node script shipped as it is, outside dist; `./dist/standalone/` is written by scripts/build-standalone.ts.
// An export that is a string (`./styles/*`) is a folder of files copied as they are (see `styles` below), not a module.
type ModuleExport = {types: string; import: string}
const modules = Object.values(pkg.exports).filter((target): target is ModuleExport => typeof target !== 'string')
const entries = Object.fromEntries(modules.filter(target => target.import.startsWith('./dist/') && !target.import.startsWith('./dist/standalone/')).flatMap(target => {
  const stem = target.types.replace('./dist/types/', 'src/').replace(/\.d\.ts$/, '')
  const name = target.import.slice('./dist/'.length, -'.js'.length)
  if (stem.includes('*')) {
    const folder = stem.slice(0, stem.indexOf('*'))
    return readdirSync(folder).filter(file => file.endsWith('.ts')).map(file => [name.replace('*', file.slice(0, -3)), folder + file])
  }
  return [[name, existsSync(stem + '.ts') ? stem + '.ts' : stem + '.tsx']]
}))
/**
 * 0.27.0: `src/styles/**.css` is written to `dist/styles/` as it is (`@dajiaohuang/orbcraft/styles/*`). The library's JavaScript
 * never imports these files: a site that does not import them gets the same JavaScript.
 */
const styles = (): Plugin => ({
  name: 'orbcraft-styles',
  generateBundle() {
    const folder = fileURLToPath(new URL('./src/styles', import.meta.url))
    for (const name of readdirSync(folder, {recursive: true, encoding: 'utf8'}).map(name => name.replaceAll('\\', '/')).filter(name => name.endsWith('.css')).sort()) {
      this.addWatchFile(join(folder, name))
      this.emitFile({type: 'asset', fileName: `styles/${name}`, source: readFileSync(join(folder, name), 'utf8')})
    }
  },
})
// Inline the same registration operation used by source consumers. With
// preserveModules a shared import otherwise promotes the operation and its
// diagnostics into the initial map chunk, even for a never-opened projection.
function lazyProjectionEntries(): Plugin {
  const path = fileURLToPath(new URL('./src/core/projectionRegistry.ts', import.meta.url))
  const source = readFileSync(path, 'utf8')
  const operation = source.match(/^export (function registerEntry\([\s\S]*?^\})/m)?.[1]
  if (!operation) throw Error('Missing projection registrar in ' + path)
  const binding = "import {registerEntry} from '../../core/projectionRegistry'"
  const local = [
    "import {registered, forgetRange, nodeEnvWritten} from '../../core/projectionRegistry'",
    "import {registerProjectionFrame} from '../../core/frames'",
    operation,
  ].join('\n')
  return {
    name: 'orbcraft-lazy-projection-entries', enforce: 'pre',
    transform(code, id) {
      if (!/[/\\]src[/\\]projections[/\\]by-id[/\\][\w-]+\.ts$/.test(id)) return
      this.addWatchFile(path)
      if (!code.includes(binding)) throw Error('Missing catalogue registration in ' + id)
      return code.replace(binding, local)
    },
  }
}
const externals = [...Object.keys(pkg.dependencies), ...Object.keys(pkg.peerDependencies)]
export default defineConfig({
  base: './',
  plugins: [react(), styles(), lazyProjectionEntries()],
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
