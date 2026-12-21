/** Compare real on-disk APNG exports including encoding, hashing and manifest. FFmpeg only for baseline and verification. */
import {mkdtemp,rm,stat} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {strict as assert} from 'node:assert'

if (!process.argv[2]) throw Error('Pass a previous unpacked agent package directory.')
const directory=await mkdtemp(join(tmpdir(),'orbcraft-transit-'))
try {
  const agents=await Promise.all([process.argv[2],'artifacts/agent'].map(async dir=>
    (await import(pathToFileURL(resolve(dir,'dist/agent.js')).href)).createOrbcraftAgent({directory})))
  for(const [profile,width,height,segments] of [['offline',1920,1080,192],['realtime',960,540,48]]) {
    const scene={width,height,segments,duration:2,fps:24,bodies:[
      {name:'Planet',color:'#477abe',radius:4},{name:'Moon',color:'#eeba83',radius:.15,x:-5,z:5,vx:5}]}
    const times=[[],[]],sizes=[],hashes=[]
    for (const [i,agent] of agents.entries()) {
      const result=await agent.call('eval',{kind:'system',scene:i?{...scene,profile}:scene})
      assert.equal(result.ok,true,result.message)
    }
    for(let round=0;round<3;round++) for(const i of round%2?[1,0]:[0,1]){
      const start=performance.now()
      const result=await agents[i].call('export',{name:profile+'-'+i+'-'+round,out:['apng']})
      times[i].push(performance.now()-start)
      assert.equal(result.ok,true,result.message)
      if (round) continue
      const path=join(result.folder,'system.apng')
      sizes[i]=(await stat(path)).size
      const decoded=spawnSync('ffmpeg',['-v','error','-i',path,'-pix_fmt','rgba','-f','framehash','-'],{encoding:'utf8'})
      assert.equal(decoded.status,0,decoded.stderr)
      hashes[i]=decoded.stdout.split('\n').filter(l=>l.startsWith('0,')).map(l=>l.split(',').at(-1).trim())
      assert.equal(hashes[i].length,48)
    }
    assert.deepEqual(hashes[0],hashes[1])
    const ms=times.map(t=>t.sort((a,b)=>a-b)[1])
    console.log(JSON.stringify({profile,width,height,frames:48,sizes,ms,speedup:ms[0]/ms[1]}))
  }
} finally {await rm(directory,{recursive:true,force:true})}
