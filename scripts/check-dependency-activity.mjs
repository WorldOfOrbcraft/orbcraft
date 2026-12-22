// Registry evidence for direct dependencies. No installs, no changes to manifests.
import {readFile, readdir} from 'node:fs/promises'
import {assess, goHistory, npmDependencies} from './dependency-activity.mjs'
const read = path => readFile(new URL('../'+path,import.meta.url),'utf8')
const pkg = JSON.parse(await read('package.json'))
const npm = npmDependencies(pkg)
const crates = new Set()
for (const dir of await readdir(new URL('../native/',import.meta.url))) {
  const toml = await read('native/'+dir+'/Cargo.toml').catch(e=>{
    if (!['ENOENT','ENOTDIR'].includes(e.code)) throw e
    return ''
  })
  let dependencies=false
  for (const line of toml.split(/\r?\n/)) {
    if (line.startsWith('[')) dependencies=/dependencies\]$/.test(line)
    else if (dependencies && /^[\w-]+\s*=/.test(line) && !/\bpath\s*=/.test(line))
      crates.add(line.split('=')[0].trim())
  }
}
const go = [...(await read('scripts/solar-inventory/go.mod')).matchAll(/^\s*(?:require\s+)?(\S+\/\S+)\s+v\d/gm)].map(m=>m[1])
async function request(url) {
  const res=await fetch(url,{signal:AbortSignal.timeout(30000),headers:{'User-Agent':'Orbcraft dependency activity audit'}})
  if (!res.ok) throw Error('HTTP '+res.status)
  return res
}
const json=async url=>(await request(url)).json()
const results=[]
async function inspect(source,name) {
  try {
    let version,date,dates,deprecated,historyAvailable=true
    if (source==='npm') {
      const meta=await json('https://registry.npmjs.org/'+encodeURIComponent(name))
      version=meta['dist-tags'].latest
      date=meta.time[version]
      deprecated=meta.versions[version]?.deprecated
      dates=Object.entries(meta.time).filter(([v])=>v!=='created'&&v!=='modified'&&!v.includes('-')).map(([,d])=>d)
    } else if (source==='cargo') {
      const meta=await json('https://crates.io/api/v1/crates/'+name)
      const release=meta.versions.find(v=>!v.yanked&&!v.num.includes('-'))
      version=release.num
      date=release.created_at
      dates=meta.versions.filter(v=>!v.yanked&&!v.num.includes('-')).map(v=>v.created_at)
    } else {
      const meta=await json('https://proxy.golang.org/'+name+'/@latest')
      version=meta.Version
      date=meta.Time
      const prefix='https://proxy.golang.org/'+name+'/@v/'
      const list=await (await request(prefix+'list')).text()
      const sample=goHistory(list,version)
      const previous=await Promise.all(sample.map(v=>json(prefix+v+'.info')))
      dates=[date,...previous.map(r=>r.Time)]
      historyAvailable=previous.length>0
    }
    results.push({source,name,...assess({version,date,dates,deprecated,historyAvailable}),
      ...(source==='go' && {sampledVersions:dates.length})})
  } catch(e) {results.push({source,name,status:'unknown',error:e.message})}
}
const pending=npm.slice()
await Promise.all([...(Array.from({length:4},async()=>{while(pending.length) await inspect('npm',pending.pop())})),
  ...go.map(name=>inspect('go',name)),(async()=>{
    for (const name of crates) {
      await inspect('cargo',name)
      await new Promise(resolve=>setTimeout(resolve,1050))
    }
  })()])
results.sort((a,b)=>a.name.localeCompare(b.name))
console.log(JSON.stringify(results,null,2))
if (results.some(r=>r.status!=='recent')) process.exitCode=1
