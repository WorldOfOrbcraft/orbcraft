import {readFileSync,writeFileSync} from 'node:fs'
import type {DuplicateGroup} from './consumer-duplicates'

type Decision={id:string;decision:'merged'|'keep';reason:string}

/** Match the original inventory, not the shifted line numbers of the rescan. */
export function reconcile(before:DuplicateGroup[],after:DuplicateGroup[],reviews:Decision[]){
  const baseline=new Set(before.map(g=>g.id))
  if(baseline.size!==before.length)throw Error('Duplicate baseline IDs')
  const seen=new Map<string,Decision>()
  for(const row of reviews){
    if(!baseline.has(row.id)||seen.has(row.id))throw Error('Unexpected or repeated ID '+row.id)
    if(!['merged','keep'].includes(row.decision)||typeof row.reason!=='string'||!row.reason.trim())
      throw Error('Missing decision or evidence for '+row.id)
    seen.set(row.id,row)
  }
  const remaining=new Set(after.map(g=>g.id))
  const decisions=before.map(({id,occurrences})=>{
    const row=seen.get(id)
    if(!row)throw Error('Unreviewed ID '+id)
    return {...row,occurrences,stillMatched:remaining.has(id)}
  })
  const merged=decisions.filter(row=>row.decision==='merged')
  return {reviewed:before.length,merged:merged.length,kept:before.length-merged.length,
    mergedStillMatched:merged.filter(row=>row.stillMatched).map(row=>row.id),
    newMatches:after.filter(g=>!baseline.has(g.id)),decisions}
}

if(import.meta.main){
  const [before,after,out,...files]=process.argv.slice(2)
  if(!before||!after||!out||!files.length)throw Error('Expected before.json after.json output.json review-file ...')
  const read=(path:string)=>JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''))
  const result=reconcile(read(before).groups,read(after).groups,files.flatMap(read))
  writeFileSync(out,JSON.stringify(result,null,2)+'\n')
  console.log({reviewed:result.reviewed,merged:result.merged,kept:result.kept,
    mergedStillMatched:result.mergedStillMatched,newMatches:result.newMatches.length})
}
