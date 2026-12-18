// Present-day control experiment only. The two palaeogeographic archives live separately.
import {mkdirSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {compressSync} from '../../src/bundler/size'
import {hydroSource} from './hydroSource'
import {EARTH_RADIUS_M as radiusM} from '../../src/core/physicalConstants'
import {sha256Hex} from '../../src/data/verified'
import {basinCell, basinCurves, basinZones, type BasinPoint} from '../../src/terrain/basins'

const source = resolve(process.argv[2] ?? '../worldoforbcraft.github.io/assets/hydro')
const folder = resolve(process.argv[3] ?? 'public/packs/paleo/mediterranean')
const {tiles,manifestBytes:data} = hydroSource(source,60)
const grid = await tiles.window([-10,28,40,47])
tiles.dispose()
const {bounds, width, height, heights, spill} = grid
const wet = new Uint8Array(heights.length)
for (let i=0;i<wet.length;i++) wet[i] = Number(heights[i] < 0 && spill[i] <= 0)
// Axis-aligned cuts are a controlled experiment, not locations of past sills.
const gates: [BasinPoint,BasinPoint][] = [
  [[-5.6,35],[-5.6,36.4]], // Gibraltar
  [[12.75,36.5],[12.75,37.8]], // Sicily (south to north)
  [[10.2,36.5],[12.75,36.5]], // join to Tunisia
  [[15.3,38.1],[15.93,38.1]], // Messina
  [[28.5,41.1],[29.7,41.1]], // Bosporus
  [[32,30.5],[33,30.5]], // Suez
]
const seeds: BasinPoint[] = [[3,38],[20,35]]
const zones = basinZones(grid,wet,seeds,gates)
const tests: [number,number,number][] = [
  [-8,36,0],[-4,36,1],[3,38,1],[8,41.8,1],[12.3,40.7,1],[17.7,41.5,2],
  [20,35,2],[24.2,33,2],[26.4,37.9,2],[33,34,2],[33,28.4,0],[34,44,0],[35.5,31.5,0],
]
for(const [x,y,z] of tests){
 const i=basinCell(grid,x,y)
 if(zones[i]!==z)throw Error('Check '+[x,y,z]+' height='+heights[i]+' spill='+spill[i]+' zone='+zones[i])
}
const {measure} = basinCurves({...grid,zones},radiusM)
const cases = [[0,0],[-850,-1700],[-850,-2100],[-5500,-5500]].map(levels=>measure(levels))
const total=cases[0].reduce((a,b)=>a+b.areaM2,0)*1e-6
if(total<2300000||total>2700000||cases[3].some(c=>c.areaM2>0))throw Error('Unexpected area '+total)
const content=new Uint8Array(heights.length*3),view=new DataView(content.buffer)
for(let i=0;i<heights.length;i++)view.setInt16(i*2,heights[i],true)
content.set(zones,heights.byteLength)
const archive=compressSync(content,{encoding:'gzip'}),file='basins.bin.gz'
const manifest={
  version:1, kind:'modern-relief-scenario', file, width,height,bounds, radiusM, registration:'north-first-cell',
  encoding:'i16le elevation in m then u8 zone (0 unmanaged, 1 western, 2 eastern)',
  title:'Independent basin drawdown on the modern ETOPO grid', credit:'NOAA NCEI, ETOPO 2022 Ice Surface · 60 arc seconds · EGM2008',
  sourceUrl:'https://www.ncei.noaa.gov/products/etopo-global-relief-model', sourceManifestSha256:await sha256Hex(data),
  scenarioUrl:'https://doi.org/10.1038/s41467-024-53781-6',
  warning:'Modern topography and artificial cuts. Illustrative levels, not a reconstruction of the Messinian shoreline.',
  gates,seeds,checks:tests,cases,bytes:archive.length,sha256:await sha256Hex(archive),decodedSha256:await sha256Hex(content),
}
mkdirSync(folder,{recursive:true})
writeFileSync(resolve(folder,file),archive)
writeFileSync(resolve(folder,'manifest.json'),JSON.stringify(manifest,null,2)+'\n')
console.log(width,height,archive.length,cases.map(cs=>cs.map(c=>Math.round(c.areaM2/1e6))))
