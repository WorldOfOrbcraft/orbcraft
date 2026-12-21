import {expect,test} from 'bun:test'
import {coolSynchrotron,integrateTransfer,synchrotronKernel,synchrotronMedium} from '../../src/physics/relativity'

const bin={gamma:100,densityM3:1e12,perpendicularFieldT:.001}
const critical=3*1.602176634e-19/(4*Math.PI*9.1093837139e-31)*bin.perpendicularFieldT*bin.gamma**2

test('coefficient reuse preserves distinct segments, adjacent frequencies and caller-owned outputs',()=>{
  for(const mode of ['offline','realtime'] as const){
    const rows=[[bin],[{...bin,densityM3:3*bin.densityM3}],[]]
    const medium=synchrotronMedium(rows,mode),out=new Float64Array(2),ref=out.slice()
    for(let i=0;i<300;i++){
      const nu=critical*(1+i/1000)
      for(const index of [0,0,1,2,0]){
        synchrotronMedium([rows[index]!],mode).coefficients(0,nu,ref)
        out.fill(NaN)
        medium.coefficients(index,nu,out)
        expect(out).toEqual(ref)
      }
    }
    for(const nu of [critical,critical*(1+Number.EPSILON),critical]){
      synchrotronMedium([rows[0]!],mode).coefficients(0,nu,ref)
      medium.coefficients(0,nu,out)
      expect(out).toEqual(ref)
    }
    expect(()=>medium.coefficients(0,critical,new Float64Array(1))).toThrow()
  }
})

test('adaptive kernel agrees with direct SciPy kv(5/3,x) and quad on [x,100]',()=>{
  for(const [x,f,a] of [[.01,.4449725041142108,.3087229870296624],
    [1,.6514228153553635,1.0977307162471457],[10,.00019223826430086902,.002029609994699269]] as const){
    const k=synchrotronKernel(x)
    expect(k.emission/f).toBeCloseTo(1,11)
    expect(k.absorption/a).toBeCloseTo(1,11)
  }
})

test('integrated single-electron power agrees with the ultra-relativistic Lienard limit',()=>{
  const medium=synchrotronMedium([[bin]]), out=new Float64Array(2)
  let total=0
  for(let i=-300;i<55;i++){
    const nu=critical*Math.exp((i+.5)/10)
    medium.coefficients(0,nu,out)
    total+=4*Math.PI*nu*out[0]!/(10*bin.densityM3)
  }
  const expected=2*6.6524587051e-29*299792458*bin.gamma**2*bin.perpendicularFieldT**2/(2*1.25663706127e-6)
  expect(total/expected).toBeCloseTo(1,8)
  const step=coolSynchrotron([bin],1e-5)
  expect(step.radiatedJm3/(1e-5*bin.densityM3*total)).toBeCloseTo(1,5)
  const first=coolSynchrotron([bin],1000), second=coolSynchrotron(first.populations,1000)
  const whole=coolSynchrotron([bin],2000)
  expect((first.radiatedJm3+second.radiatedJm3)/whole.radiatedJm3).toBeCloseTo(1,12)
  expect(second.populations[0]!.gamma).toBeCloseTo(whole.populations[0]!.gamma,12)
  expect(()=>coolSynchrotron([bin],1e12)).toThrow()
})

test('frequency table, vacuum, and self-absorbed slab use the same transfer contract',()=>{
  const bins=[[{...bin}],[]], exact=synchrotronMedium(bins), fast=synchrotronMedium(bins,'realtime')
  bins[0]![0]!.densityM3=0
  const reference=new Float64Array(2), out=reference.slice()
  for(let i=-120;i<=30;i++){
    const nu=critical*Math.exp(i/10)
    exact.coefficients(0,nu,reference)
    fast.coefficients(0,nu,out)
    for(let k=0;k<2;k++) expect(Math.abs(out[k]!/reference[k]!-1)).toBeLessThan(.001)
  }
  exact.coefficients(1,critical,out)
  expect(Array.from(out)).toEqual([0,0])
  exact.coefficients(0,critical,reference)
  integrateTransfer({medium:exact,out,nuObsHz:Float64Array.of(critical),
    rays:{rayOffsets:Uint32Array.of(0,1),redshift:Float64Array.of(1),pathM:Float64Array.of(100/reference[1]!)}})
  expect(out[0]!*reference[1]!/reference[0]!).toBeCloseTo(1,12)
  expect(()=>synchrotronMedium([[{...bin,gamma:1}]])).toThrow()
})
