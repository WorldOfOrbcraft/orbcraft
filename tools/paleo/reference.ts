// A visual locator, strictly separate from stage outlines, model heights and statistics.
// Each pixel averages shade computed at the native 60″ resolution of ETOPO.
import {mkdirSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import type {Bounds} from '../../src/core/types'
import {EARTH_RADIUS_M} from '../../src/core/physicalConstants'
import {compressSync} from '../../src/bundler/size'
import {sha256Hex} from '../../src/data/verified'
import {hillshadeGridInto,hillshadeLight,resolveHillshadeGrid} from '../../src/terrain/hillshade'
import {hydroSource} from './hydroSource'

const dir=resolve(process.argv[3]??'public/packs/paleo/reference')
const {tiles,manifestBytes,usedTiles}=hydroSource(resolve(process.argv[2]??'../worldoforbcraft.github.io/assets/hydro'),110)
const windows:Record<string,Bounds>={
  messinian:[-22,18,55,56],paratethys:[-10,22,87,66],
  agassiz:[-132,34,-52,68],megachad:[0,4,31,25],
  bonneville:[-126,33,-101,49],aral:[45,37,75,54],
}
mkdirSync(dir,{recursive:true})
const regions=[]
try {
  for(const [id,bounds] of Object.entries(windows)){
    const [w,s,e,n]=bounds,cols=(e-w)*60,rows=(n-s)*60
    const step=Math.ceil(Math.max(cols,rows)/2048)
    const width=cols/step,height=rows/step
    if(!Number.isInteger(width)||!Number.isInteger(height))throw Error(id+' alignment')
    const grid=await tiles.window(bounds)
    if(grid.width!==cols+2||grid.height!==rows+2||grid.heights.includes(-32768))throw Error(id+' source registration')
    const shades=new Float32Array(grid.heights.length)
    const shading=resolveHillshadeGrid(grid,{registration:'cell',radiusM:EARTH_RADIUS_M,exaggeration:10,
      style:{light:hillshadeLight(310,38,1.6),clamp:[.24,1.65]}})
    hillshadeGridInto(grid.heights,grid.width,grid.height,grid.bounds,undefined,EARTH_RADIUS_M,shading,shades)
    const raw=new Uint8Array(width*height)
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      let v=0
      for(let row=0;row<step;row++){
        const start=(1+y*step+row)*grid.width+1+x*step
        for(let col=0;col<step;col++){
          const h=grid.heights[start+col]
          const tone=h<0?43-22*Math.min(1,-h/3000):77+40*Math.min(1,h/2400)
          v+=tone*(.25+.75*shades[start+col])
        }
      }
      raw[y*width+x]=Math.round(v/(step*step))
    }
    const out=compressSync(raw,{encoding:'gzip'}),file=id+'.gray.gz'
    writeFileSync(resolve(dir,file),out)
    regions.push({id,file,bounds,width,height,arcSeconds:60*step,bytes:out.byteLength,sha256:await sha256Hex(out),decodedSha256:await sha256Hex(raw)})
    console.log(id,width,height,out.byteLength)
  }
} finally {tiles.dispose()}
const manifest={version:1,kind:'modern-locator',credit:'NOAA NCEI · ETOPO 2022 Ice Surface · 60″ · EGM2008',
  sourceUrl:'https://doi.org/10.25921/fd45-gt74',sourceManifestSha256:await sha256Hex(manifestBytes),
  encoding:'north-first cell centres, u8 display luminance only, gzip',
  warning:'Modern reference only. Independent of historical outlines. Cannot be used for elevation or water measurements.',
  regions,tiles:Object.fromEntries(Object.entries(usedTiles).sort(([a],[b])=>a.localeCompare(b,'en')))}
writeFileSync(resolve(dir,'manifest.json'),JSON.stringify(manifest,null,2)+'\n')
