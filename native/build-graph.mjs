import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {copyFileSync,readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'

const root=fileURLToPath(new URL('../',import.meta.url))
const crate='native/graph'
const output='src/graph/graph.wasm'
const stamp=resolve(root,crate,'graph.sha256')
const build=process.argv[2]==='build'
if(build){
  execFileSync('cargo',['build','--locked','--release','--target','wasm32-unknown-unknown',
    '--manifest-path',crate+'/Cargo.toml','--target-dir',crate+'/target','--lib'],{cwd:root,stdio:'inherit'})
  copyFileSync(resolve(root,crate,'target/wasm32-unknown-unknown/release/orbcraft_graph.wasm'),resolve(root,output))
}
const files=['Cargo.toml','Cargo.lock','src/lib.rs','src/view.rs'].map(path=>crate+'/'+path)
const digest=[...files,output].map(path=>{
  const bytes=readFileSync(resolve(root,path))
  const hash=createHash('sha256').update(path===output?bytes:bytes.toString('utf8').replaceAll('\r\n','\n')).digest('hex')
  return hash+'  '+path+'\n'
}).join('')
if(build)writeFileSync(stamp,digest)
else if(readFileSync(stamp,'utf8').replaceAll('\r\n','\n')!==digest)throw Error('Graph WASM does not match its sources. Run bun run build:graph.')
