import {fnv1a} from '../../src/core/hash'
import {createHash} from 'node:crypto'
import {mkdirSync,readdirSync,readFileSync,statSync,writeFileSync} from 'node:fs'
import {basename,dirname,join,relative,resolve} from 'node:path'
import {SyntaxKind} from 'typescript/unstable/ast'
import {createScanner} from 'typescript/unstable/ast/scanner'

export interface AuditSource {repo:string; file:string; text:string}
export interface Occurrence {repo:string; file:string; startLine:number; endLine:number}
export interface DuplicateGroup {
  id:string
  tokens:number
  occurrences:Occurrence[]
  repositories:string[]
  repeatedTokens:number
  area:string
}
export interface AuditOptions {minTokens?:number; minLines?:number; maxAnchors?:number}

const common = new Set(['Math','Array','Object','Number','String','Boolean','BigInt','Date','Promise','Set','Map','Error',
  'JSON','URL','fetch','console','document','window','globalThis','performance','undefined','NaN','Infinity',
  'Uint8Array','Float32Array','Float64Array','WebGL2RenderingContext','requestAnimationFrame'])
const signals = new Set(['if','for','while','switch','try','throw','return','await','new','?','+=','*=','-=','=>'])
const BASE = 0x1e35a7bd
const alphabet = 36, minimizerSpan = 21

interface Token {key:string; id?:string; startLine:number; endLine:number}
interface Parsed extends AuditSource {tokens:Token[]}
interface Anchor {file:number; start:number}
interface Extent {start:number; end:number}

// FNV-1a of a token (core/hash since 0.35.0). Unsigned where this file's copy was signed: the rolling hash below
// keeps 32 bits (`| 0`, Math.imul), so the anchors are the same.
const checksum = (text:string) => fnv1a(text)

function tokenize(text:string):Token[] {
  const scanner = createScanner(true,undefined,text)
  const lines = [0]
  for(let i=0;i<text.length;i++) if(text.charCodeAt(i)===10)lines.push(i+1)
  let line=0
  const lineOf = (offset:number) => {
    while (line+1<lines.length && lines[line+1]<=offset) line++
    return line+1
  }
  function skipTemplate() {
    let nesting = 0
    let prior = -1
    while (true) {
      const kind = scanner.scan()
      if (kind === SyntaxKind.EndOfFile) return
      const end=scanner.getTokenEnd()
      if(end<=prior)return
      prior=end
      if (kind === SyntaxKind.OpenBraceToken) nesting++
      if (kind === SyntaxKind.TemplateHead) skipTemplate()
      if (kind !== SyntaxKind.CloseBraceToken) continue
      if (nesting) nesting--
      else if (scanner.reScanTemplateToken(false) !== SyntaxKind.TemplateMiddle) return
    }
  }
  const tokens:Token[] = []
  let previous='', prior=-1
  for(let kind=scanner.scan();kind!==SyntaxKind.EndOfFile;kind=scanner.scan()){
    const start=scanner.getTokenStart(), raw=scanner.getTokenText()
    let key=raw, id:string|undefined
    if (kind===SyntaxKind.TemplateHead || kind===SyntaxKind.NoSubstitutionTemplateLiteral) {
      if (kind===SyntaxKind.TemplateHead) skipTemplate()
      key='<template>'
    } else if (kind===SyntaxKind.Identifier && previous!=='.' && previous!=='?.' && !common.has(raw)) {
      key='<id>';id=raw
    } else if (kind===SyntaxKind.StringLiteral) {
      // Preserve compact API/table keys and MIME names; ignore presentation copy.
      const value=scanner.getTokenValue()
      key=/^[\w./:@+-]{1,36}$/.test(value)?'str:'+value:'<string>'
    } else if (kind===SyntaxKind.NumericLiteral || kind===SyntaxKind.BigIntLiteral) {
      key='num:'+scanner.getTokenValue()
    }
    const end=scanner.getTokenEnd()
    // The raw scanner does not have the parser's TSX/template recovery context.
    if(end<=prior){
      if(prior+1>=text.length)break
      scanner.resetTokenState(++prior)
      continue
    }
    prior=end
    tokens.push({key,id,startLine:lineOf(start),endLine:lineOf(Math.max(start,end-1))})
    previous=raw
  }
  return tokens
}

function anchors(tokens:readonly Token[]) {
  const values = tokens.map(token=>checksum(token.key)), picked:{hash:number;start:number}[]=[]
  let power=1, hash=0
  for(let i=0;i<alphabet;i++)power=Math.imul(power,BASE)
  const queue:{hash:number;start:number}[]=[]
  let head=0, previous=-1
  for(let i=0;i<values.length;i++){
    hash=(Math.imul(hash,BASE)+values[i]-(i>=alphabet?Math.imul(values[i-alphabet],power):0))|0
    if(i<alphabet-1)continue
    const start=i-alphabet+1, unsigned=hash>>>0
    while(queue.length>head && queue.at(-1)!.hash>=unsigned)queue.pop()
    queue.push({hash:unsigned,start})
    while(queue[head].start<=start-minimizerSpan)head++
    if (start>=minimizerSpan-1 && queue[head].start!==previous) {
      previous=queue[head].start
      picked.push(queue[head])
    }
    if(head>512){queue.splice(0,head);head=0}
  }
  if(!picked.length && queue.length) picked.push(queue[head])
  return picked
}

function expand(a:Parsed,b:Parsed,startA:number,startB:number) {
  const forward=new Map<string,string>(), reverse=new Map<string,string>()
  function matches(i:number,j:number) {
    const x=a.tokens[i],y=b.tokens[j]
    if(x.key!==y.key)return false
    if(x.id===undefined || y.id===undefined)return x.id===y.id
    const mapped=forward.get(x.id), back=reverse.get(y.id)
    if((mapped!==undefined && mapped!==y.id)||(back!==undefined && back!==x.id))return false
    forward.set(x.id,y.id)
    reverse.set(y.id,x.id)
    return true
  }
  for(let i=0;i<alphabet;i++)if(!matches(startA+i,startB+i))return
  let firstA=startA,firstB=startB,endA=startA+alphabet,endB=startB+alphabet
  while(firstA>0 && firstB>0 && matches(firstA-1,firstB-1)){firstA--;firstB--}
  while(endA<a.tokens.length && endB<b.tokens.length && matches(endA,endB)){endA++;endB++}
  return [{start:firstA,end:endA},{start:firstB,end:endB}] as const
}

function canonical(tokens:readonly Token[], span:Extent) {
  const names=new Map<string,number>(), keys:string[]=[]
  let meaningful=0
  for(let i=span.start;i<span.end;i++){
    const token=tokens[i]
    if(token.id===undefined) {
      keys.push(token.key)
      if(signals.has(token.key))meaningful++
    } else {
      if(!names.has(token.id))names.set(token.id,names.size)
      keys.push('id:'+names.get(token.id))
    }
  }
  return {meaningful,id:createHash('sha256').update(keys.join('\u001f')).digest('hex').slice(0,20)}
}

function areaOf(occurrences:readonly Occurrence[]) {
  const paths=occurrences.map(item=>item.file).join(' ').toLowerCase()
  if (/(physics\/|collision|orbit|projection|geometry|geodesy|surface-model|trajectory|simulation)/.test(paths)) return '算法与模拟'
  if (/(render|webgl|gpu|shader|terrain|art\/|labels|mapcanvas)/.test(paths)) return '渲染与地图'
  if (/(tile|loader|load|cache|binary|dataset|stream|runtime|map\/atlas\.ts)/.test(paths)) return '读取与缓存'
  if (/(perf|bench|budget|lighthouse)/.test(paths)) return '性能'
  if (/(script|build|config|tools\/|bundle|vercel)/.test(paths)) return '构建与工具'
  return '应用交互'
}

/** Cross-file token clones; no inferred finding is a build failure. */
export function auditSources(sources:readonly AuditSource[], options:AuditOptions = {}) {
  const {minTokens=72,minLines=6,maxAnchors=72}=options
  const parsed:Parsed[]=[]
  let tokenCount=0
  for(const source of sources){
    const tokens=tokenize(source.text)
    tokenCount+=tokens.length
    let logic=0
    for(const token of tokens)if(signals.has(token.key))logic++
    if(tokens.length>=minTokens && logic>=3)parsed.push({...source,tokens})
  }
  const index=new Map<number,Anchor[]>()
  const ubiquitous=new Set<number>()
  for(const [file,source] of parsed.entries()){
    for(const {hash,start} of anchors(source.tokens)){
      if(ubiquitous.has(hash))continue
      const bucket=index.get(hash)
      if(!bucket)index.set(hash,[{file,start}])
      else if(bucket.length>=maxAnchors){index.delete(hash);ubiquitous.add(hash)}
      else bucket.push({file,start})
    }
  }
  const groups=new Map<string,{tokens:number; occurrences:Map<string,Occurrence>}>()
  const covered=new Map<string,Extent[]>()
  for(const bucket of index.values()){
    if(bucket.length<2 || bucket.every(hit=>hit.file===bucket[0].file))continue
    // Representatives let a copied family grow without repeating every pair among its members.
    const representatives:Anchor[]=[]
    for(const hit of bucket){
      let joined=false
      for(const rep of representatives){
        if(rep.file===hit.file)continue
        const diagonal=`${rep.file},${hit.file},${hit.start-rep.start}`
        const seen=covered.get(diagonal)
        if(seen?.some(span=>rep.start>=span.start && rep.start+alphabet<=span.end)){joined=true;break}
        const a=parsed[rep.file],b=parsed[hit.file]
        const match=expand(a,b,rep.start,hit.start)
        if(!match)continue
        const [left,right]=match,length=left.end-left.start
        if(length<minTokens)continue
        const occurrences=[{source:a,span:left},{source:b,span:right}].map(({source,span})=>({
          repo:source.repo,file:source.file,startLine:source.tokens[span.start].startLine,
          endLine:source.tokens[span.end-1].endLine,
        }))
        if(occurrences.some(item=>item.endLine-item.startLine+1<minLines))continue
        const {id,meaningful}=canonical(a.tokens,left)
        if(meaningful<3)continue
        if(!seen)covered.set(diagonal,[left])
        else seen.push(left)
        const group=groups.get(id)??{tokens:length,occurrences:new Map<string,Occurrence>()}
        for(const row of occurrences)group.occurrences.set(`${row.repo}/${row.file}:${row.startLine}:${row.endLine}`,row)
        groups.set(id,group)
        joined=true
        break
      }
      if(!joined)representatives.push(hit)
    }
  }
  const ranked:DuplicateGroup[]=[...groups].map(([id,{tokens,occurrences}])=>{
    const rows=[...occurrences.values()].sort((a,b)=>a.repo.localeCompare(b.repo)||a.file.localeCompare(b.file)||a.startLine-b.startLine)
    return {id,tokens,occurrences:rows,repositories:[...new Set(rows.map(row=>row.repo))],
      repeatedTokens:tokens*(rows.length-1),area:areaOf(rows)}
  }).sort((a,b)=>b.repeatedTokens-a.repeatedTokens||b.repositories.length-a.repositories.length||b.tokens-a.tokens||a.id.localeCompare(b.id))
  // Keep larger spans when they cover every occurrence of a narrower report.
  const unique:DuplicateGroup[]=[]
  const byPath=new Map<string,DuplicateGroup[]>()
  for(const group of ranked){
    const first=group.occurrences[0],path=`${first.repo}/${first.file}`
    const contained=byPath.get(path)?.some(older=>older.tokens>=group.tokens && group.occurrences.every(row=>
      older.occurrences.some(other=>other.repo===row.repo && other.file===row.file &&
        other.startLine<=row.startLine && other.endLine>=row.endLine)))
    if(contained)continue
    unique.push(group)
    for(const key of new Set(group.occurrences.map(item=>`${item.repo}/${item.file}`))){
      const at=byPath.get(key)??[]
      at.push(group)
      byPath.set(key,at)
    }
  }
  return {groups:unique,files:sources.length,tokens:tokenCount,ubiquitousAnchors:ubiquitous.size}
}

const sourceFile = /\.(?:tsx?|[cm][jt]s|jsx?)$/i
const skipFile = /(?:\.d\.[cm]?ts|[.-](?:test|spec|min|generated|gen|bundle|fixture)\.[^.]+)$/i
const skipDir = /^(?:\.|target$|node_modules$|dist$|out$|build$|coverage$|vendor$|third.party$|generated$|tests?$|__tests__$|fixtures?$|snapshots?$|public$|assets$|content-drafts$|i18n$)/i
const generated = /(?:@generated|automatically generated|do not edit this file)/i
const consumerRoots = ['src','api','backend','cmd','internal','desktop','server','shared','scripts','site','tools']
const named = ['homo','evo-neon','solar-clean','doomsday','worldoforbcraft.github.io']

// Optional explicit checkout paths avoid auditing stale siblings after a worktree integration.
function scanWorkspace(parent:string,orbcraft:string,selected:string[]) {
  const repositories=[
    {repo:'orbcraft',root:orbcraft,folders:selected.length?['src','native','tools','scripts']:['src']},
    ...selected.map(path=>({repo:basename(resolve(path)),root:resolve(path),folders:[...consumerRoots,'native']})),
    ...(selected.length?[]:readdirSync(parent,{withFileTypes:true}))
      .filter(entry=>entry.isDirectory()&&(entry.name.endsWith('-atlas')||named.includes(entry.name)))
      .sort((a,b)=>a.name.localeCompare(b.name))
      .map(entry=>({repo:entry.name,root:join(parent,entry.name),
        folders:entry.name==='evo-neon'?consumerRoots.filter(folder=>folder!=='site'):consumerRoots})),
  ]
  if(new Set(repositories.map(item=>item.repo)).size!==repositories.length)
    throw Error('Supply distinct checkout names for the duplicate audit')
  const sources:AuditSource[]=[], skipped:{repo:string;file:string;reason:string}[]=[]
  const inventory = repositories.map(({repo,root,folders})=>{
    const before=sources.length
    function readPath(path:string) {
      const file=relative(root,path).replaceAll('\\','/')
      // Evo's scripts directory is primarily one-off data curation; keep operational code.
      if(repo==='evo-neon' && file.startsWith('scripts/') &&
          !/(?:^|[/.-])(?:build|bundle|precompress|serve|deploy|preview|runtime|bench|perf|tile|cache|pack|route|application-data)(?:[/.-]|$)/.test(file))return
      try {
        if(statSync(path).size>512*1024){skipped.push({repo,file,reason:'over 512 KiB'});return}
        const text=readFileSync(path,'utf8')
        if(generated.test(text.slice(0,512))){skipped.push({repo,file,reason:'generated marker'});return}
        sources.push({repo,file,text})
      }catch{skipped.push({repo,file,reason:'unreadable'})}
    }
    function walk(path:string){
      let entries
      try{entries=readdirSync(path,{withFileTypes:true})}catch{return}
      for(const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))){
        const full=join(path,entry.name)
        if(entry.isDirectory()&&!skipDir.test(entry.name))walk(full)
        else if(entry.isFile()&&(sourceFile.test(entry.name)||selected.length&&/\.(?:rs|cu|cuh|wgsl|glsl)$/.test(entry.name))&&!skipFile.test(entry.name))readPath(full)
      }
    }
    for(const folder of folders)walk(join(root,folder))
    if(repo!=='orbcraft')for(const file of readdirSync(root,{withFileTypes:true})){
      if(file.isFile()&&sourceFile.test(file.name)&&!skipFile.test(file.name))readPath(join(root,file.name))
    }
    return {repo,files:sources.length-before}
  })
  return {inventory,sources,skipped}
}

const reviewed = [
  {id:'37c956c700fd6e590edc', title:'共享文献链接编解码',
    action:'Orbcraft 已有 compactSourceLink 和 expandSourceLink。Evo 改走公开子入口，Homo 的浏览器代码和 Node 工具用同一实现。先对 DOI、PMID、原始 URL 和无效标识逐一核对既有存量数据的往返结果。'},
  {id:'e4dcd3fb2f98e19c9792', title:'Atlas 二进制读取',
    action:'提取按 URL 组装的加载器，复用现有 decodeRegionTopology 与 decodeRecords。站点提供资源 URL 和线路记录类型。先迁 Dune 与 Nirn，覆盖并发去重、失败后重试和解码错误。'},
  {id:'1670f95ada3bd8fe6cf6', title:'三种方位投影的球心项',
    action:'在现有投影内部抽出球心三角项，分别保留等积、球心和立体投影的比例公式与可见半球判定。以中心点、极点和对跖边界的数值回归验收。'},
  {id:'783b274b25abf24bdb80', title:'性能工具的预览服务生命周期',
    action:'measureSite 与 measureLighthouse 复用站点服务和清理函数，各自保留浏览器参数。让浏览器启动失败也进入服务清理，验收外部 origin 模式与异常退出。'},
  {id:'8ace6c436ef7e95ea14f', title:'Atlas 的简化 Markdown 呈现',
    action:'三个站点可在共享 React 层复用同一组件和测试。先固定支持语法、React 转义和链接处理，避免更换渲染器时改变站点内容。'},
]

if(import.meta.main){
  const root=resolve(import.meta.dir,'../..'),parent=resolve(root,'..')
  const out=resolve(process.argv[2]??join(root,'scratchpad/worker-028/consumer-duplicates'))
  const selected=process.argv.slice(3)
  const {inventory,sources,skipped}=scanWorkspace(parent,root,selected)
  const audit=auditSources(sources)
  const cross=audit.groups.filter(group=>group.repositories.length>1)
  const libraryCross=cross.filter(group=>group.repositories.includes('orbcraft'))
  const recommendations=reviewed.flatMap(entry=>{
    const group=audit.groups.find(group=>group.id===entry.id)
    return group?[{...entry,...group}]:[]
  })
  const results={inventory,skipped,summary:{crossRepository:cross.length,libraryToConsumer:libraryCross.length},
    recommendations,...audit}
  mkdirSync(dirname(out),{recursive:true})
  writeFileSync(out+'.json',JSON.stringify(results,null,2)+'\n')
  const lines=[
    '# Orbcraft 与下游的代码重复审查','',
    `${results.files} 个源文件，${results.tokens} 个记号，${results.groups.length} 组候选，${inventory.length} 个仓库。跨仓库 ${cross.length} 组，Orbcraft 与下游之间 ${libraryCross.length} 组。`,
    '', '报告为人工复核输入。以至少 72 个记号和 6 行的连续块为单位，忽略注释、可重命名标识符和模板字面量内容。技术字符串、数字和成员名保留。缺少语义证明的候选不作为阻断。组之间可重叠。',
    '', selected.length?'扫描指定工作区的产品、服务端、工具和原生代码。Rust、CUDA 和独立着色器按通用记号近似匹配。跳过的超大文件和生成物见 JSON。':'扫描产品源代码、服务端和构建脚本。不扫描生成物、依赖、测试、翻译目录或 Evo 海量内容修订脚本。Evo 脚本仅保留构建、发布、数据访问、瓦片与缓存相关工程命名。Solar 平台原生代码及着色器模板内容不在记号扫描范围。',
    '', selected.length?'运行 `rtk bun tools/audit/consumer-duplicates.ts 输出前缀 下游路径…` 可指定检出目录。':'运行 `rtk bun tools/audit/consumer-duplicates.ts` 可刷新本报告。', '',
    ...inventory.map(item=>`- ${item.repo}，${item.files} 个文件`),'',
  ]
  const locations=(group:DuplicateGroup,limit=14)=>group.occurrences.slice(0,limit)
    .map(site=>`- ${site.repo}/${site.file}:${site.startLine}–${site.endLine}`)
  lines.push('## 人工复核与迁移建议','')
  for(const group of recommendations){
    lines.push(`### ${group.title}`,'',group.action,'',...locations(group),'')
  }
  const otherCross=cross.filter(group=>!group.repositories.includes('orbcraft'))
  const library=audit.groups.filter(group=>group.repositories.length===1&&group.repositories[0]==='orbcraft')
  for(const [title,groups] of [
    ['Orbcraft 与下游',libraryCross],['不同下游之间',otherCross.slice(0,10)],
    ['Orbcraft 库内',library.slice(0,10)],['单一仓库的高重复构建工具',audit.groups.filter(
      group=>group.repositories.length===1&&group.area==='构建与工具').slice(0,4)],
  ] as const){
    lines.push(`## ${title}`,'')
    for(const group of groups){
      lines.push(`### ${group.area} · ${group.id}`,'',
      `${group.tokens} 个记号，${group.occurrences.length} 处，${group.repositories.length} 个仓库。`,'',
      ...locations(group,8),'')
      if(group.occurrences.length>8)lines.push('其余位置见同名 JSON。','')
    }
  }
  writeFileSync(out+'.md',lines.join('\n'))
  console.log(`${results.files} sources, ${results.groups.length} candidate groups, ${out}.{json,md}`)
}
