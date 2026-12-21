/** Exercise every standalone declaration in a built or unpacked agent with no program search path. */
import {strict as assert} from 'node:assert'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'

const cwd=resolve(process.argv[2]??'artifacts/agent')
const dir=await mkdtemp(join(tmpdir(),'orbcraft-standalone-'))
function run(args,requests=[]) {
  const result=spawnSync(process.execPath,['scripts/agent.mjs',...args],{
    cwd,env:{...process.env,PATH:''},encoding:'utf8',windowsHide:true,timeout:120000,
    input:requests.map(r=>JSON.stringify(r)).join('\n')+'\n',
  })
  assert.equal(result.status,0,result.stderr+result.stdout)
  return result.stdout.trim().split('\n').map(row=>JSON.parse(row))
}
try {
  const [{kinds,standalone}]=run(['spec','media'])
  const requests=Object.entries(standalone).map(([kind,out])=>{
    const [{example:{scene}}]=run(['spec',kind])
    if(kind==='planet')Object.assign(scene,{width:128,height:128,segments:32,seconds:1,fps:4})
    if(kind==='system')Object.assign(scene,{width:128,height:128,duration:1,fps:4})
    return {op:'eval',kind,scene,name:kind,out}
  })
  const recipe={format:'orbcraft-run/1',scene:requests.find(r=>r.kind==='planet').scene,
    outputs:[{format:'gif'},{format:'apng'}]}
  const rows=run(['batch','-','--dir',dir],[...requests,{op:'run',name:'batch',recipe}])
  assert.equal(rows.length,requests.length+1)
  for(const [i,{kind,out}] of requests.entries()){
    const result=rows[i]
    assert.equal(result.ok,true,result.message)
    assert.deepEqual(result.assets.map(a=>a.format),out)
    assert.deepEqual(kinds[kind].filter(a=>!a.requires.length).map(a=>a.format),out)
    for(const asset of result.assets) {
      const bytes=await readFile(join(dir,kind,asset.file))
      assert.ok(bytes.length>0)
      assert.equal(createHash('sha256').update(bytes).digest('hex'),asset.sha256)
    }
    console.log(kind,out.length)
  }
  assert.equal(rows.at(-1).ok,true)
  for(const ext of ['apng','gif']){
    const file=await readFile(join(dir,'planet','planet.'+ext))
    assert.deepEqual(await readFile(join(dir,'batch','main',ext+'.'+ext)),file)
  }
  console.log('Batch matches direct export.')
} finally {await rm(dir,{recursive:true,force:true})}
