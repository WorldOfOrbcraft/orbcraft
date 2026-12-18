import {expect,test} from 'bun:test'
import {bodyGravities, bodyGravity, GM_DE440} from '../../src/geodesy/bodyGravity'
import {parseBodyGravityKernel} from '../../tools/audit/body-gravity'

test('the complete pinned kernel is ordered, immutable, and supplied in SI units',()=>{
  const rows=bodyGravities()
  expect(rows).toHaveLength(114)
  expect(new Set(rows.map(({naif})=>naif)).size).toBe(114)
  expect(rows.every((row,i)=>i===0 || rows[i-1].naif<row.naif)).toBe(true)
  expect(Object.isFrozen(rows)).toBe(true)
  expect(rows.every(row=>Object.isFrozen(row)&&row.source===GM_DE440.id)).toBe(true)
  expect(rows.filter(row=>row.solution==='de440-astro-values')).toHaveLength(14)
  expect(rows.filter(row=>row.kind==='system-barycenter')).toHaveLength(20)
  expect(bodyGravity(10)).toMatchObject({gmM3S2:1.3271244004127942e20,kind:'star',solution:'de440-astro-values'})
  expect(bodyGravity(617)).toMatchObject({gmM3S2:9.290325122028795e6,kind:'natural-satellite',systemNaif:6})
})

test('system and body values coexist without inferred aliases or substitutions',()=>{
  expect(bodyGravity(3)).toMatchObject({gmM3S2:4.0350323562548019e14,kind:'system-barycenter'})
  expect(bodyGravity(399)).toMatchObject({gmM3S2:3.9860043550702266e14,kind:'planet',systemNaif:3})
  expect(bodyGravity(301)).toMatchObject({gmM3S2:4.9028001184575496e12,kind:'natural-satellite',systemNaif:3})
  expect(bodyGravity(5)?.gmM3S2).not.toBe(bodyGravity(599)?.gmM3S2)
  expect(bodyGravity(999)?.kind).toBe('dwarf-planet')
  for (const id of [0, -1, 802, 20000001, 920512687, NaN, 1.5]) expect(bodyGravity(id)).toBeUndefined()
})

test('minor-planet IDs retain legacy, system, primary, satellite and provisional semantics',()=>{
  expect(bodyGravity(2000001)).toMatchObject({kind:'minor-planet',permanentNumber:1,gmM3S2:6.2628888644409933e10})
  expect(bodyGravity(20065803)).toMatchObject({kind:'system-barycenter',permanentNumber:65803,gmM3S2:3.70362727488241e1})
  expect(bodyGravity(920065803)).toMatchObject({kind:'minor-planet-primary',systemNaif:20065803,gmM3S2:3.6696427161329e1})
  expect(bodyGravity(120065803)).toMatchObject({kind:'minor-planet-satellite',systemNaif:20065803,gmM3S2:3.39845587494e-1})
  expect(bodyGravity(220136108)).toMatchObject({kind:'minor-planet-satellite',systemNaif:20136108,gmM3S2:3.6e7})
  expect(bodyGravity(920612687)).toMatchObject({kind:'minor-planet-primary',systemNaif:20612687})
  expect(bodyGravity(53031823)?.permanentNumber).toBeUndefined()
  expect(bodyGravity(153031823)).toMatchObject({kind:'minor-planet-satellite',systemNaif:53031823})
})

test('explicit model zeroes and aggregate-assigned primaries remain distinguishable',()=>{
  const rows=bodyGravities()
  expect(rows.filter(row=>row.status==='kernel-zero')).toHaveLength(8)
  expect(rows.filter(row=>row.status==='system-assigned')).toHaveLength(7)
  expect(bodyGravity(905)).toMatchObject({gmM3S2:0,status:'kernel-zero'})
  expect(bodyGravity(120136199)).toMatchObject({gmM3S2:0,status:'kernel-zero',systemNaif:20136199})
  expect(bodyGravity(920136199)).toMatchObject({status:'system-assigned',systemNaif:20136199})
  expect(bodyGravity(20136199)?.status).toBe('kernel-value')
  expect(bodyGravity(920065803)?.status).toBe('kernel-value')
})

test('the audit parses all data blocks, handles D exponents, and ignores prose and list-only keys',()=>{
  const input = String.raw`KPL/PCK
  BODY999_GM = ( 5 )
  \begindata
  BODY000_GMLIST = ( 3 4 )
  BODY3_GM = ( 4.0D+05 )
  \begintext
  BODY88_GM = ( 1 )
  \begindata
  BODY617_GM = (
    .9E-2
  )
  \begintext
  `
  const parsed=parseBodyGravityKernel(input)
  expect([...parsed.assignments]).toEqual([[3,4e14],[617,9e6]])
  expect(parsed.listedWithoutAssignment).toEqual([4])
  expect(parsed.assignedOutsideList).toEqual([617])
  expect(()=>parseBodyGravityKernel(input.replace('BODY617_GM','BODY3_GM'))).toThrow('duplicate')
  expect(()=>parseBodyGravityKernel(input.replace('.9E-2','.9E-999'))).toThrow('Invalid GM')
  expect(()=>parseBodyGravityKernel(input.replace('.9E-2','-1.0'))).toThrow('Invalid GM')
})
