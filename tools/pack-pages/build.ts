import {resolve} from 'node:path'
import {renderPages} from './render'

await renderPages(resolve(process.argv[2] ?? 'public/packs'))
