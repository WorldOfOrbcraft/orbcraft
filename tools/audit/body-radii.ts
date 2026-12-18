import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {bodyPresets, PCK00011} from '../../src/geodesy/bodies'

const path=process.argv[2]
if(!path) throw Error('Usage: bun tools/audit/body-radii.ts <pck00011.tpc>')
const bytes=readFileSync(path)
if(createHash('sha256').update(bytes).digest('hex')!==PCK00011.sha256) throw Error('PCK SHA-256 mismatch')
const blocks=bytes.toString('latin1').split('\\begindata').slice(1).map(part=>part.split('\\begintext')[0]).join('\n')
const entries=[...blocks.matchAll(/BODY(\d+)_RADII\s*=\s*\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)/gi)]
const rows=new Map(entries.map(m=>[Number(m[1]),m.slice(2).map(n=>Number(n)*1000)]))
if(entries.length!==95 || rows.size!==95 || bodyPresets().length!==95) throw Error('Unexpected row count or duplicate ID')
for(const body of bodyPresets()) {
 const expected=rows.get(body.naif)
 if(!expected || expected.some((n,i)=>Math.abs(n-body.radii[i])>1e-7)) throw Error(`Mismatch: ${body.id} (${body.naif})`)
}
console.log(`Verified ${rows.size} PCK body radii, sha256 ${PCK00011.sha256}`)
