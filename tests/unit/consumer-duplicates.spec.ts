import {expect,test} from 'bun:test'
import {auditSources} from '../../tools/audit/consumer-duplicates'
import {reconcile} from '../../tools/audit/reconcile-duplicates'

const projector = `
export function project(items: number[], factor: number) {
  const output: number[] = []
  for (const item of items) {
    if (!Number.isFinite(item)) continue
    const scaled = item * factor
    if (scaled < 0) output.push(Math.abs(scaled))
    else output.push(scaled)
  }
  if (!output.length) throw Error('empty')
  return output
}`
test('reconciliation requires one decision per original group and flags remaining matches',()=>{
  const {groups}=auditSources(['a','b'].map(repo=>({repo,file:'src/project.ts',text:projector})))
  const row={id:groups[0]!.id,decision:'merged' as const,reason:'shared projection'}
  expect(()=>reconcile(groups,[],[])).toThrow('Unreviewed')
  expect(()=>reconcile(groups,[],[row,row])).toThrow('repeated')
  expect(()=>reconcile(groups,[],[{...row,reason:' '}])).toThrow('evidence')
  expect(reconcile(groups,groups,[row]).mergedStillMatched).toEqual([row.id])
  expect(reconcile(groups,[],[row]).mergedStillMatched).toEqual([])
  expect(reconcile([],groups,[]).newMatches).toEqual(groups)
})

const renamed = projector.replaceAll('project','transform').replaceAll('items','values')
  .replaceAll('item','value').replaceAll('factor','gain').replaceAll('output','result').replaceAll('scaled','mapped')

test('cross-file token groups handle renames and carry accurate source ranges and repository counts',()=>{
  const result=auditSources([
    {repo:'orbcraft',file:'src/projections/model.ts',text:projector},
    {repo:'earth-atlas',file:'src/render/legacy.ts',text:'// Source note\n\n'+renamed},
    {repo:'mars-atlas',file:'src/camera/view.ts',text:renamed},
  ])
  expect(result.files).toBe(3)
  expect(result.groups).toHaveLength(1)
  const [group]=result.groups
  expect(group.repositories).toEqual(['earth-atlas','mars-atlas','orbcraft'])
  expect(group.tokens).toBeGreaterThan(64)
  expect(group.repeatedTokens).toBe(group.tokens*2)
  expect(group.occurrences).toEqual([
    {repo:'earth-atlas',file:'src/render/legacy.ts',startLine:4,endLine:14},
    {repo:'mars-atlas',file:'src/camera/view.ts',startLine:2,endLine:12},
    {repo:'orbcraft',file:'src/projections/model.ts',startLine:2,endLine:12},
  ])
})

test('data, comments, template text and duplicate blocks in one file stay out of the report',()=>{
  const data='const value = ['+Array.from({length:50},(_,i)=>`\n{"name":"Site ${i}","number":${i}},`).join('')+'\n]\n'
  const code='// if while throw\n'+data+'const label = `if for throw ${value.length} return text\n\n\n\n\n\n\n`'
  expect(auditSources([
    {repo:'earth',file:'src/catalog.ts',text:code},
    {repo:'mars',file:'src/catalog.ts',text:code},
  ]).groups).toEqual([])
  expect(auditSources([{repo:'orbcraft',file:'src/main.ts',text:projector+renamed}]).groups).toEqual([])
})

test('API member names and consistent identifier bindings disambiguate similar skeletons',()=>{
  const broken=renamed.replaceAll('isFinite','isInteger').replaceAll('abs','round')
    .replaceAll('values','gain').replace('result.push(mapped)','gain.push(mapped)')
  expect(auditSources([
    {repo:'earth',file:'src/project.ts',text:projector},
    {repo:'mars',file:'src/model.ts',text:broken},
  ]).groups).toEqual([])
})
