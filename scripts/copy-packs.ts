import {cp} from 'node:fs/promises'

await cp('public/packs', 'demo-dist/packs', {recursive: true})
