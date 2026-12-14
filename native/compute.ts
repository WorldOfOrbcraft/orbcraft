import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'

// Inline the small prebuilt modules so Vite, Bun source tests and packed ESM
// consumers all use the same synchronous loader without a fetch or filesystem.
const compile=process.argv[2]==='build'
const temp=compile?mkdtempSync(join(tmpdir(),'orbcraft-wasm-')):null
const hash=(data: string | Uint8Array)=>createHash('sha256').update(data).digest('hex')
try {
  for (const name of ['ocean','grid','gravity','climate','sky','geometry','hex','contours','mesh','regions','surface','production','raster']) {
    const src='native/compute/'+name+'.rs'
    const out='src/native/'+name+'Binary.ts'
    const files = ['production','raster'].includes(name) ? [src] : [src,'native/compute/buffer.rs']
    const digest=hash(files.map(p=>readFileSync(p,'utf8').replaceAll('\r\n','\n')).join('\n'))
    if(temp && (process.argv.length === 3 || process.argv.slice(3).includes(name))){
      const file=join(temp,name+'.wasm')
      execFileSync('rustc',['--edition=2021','--crate-type','cdylib','--target','wasm32-unknown-unknown',
        '-C',['hex','contours'].includes(name)?'opt-level=s':'opt-level=3','-C','panic=abort','-C','strip=symbols',src,'-o',file],{stdio:'inherit'})
      const data=readFileSync(file)
      writeFileSync(out,`// Built from ${src} by bun run build:kernels\n// ${digest} ${hash(data)}\nexport default '${data.toString('base64')}'\n`)
    }
    const [,stamp,code]=readFileSync(out,'utf8').split(/\r?\n/)
    const data=Buffer.from(code.split("'")[1],'base64')
    if(stamp!=='// '+digest+' '+hash(data) || !WebAssembly.validate(data)) throw Error('Run bun run build:kernels for '+src)
  }
} finally { if(temp) rmSync(temp,{recursive:true,force:true}) }
