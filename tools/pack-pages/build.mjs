import {resolve} from 'node:path'
import {renderPages} from './render.tsx'

await renderPages(resolve(process.argv[2] ?? 'public/packs'))
