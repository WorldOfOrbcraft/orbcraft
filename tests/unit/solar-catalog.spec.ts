import {packAvailable} from './packAvailable'
const hasPack = packAvailable('solar/states/catalog.json')
import {expect,test} from 'bun:test'
import {readFileSync} from 'node:fs'
import {bodyGravity} from '../../src/geodesy/bodyGravity'
import {bodyPreset} from '../../src/geodesy/bodies'
import {SOLAR_G, solarBodies, solarBody, solarCatalogSources, solarState} from '../../src/solar/catalog'

const states=hasPack && JSON.parse(readFileSync(new URL('../../public/packs/solar/states/catalog.json',import.meta.url),'utf8'))
const statesById=new Map<string,any>((hasPack ? states.records : []).map((r:any)=>[r.id,r]))

test('all 663 non-inertial pack frames are accounted for: 662 bodies and one alias',()=>{
  expect(solarCatalogSources.counts.frames).toBe(663)
  expect(solarCatalogSources.counts.inertialFrames).toBe(9)
  expect(solarBodies).toHaveLength(662)
  expect(new Set(solarBodies.map(b=>b.id)).size).toBe(662)
  const naifs=solarBodies.flatMap(b=>b.naif===null?[]:[b.naif])
  expect(new Set(naifs).size).toBe(naifs.length)
  expect(solarBodies.filter(b=>b.naif===null).map(b=>b.id)).toEqual(['sat:planet:saturn:provisional:S/2009 S1'])
  const kinds:Record<string,number>={}
  for(const b of solarBodies) kinds[b.kind]=(kinds[b.kind]??0)+1
  expect(kinds).toEqual({star:1,planet:8,dwarf:5,moon:474,asteroid:172,comet:2})
  expect(solarBodies.some(b=>b.id.startsWith('spk-'))).toBe(false)
  expect(Object.isFrozen(solarBodies)&&solarBodies.every(b=>Object.isFrozen(b)&&Object.isFrozen(b.provenance))).toBe(true)
  for(const b of solarBodies) if(b.parentId!==null) expect(solarBody(b.parentId)).toBeDefined()
  expect(solarBodies.filter(b=>b.parentId===null).map(b=>b.id)).toEqual(['sun','borisov'])
})

test.skipIf(!hasPack)('660 pack state records give 659 body states, Makemake shared with its alias',()=>{
  expect(statesById.size).toBe(660)
  const covered=solarBodies.filter(b=>solarState(b.id))
  expect(covered).toHaveLength(659)
  expect(solarBodies.filter(b=>!solarState(b.id)).map(b=>b.id).sort()).toEqual(['naif:120000617','naif:920000617','sat:planet:saturn:provisional:S/2009 S1'])
  for(const b of covered){
    const s=solarState(b.id)!, r=statesById.get(b.id)
    expect(s.epochJd).toBe(2461041.5)
    // One algorithm: every state is the states-catalog record, unchanged.
    expect(s.naif).toBe(r.naif)
    expect([...s.positionKm,...s.velocityKmS]).toEqual([...r.positionKm,...r.velocityKmS])
    expect(s.basis).toBe(r.target==='system-barycentre'?'system-barycentre':r.systemNaif!==undefined?'spk-primary':'spk')
    if(s.basis!=='system-barycentre') expect(s.naif).toBe(b.naif!)
  }
  expect(solarState('asteroid:136472')).toBe(solarState('makemake'))
  expect(solarState(20136472)).toBe(solarState('makemake'))
})

test('typical values and their sources',()=>{
  const earth=solarBody(399)!
  expect(earth).toMatchObject({id:'earth',kind:'planet',parentId:'sun',name:{en:'Earth',zh:'地球'},radiusM:6371008.4,massKg:5.97217e24,rotationHours:23.93447232})
  expect(earth.gmM3S2).toBe(bodyGravity(399)!.gmM3S2)
  expect(earth.radiiM).toEqual(bodyPreset(399)!.radii)
  expect(earth.provenance).toMatchObject({radiusM:{source:'jpl-planet-phys',basis:'measured',sigma:0.1,ref:'public/packs/solar/physical-parameters/catalog.json#Earth'},massKg:{source:'jpl-planet-phys'},gmM3S2:{source:'gm_de440',ref:'gm_de440:BODY399_GM'}})
  const sun=solarBody('sun')!
  expect(sun.gmM3S2).toBe(1.3271244004127942e20)
  expect(sun.provenance.massKg).toMatchObject({source:'codata-2018',basis:'derived'})
  expect(sun.massKg!/1.98841e30).toBeCloseTo(1,4)
  expect(sun.provenance.radiusM).toMatchObject({source:'pck00011',basis:'derived'})
  const moon=solarBody('moon')!
  expect(moon).toMatchObject({naif:301,parentId:'earth',radiusM:1737400})
  expect(moon.massKg).toBe(moon.gmM3S2!/SOLAR_G)
  expect(solarBody('venus')!.rotationHours).toBe(-5832.432)
  expect(solarBody('haumea')!.rotationHours).toBe(3.9144)
  expect(solarBody('asteroid:4')).toMatchObject({naif:20000004,gmM3S2:bodyGravity(2000004)!.gmM3S2,radiusM:261385})
  const charon=solarBody(901)!
  expect(charon).toMatchObject({parentId:'pluto',radiusM:606000,gmM3S2:bodyGravity(901)!.gmM3S2})
  // Earth–Sun distance at 2026-01-01 is close to perihelion.
  const e=solarState('earth')!.positionKm, s=solarState('sun')!.positionKm
  expect(Math.hypot(e[0]-s[0],e[1]-s[1],e[2]-s[2])/149597870.7).toBeCloseTo(0.9833,3)
})

test('no invented values, no system GM on a body, measured and derived kept apart',()=>{
  for(const b of solarBodies){
    for(const f of ['radiusM','radiiM','massKg','gmM3S2','rotationHours'] as const){
      expect(b[f]===null).toBe(b.provenance[f]===undefined)
    }
    if(b.gmM3S2!==null) expect(b.gmM3S2).toBeGreaterThan(0)
    if(b.provenance.massKg?.basis==='derived') expect(b.massKg).toBe(b.gmM3S2!/SOLAR_G)
    if(b.provenance.gmM3S2?.source==='gm_de440'){
      const g=bodyGravity(Number(b.provenance.gmM3S2.ref.match(/BODY(\d+)_GM/)![1]))!
      expect(g.kind).not.toBe('system-barycenter')
      expect(g.status).toBe('kernel-value')
    }
  }
  const counts=solarCatalogSources.counts
  expect(solarBodies.filter(b=>b.massKg!==null&&b.provenance.massKg!.basis==='measured')).toHaveLength(counts.mass)
  expect(solarBodies.filter(b=>b.provenance.massKg?.basis==='derived')).toHaveLength(counts.massDerived)
  // Eris: gm_de440 allocates the Eris–Dysnomia system GM to the primary; Dysnomia's is a model zero.
  expect(solarBody('eris')!.gmM3S2).toBeNull()
  expect(solarBody('naif:120136199')!.gmM3S2).toBeNull()
  // Styx: model zero in gm_de440 and only an upper limit in the JPL table.
  expect(solarBody(905)!.gmM3S2).toBeNull()
  // Nereid: JPL prints 0.00000; not a measured zero.
  expect(solarBody(802)).toMatchObject({gmM3S2:null,massKg:null,radiusM:170000})
  // Kalliope: SBDB notes a binary, so its GM may be a system value.
  expect(solarBody('asteroid:22')!.gmM3S2).toBeNull()
  // Menoetius and S/2009 S1: no radius, mass or GM anywhere.
  for(const id of ['naif:120000617','sat:planet:saturn:provisional:S/2009 S1'])
    expect(solarBody(id)).toMatchObject({radiusM:null,radiiM:null,massKg:null,gmM3S2:null,rotationHours:null})
})

test.skipIf(!hasPack)('state pack primary and barycentre records',()=>{
  const record=statesById.get('haumea')
  expect(record).toMatchObject({naif:920136108,target:'body',systemNaif:20136108})
  expect(record.source.chain.map((l:any)=>[l.target,l.center])).toEqual([[920136108,20136108],[20136108,10],[10,0]])
  // No body record in the states catalog evaluates a small-body system barycentre except the marked Didymos.
  const barycentres=new Set(states.systems.map((s:any)=>s.system))
  for(const r of states.records) if(r.target==='body') expect(barycentres.has(r.naif)||bodyGravity(r.naif)?.kind==='system-barycenter').toBe(false)
  expect(statesById.get('asteroid:65803')).toMatchObject({naif:20065803,target:'system-barycentre',bodyNaif:920065803,systemNaif:20065803})
})

test('9-prefixed primaries, system barycentres, Makemake and Menoetius',()=>{
  // NAIF: 9XXXXXXXX is the primary body, the 8-digit XXXXXXXX the system barycentre (CSPICE N0067 names
  // 20065803 DIDYMOS BARYCENTER and 920065803 DIDYMOS; tnosat-haumea stores 920136108 relative to 20136108).
  const haumea=solarBody(920136108)!
  expect(haumea).toMatchObject({id:'haumea',systemNaif:20136108,gmM3S2:bodyGravity(920136108)!.gmM3S2})
  expect(solarBody(20136108)).toBeUndefined()
  expect(solarState('haumea')).toMatchObject({basis:'spk-primary',naif:920136108})
  const offset=solarCatalogSources.primaryOffsets.find(o=>o.id==='haumea')!
  expect(Math.hypot(...offset.offsetKm)).toBeCloseTo(230.2134,3)
  expect(solarCatalogSources.primaryOffsets.filter(o=>Math.hypot(...o.offsetKm)>0).map(o=>o.id)).toEqual(['haumea'])
  const systems=solarBodies.filter(b=>b.systemNaif!==null)
  expect(systems.map(b=>b.id).sort()).toEqual(['1998ww31','1999oj4','2001qw322','2003un284','asteroid:65803','eris','haumea','kagara','naif:920000617','orcus','quaoar','salacia'])
  for(const b of systems){
    expect(b.naif!-900_000_000).toBe(b.systemNaif!)
    expect(solarBody(b.systemNaif!)).toBeUndefined()
    if(bodyGravity(b.naif!)) expect(bodyGravity(b.naif!)!.kind).toBe('minor-planet-primary')
    if(bodyGravity(b.systemNaif!)) expect(bodyGravity(b.systemNaif!)!.kind).toBe('system-barycenter')
  }
  expect(solarState('eris')).toMatchObject({basis:'spk-primary',naif:920136199})
  const didymos=solarBody('asteroid:65803')!
  expect(didymos).toMatchObject({naif:920065803,systemNaif:20065803})
  expect(solarState(920065803)).toMatchObject({basis:'system-barycentre',naif:20065803})
  expect(solarBody(20065803)).toBeUndefined()
  const makemake=solarBody('makemake')!
  expect(makemake).toMatchObject({kind:'dwarf',naif:20136472,name:{en:'Makemake',zh:'鸟神星'},aliases:['asteroid:136472']})
  expect(solarBody('asteroid:136472')).toBe(makemake)
  expect(solarBody('20136472')).toBe(makemake)
  expect(solarBodies.filter(b=>b.name.en==='Makemake')).toHaveLength(1)
  const menoetius=solarBody(120000617)!
  expect(menoetius).toMatchObject({id:'naif:120000617',kind:'moon',parentId:'naif:920000617',name:{en:'Menoetius'}})
  expect(solarBody('naif:920000617')).toMatchObject({kind:'asteroid',naif:920000617,systemNaif:20000617})
  expect(solarBody('nope')).toBeUndefined()
  expect(solarState(-1)).toBeUndefined()
})

test('records.ts is pure data and the catalog stays offline',()=>{
  const catalog=readFileSync(new URL('../../src/solar/catalog.ts',import.meta.url),'utf8')
  const records=readFileSync(new URL('../../src/solar/records.ts',import.meta.url),'utf8')
  expect(records).not.toMatch(/^import /m)
  for(const text of [catalog,records]) expect(text).not.toMatch(/\bfetch\(|\bimport\(|require\(|from ['"](?:node:|fs|path)|from ['"][^'"]*(?:earth|\.json)/i)
  expect([...catalog.matchAll(/^import .* from '([^']+)'/gm)].map(m=>m[1]).sort()).toEqual(['../core/physicalConstants','../geodesy/bodies','../geodesy/bodyGravity','./records'])
  expect(records.length).toBeLessThan(200_000)
})
