// Registry evidence for direct dependencies. No installs, no changes to manifests.
import {readFile, readdir} from 'node:fs/promises'
import {assess, githubCommunity, githubMaintenance, goHistory, npmDependencies} from './dependency-activity.mjs'
const useGh=process.argv.slice(2).includes('--upstream-gh')
const community = process.argv.slice(2).includes('--community')
const reports = new Map()
const upstream = useGh || process.argv.slice(2).includes('--upstream')
async function ghJson(url) {
  const {execFile}=await import('node:child_process')
  const {promisify}=await import('node:util')
  const target=new URL(url)
  if (target.origin!=='https://api.github.com'||!target.pathname.startsWith('/repos/')) throw Error('Invalid repository endpoint')
  const {stdout}=await promisify(execFile)('gh',['api','--hostname','github.com',target.pathname+target.search],
    {timeout:30000,windowsHide:true,maxBuffer:8*1024*1024})
  return JSON.parse(stdout)
}
if (process.argv.slice(2).some(arg=>arg !== '--community' && arg !== '--upstream' && arg !== '--upstream-gh')) throw Error('usage: node scripts/check-dependency-activity.mjs [--upstream|--upstream-gh] [--community]')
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
    let version,date,dates,deprecated,historyAvailable=true,repository
    if (source==='npm') {
      const meta=await json('https://registry.npmjs.org/'+encodeURIComponent(name))
      version=meta['dist-tags'].latest
      date=meta.time[version]
      deprecated=meta.versions[version]?.deprecated
      repository=meta.versions[version]?.repository ?? meta.repository ?? meta.versions[version]?.homepage ?? meta.homepage
      dates=Object.entries(meta.time).filter(([v])=>v!=='created'&&v!=='modified'&&!v.includes('-')).map(([,d])=>d)
    } else if (source==='cargo') {
      const meta=await json('https://crates.io/api/v1/crates/'+name)
      const release=meta.versions.find(v=>!v.yanked&&!v.num.includes('-'))
      repository=meta.crate.repository
      version=release.num
      date=release.created_at
      dates=meta.versions.filter(v=>!v.yanked&&!v.num.includes('-')).map(v=>v.created_at)
    } else {
      const meta=await json('https://proxy.golang.org/'+name+'/@latest')
      if (name === 'golang.org/x/text') repository='https://github.com/golang/text'
      version=meta.Version
      date=meta.Time
      const prefix='https://proxy.golang.org/'+name+'/@v/'
      const list=await (await request(prefix+'list')).text()
      const sample=goHistory(list,version)
      const previous=await Promise.all(sample.map(v=>json(prefix+v+'.info')))
      dates=[date,...previous.map(r=>r.Time)]
      historyAvailable=previous.length>0
    }
    const result={source,name,...assess({version,date,dates,deprecated,historyAvailable}),
      ...(source==='go' && {sampledVersions:dates.length})}
    if (upstream && source==='npm' && result.status!=='recent') {
      try { result.maintenance = await githubMaintenance(name,repository,useGh?ghJson:json) }
      catch(e) { result.maintenance = {status:'unknown', error:e.message} }
    }
    if (community) {
      const url = typeof repository === 'string' ? repository : repository?.url
      if (!reports.has(url)) reports.set(url, githubCommunity(url, useGh ? ghJson : json)
        .catch(e => ({status:'unknown',error:e.message})))
      result.community = await reports.get(url)
    }
    results.push(result)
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
if (results.some(r=>r.status!=='recent'||(community && r.community?.status!=='recent-activity'))) process.exitCode=1
