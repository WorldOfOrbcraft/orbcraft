/** Build a self-contained browser entry without replacing a consumer's pinned
 * Orbcraft runtime. Run from the Orbcraft root. */
import {mkdirSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
const result=await Bun.build({entrypoints:['tools/climate-lab.js'],format:'iife',target:'browser',minify:true})
if(!result.success||result.outputs.length!==1)throw new AggregateError(result.logs,'Climate lab bundle failed')
const dir=resolve('artifacts/climate')
mkdirSync(dir,{recursive:true})
const target=resolve(dir,'orbClimateLab.js')
const js=await result.outputs[0].text()
writeFileSync(target,'// Orbcraft climate lab. Rebuild with tools/build-climate-lab.ts in Orbcraft.\n'+js)
console.log(target,Buffer.byteLength(js))
