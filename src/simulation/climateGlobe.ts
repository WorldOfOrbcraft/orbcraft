import {solarLongitudeAt} from './climate'
import {bulkProperties,climateSun,type ClimateState,type ClimateWorld} from './planetClimate'

/**
 * Body-agnostic orthographic CPU renderer for a {@link ClimateWorld} and {@link ClimateState}.
 * It needs no DOM, no Earth dataset and no GPU. The grid is the equal-area longitude/sin(latitude)
 * grid of planetClimate.ts (north to south, east-positive longitude, columns at cell centres).
 * Inputs are only read. Output is straight-alpha RGBA, row 0 at the top.
 *
 * Everything drawn is a display of the given state: relief shading uses the elevations as given
 * (with an explicit vertical exaggeration), the atmosphere uses the optical depth the planet
 * data imply, and cloud cover is either the supplied field or a humidity proxy. None of this is
 * a radiative-transfer or cloud-physics result.
 */
export type ClimateGlobeMode='surface'|'temperature'|'airTemperature'|'iceCover'|'iceMass'|'liquid'|'vapor'|
  'humidity'|'elevation'|'albedo'|'insolation'|'cloud'|'airSpeed'|'oceanSpeed'|'field'
export type ClimateGlobePalette='inferno'|'viridis'|'coolwarm'|'blues'|'gray'|'terrain'
/** sRGB components 0..255. */
export type ClimateGlobeRgb=readonly [number,number,number]
export type ClimateGlobeField=ArrayLike<number>

export interface ClimateGlobeOptions {
  width:number
  height:number
  /** View centre, degrees. East-positive longitude, north-positive latitude. Default 0, 0. */
  longitudeDeg?:number
  latitudeDeg?:number
  /** Counter-clockwise rotation of the picture about the view axis, degrees. Default 0 (north up). */
  rollDeg?:number
  /** Globe radius as a fraction of half the shorter image side. Default 0.9. Room outside it holds the limb glow. */
  radiusFraction?:number
  /** Default 'surface': shaded relief, ocean, ice, clouds, atmosphere and terminator. Other modes colour one scalar. */
  mode?:ClimateGlobeMode
  /** Cell values for mode 'field', same order as world.columns. Non-finite cells show as no-data. */
  field?:ClimateGlobeField
  fieldLabel?:string
  fieldUnit?:string
  /** Colour scale of scalar modes; a name or sRGB stops from low to high. */
  palette?:ClimateGlobePalette|readonly ClimateGlobeRgb[]
  /** Value range of the colour scale in the internal unit (K, kg/m2, m, W/m2, m/s, fraction). Default: data min and max. */
  range?:readonly [number,number]
  /** Display unit for temperature modes. Only the legend labels change. Default 'K'. */
  temperatureUnit?:'K'|'C'
  /** Draw a colour bar. Default true for scalar modes and false for 'surface'. */
  legend?:boolean|'bottom'|'top'|'left'|'right'
  /** Optional per-cell fields, m/s, same order as world.columns. East and north components come in pairs. */
  airEastMs?:Float64Array
  airNorthMs?:Float64Array
  oceanEastMs?:Float64Array
  oceanNorthMs?:Float64Array
  /** Cloud cover 0..1 per cell. Without it a humidity proxy is used when `clouds` is on. */
  cloud?:Float64Array
  /** Arrow layers. Default 'none'. */
  vectors?:'none'|'air'|'ocean'|'both'
  /** Wind or current speed at which an arrow reaches full length. Default: 95th percentile of the drawn field. */
  vectorScaleMs?:number|{air?:number;ocean?:number}
  /** Arrow lattice spacing in pixels. Default about a ninth of the globe radius. */
  vectorSpacingPx?:number
  airVectorRgb?:ClimateGlobeRgb
  oceanVectorRgb?:ClimateGlobeRgb
  /** Override the sub-solar point. Default: from the orbit, spin and state.timeS. */
  sunLongitudeDeg?:number
  sunLatitudeDeg?:number
  /** Surface elevation of the liquid datum, m. Default 0. */
  seaLevelM?:number
  /** Vertical exaggeration of relief shading. Default 'auto' (rms slope mapped to about 0.4, within 1..60). */
  reliefExaggeration?:number|'auto'
  /** Share of the relief and terminator shading in scalar modes, 0..1. Default 0.5. */
  shading?:number
  /** Faint light on the night side, 0..1. Default 0.035. */
  ambient?:number
  exposure?:number
  /** Defaults: atmosphere and glint on in 'surface' mode; clouds too when the planet has a gas; coastlines in scalar modes only. */
  atmosphere?:boolean
  clouds?:boolean
  glint?:boolean
  coastlines?:boolean
  cloudGain?:number
  /** Scattering cross-section of the gas, m2/kg, added to the data's own shortwave opacity. Default 1e-5 (Rayleigh order for a molecular gas). */
  scatteringM2kg?:number
  /** Molar mass for the limb scale height, kg/mol. Default 0.029. */
  meanMolarMassKgMol?:number
  /** Display exaggeration of the limb glow height. Default 3. */
  limbExaggeration?:number
  atmosphereRgb?:ClimateGlobeRgb
  /** Liquid colours, shallow then deep. */
  liquidRgb?:ClimateGlobeRgb
  deepLiquidRgb?:ClimateGlobeRgb
  /** Depth over which the liquid colour goes from shallow to deep, m. Default 2500. */
  liquidDepthM?:number
  /** Colour of the cells without data in scalar modes. */
  noDataRgb?:ClimateGlobeRgb
  /** RGBA background, alpha 0..1. Default transparent. */
  background?:readonly [number,number,number,number]
  /** Reuse this buffer (length width*height*4) instead of allocating. */
  out?:Uint8ClampedArray
}

export interface ClimateGlobeLegend {
  mode:ClimateGlobeMode
  label:string
  unit:string
  /** Colour-scale range in the displayed unit. */
  min:number
  max:number
  ticks:{value:number;text:string}[]
  /** 256 sRGB entries, three bytes each, from low to high. */
  lut:Uint8ClampedArray
}
export interface ClimateGlobeInfo {
  legend:ClimateGlobeLegend|null
  subsolar:{longitudeDeg:number;latitudeDeg:number}
  view:{longitudeDeg:number;latitudeDeg:number;rollDeg:number}
  radiusPx:number
  centerPx:[number,number]
  atmosphere:{opticalDepth:number;heightFraction:number}|null
  vectorScaleMs:{air:number|null;ocean:number|null}
  reliefExaggeration:number
  /** True when the pixel-to-grid projection came from the cache. */
  projectionCached:boolean
}
export interface ClimateGlobeResult {rgba:Uint8ClampedArray;info:ClimateGlobeInfo}

import {RAD,wrapLongitude} from '../core/angles'
import {hillshadeShade} from '../terrain/hillshade'
const clamp=(x:number,a:number,b:number)=>x<a?a:x>b?b:x
const smooth=(a:number,b:number,x:number)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t)}
const lerp=(a:number,b:number,t:number)=>a+(b-a)*t
const rgbOk=(c:readonly number[])=>c.length===3&&c.every(v=>Number.isFinite(v))

/* ---------------------------------------------------------------- palettes */
const STOPS:Record<ClimateGlobePalette,readonly ClimateGlobeRgb[]>={
  inferno:[[0,0,4],[40,11,84],[101,21,110],[159,42,99],[212,72,66],[245,125,21],[250,193,39],[252,255,164]],
  viridis:[[68,1,84],[70,50,127],[54,92,141],[39,127,142],[31,161,135],[74,194,109],[159,218,58],[253,231,37]],
  coolwarm:[[59,76,192],[141,176,254],[221,221,221],[244,154,123],[180,4,38]],
  blues:[[247,251,255],[198,219,239],[133,188,222],[66,146,198],[33,102,172],[8,48,107]],
  gray:[[0,0,0],[255,255,255]],
  terrain:[[26,50,110],[52,110,170],[120,175,200],[86,140,70],[150,160,90],[180,150,110],[160,140,130],[245,245,245]]
}
const lutCache=new Map<string,Uint8ClampedArray>()
function paletteLut(p:ClimateGlobePalette|readonly ClimateGlobeRgb[]){
  const named=typeof p==='string'
  const key=named?p:JSON.stringify(p)
  const hit=lutCache.get(key);if(hit)return hit
  const stops=named?STOPS[p]:p
  if(!stops||stops.length<2||!stops.every(rgbOk))throw RangeError('Invalid climate globe palette')
  const lut=new Uint8ClampedArray(768)
  for(let i=0;i<256;i++){
    const f=i/255*(stops.length-1),k=Math.min(stops.length-2,Math.floor(f)),t=f-k
    for(let c=0;c<3;c++)lut[i*3+c]=lerp(stops[k][c],stops[k+1][c],t)
  }
  if(lutCache.size>16)lutCache.clear()
  lutCache.set(key,lut)
  return lut
}
const defaultPalette:Record<ClimateGlobeMode,ClimateGlobePalette>={
  surface:'gray',temperature:'inferno',airTemperature:'inferno',iceCover:'blues',iceMass:'blues',liquid:'blues',vapor:'blues',
  humidity:'blues',elevation:'terrain',albedo:'gray',insolation:'inferno',cloud:'gray',airSpeed:'viridis',oceanSpeed:'viridis',field:'viridis'
}
const modeText:Record<ClimateGlobeMode,{label:string;unit:string}>={
  surface:{label:'surface',unit:''},temperature:{label:'surface temperature',unit:'K'},airTemperature:{label:'air temperature',unit:'K'},
  iceCover:{label:'ice cover',unit:''},iceMass:{label:'ice mass',unit:'kg/m2'},liquid:{label:'liquid mass',unit:'kg/m2'},
  vapor:{label:'vapor mass',unit:'kg/m2'},humidity:{label:'relative humidity',unit:''},elevation:{label:'elevation',unit:'m'},
  albedo:{label:'albedo',unit:''},insolation:{label:'insolation',unit:'W/m2'},cloud:{label:'cloud cover',unit:''},
  airSpeed:{label:'wind speed',unit:'m/s'},oceanSpeed:{label:'current speed',unit:'m/s'},field:{label:'field',unit:''}
}

/* ---------------------------------------------------------------- tiny bitmap font */
const GLYPH:Record<string,string>={
  '0':'###'+'#.#'+'#.#'+'#.#'+'###','1':'.#.'+'##.'+'.#.'+'.#.'+'###','2':'###'+'..#'+'###'+'#..'+'###',
  '3':'###'+'..#'+'###'+'..#'+'###','4':'#.#'+'#.#'+'###'+'..#'+'..#','5':'###'+'#..'+'###'+'..#'+'###',
  '6':'###'+'#..'+'###'+'#.#'+'###','7':'###'+'..#'+'..#'+'.#.'+'.#.','8':'###'+'#.#'+'###'+'#.#'+'###',
  '9':'###'+'#.#'+'###'+'..#'+'###',
  '.':'...'+'...'+'...'+'...'+'.#.','-':'...'+'...'+'###'+'...'+'...','+':'...'+'.#.'+'###'+'.#.'+'...',
  'e':'###'+'#..'+'###'+'#..'+'###','K':'#.#'+'#.#'+'##.'+'#.#'+'#.#','W':'#.#'+'#.#'+'#.#'+'###'+'#.#','k':'#..'+'#.#'+'##.'+'#.#'+'#.#',
  'g':'###'+'#.#'+'###'+'..#'+'##.','m':'...'+'###'+'###'+'#.#'+'#.#','s':'...'+'###'+'##.'+'..#'+'###','/':'..#'+'..#'+'.#.'+'#..'+'#..',
  '%':'#.#'+'..#'+'.#.'+'#..'+'#.#','C':'###'+'#..'+'#..'+'#..'+'###'
}

function blend(buf:Uint8ClampedArray,o:number,r:number,g:number,b:number,a:number){
  if(a<=0)return
  const da=buf[o+3]/255,oa=a+da*(1-a)
  buf[o]=(a*r+da*(1-a)*buf[o])/oa
  buf[o+1]=(a*g+da*(1-a)*buf[o+1])/oa
  buf[o+2]=(a*b+da*(1-a)*buf[o+2])/oa
  buf[o+3]=oa*255
}
function fillRect(buf:Uint8ClampedArray,W:number,H:number,x0:number,y0:number,w:number,h:number,r:number,g:number,b:number,a:number){
  const xa=Math.max(0,Math.round(x0)),xb=Math.min(W,Math.round(x0+w)),ya=Math.max(0,Math.round(y0)),yb=Math.min(H,Math.round(y0+h))
  for(let y=ya;y<yb;y++)for(let x=xa;x<xb;x++)blend(buf,(y*W+x)*4,r,g,b,a)
}
function textWidth(t:string,k:number){return t.length?t.length*4*k-k:0}
function drawText(buf:Uint8ClampedArray,W:number,H:number,t:string,x:number,y:number,k:number){
  for(let i=0;i<t.length;i++){
    const g=GLYPH[t[i]==='²'?'2':t[i]]
    if(!g)continue
    for(let r=0;r<5;r++)for(let c=0;c<3;c++)if(g[r*3+c]==='#')fillRect(buf,W,H,x+(i*4+c)*k,y+r*k,k,k,255,255,255,1)
  }
}
function formatNumber(v:number){
  if(v===0||!Number.isFinite(v))return Number.isFinite(v)?'0':''
  const a=Math.abs(v)
  if(a>=1e5||a<1e-2){const [m,e]=v.toExponential(1).split('e');return m.replace(/\.0$/,'')+'e'+e.replace('+','')}
  return String(Number(v.toPrecision(3)))
}
function niceTicks(min:number,max:number){
  const range=max-min
  if(!(range>0))return [min]
  const raw=range/4,p=10**Math.floor(Math.log10(raw)),f=raw/p
  const step=(f<1.5?1:f<3?2:f<7?5:10)*p
  const out:number[]=[]
  for(let v=Math.ceil(min/step-1e-9)*step;v<=max+step*1e-9;v+=step)out.push(Number(v.toPrecision(12)))
  return out.length>=2?out:[min,max]
}

function drawLegend(buf:Uint8ClampedArray,W:number,H:number,lg:ClimateGlobeLegend,side:'bottom'|'top'|'left'|'right'){
  const k=Math.max(1,Math.round(Math.min(W,H)/300)),pad=3*k,gh=5*k,gap=2*k,bt=3*k
  const labels=lg.ticks.map(t=>t.text),maxLab=Math.max(...labels.map(t=>textWidth(t,k)),0)
  const unit=lg.unit
  const horizontal=side==='bottom'||side==='top'
  const L=Math.max(24,Math.round(horizontal?Math.min(W,H*1.4)*0.5:H*0.5))
  const panelW=horizontal?L+2*(pad+maxLab/2):pad+maxLab+gap+bt+pad+Math.max(0,textWidth(unit,k)-maxLab-gap-bt)
  const panelH=horizontal?pad+gh+gap+bt+gap+gh+pad:pad+gh+gap+L+pad+gh
  const m=3*k
  if(panelW+2*m>W||panelH+2*m>H)return
  const px=side==='left'?m:side==='right'?W-m-panelW:(W-panelW)/2
  const py=side==='top'?m:side==='bottom'?H-m-panelH:(H-panelH)/2
  fillRect(buf,W,H,px,py,panelW,panelH,0,0,0,0.55)
  drawText(buf,W,H,unit,px+pad,py+pad,k)
  const span=lg.max-lg.min
  const tOf=(v:number)=>span>0?clamp((v-lg.min)/span,0,1):0.5
  if(horizontal){
    const bx=px+(panelW-L)/2,by=py+pad+gh+gap
    for(let x=0;x<L;x++){const i=Math.round(x/(L-1)*255)*3;fillRect(buf,W,H,bx+x,by,1,bt,lg.lut[i],lg.lut[i+1],lg.lut[i+2],1)}
    for(const t of lg.ticks){
      const x=bx+tOf(t.value)*(L-1)
      fillRect(buf,W,H,x,by+bt,k,gap,255,255,255,1)
      drawText(buf,W,H,t.text,Math.round(x-textWidth(t.text,k)/2),by+bt+gap,k)
    }
  }else{
    const bx=side==='right'?px+panelW-pad-bt:px+pad+maxLab+gap,by=py+pad+gh+gap
    for(let y=0;y<L;y++){const i=Math.round((1-y/(L-1))*255)*3;fillRect(buf,W,H,bx,by+y,bt,1,lg.lut[i],lg.lut[i+1],lg.lut[i+2],1)}
    for(const t of lg.ticks){
      const y=by+(1-tOf(t.value))*(L-1)
      const lx=side==='right'?bx-gap-textWidth(t.text,k):bx-textWidth(t.text,k)-gap
      fillRect(buf,W,H,side==='right'?bx-gap:bx+bt,y,gap,k,255,255,255,1)
      drawText(buf,W,H,t.text,Math.round(side==='right'?lx:bx+bt+gap),Math.round(y-gh/2),k)
    }
  }
}

/* ---------------------------------------------------------------- view geometry cache */
/**
 * Everything the pixel pass needs that depends only on the view and the grid size, never on the state:
 * the pixels that can be touched (the disc, its one-pixel rim and the limb-glow band), their disc
 * coverage, surface normal, limb direction and the four bilinear cell offsets and fractions. Values are
 * stored exactly as the direct computation would give them (longitude and latitude fractions go through
 * float32 as before), so cached and uncached frames are bit-identical.
 */
interface ViewGeometry {
  key:string;disc:string;bytes:number;m:number
  pix:Int32Array;rho:Float64Array;ux:Float64Array;uy:Float64Array;nx:Float64Array;ny:Float64Array;zg:Float64Array;cov:Float64Array
  b00:Int32Array;b10:Int32Array;b01:Int32Array;b11:Int32Array;fu:Float64Array;fv:Float64Array
  /** exp(-tau/max(zg,0.1)) of the disc pixels for transTau. */
  trans:Float64Array;transTau:number
}
const geometries:ViewGeometry[]=[]
const GEOMETRY_BYTES_PER_PIXEL=4+8*9+4*4+8*2
/** Upper bound of the retained view geometry in bytes; a single larger view is built, used and dropped. */
const GEOMETRY_BUDGET_BYTES=96*1024*1024
function viewGeometry(W:number,H:number,cx:number,cy:number,R:number,lon0:number,lat0:number,roll:number,gw:number,gh:number){
  const key=[W,H,cx,cy,R,lon0,lat0,roll,gw,gh].join('|')
  const at=geometries.findIndex(p=>p.key===key)
  if(at>=0){const p=geometries[at];if(at>0){geometries.splice(at,1);geometries.unshift(p)};return {geo:p,cached:true}}
  const sl=Math.sin(lon0*RAD),cl=Math.cos(lon0*RAD),sp=Math.sin(lat0*RAD),cp=Math.cos(lat0*RAD),cr=Math.cos(roll*RAD),sr=Math.sin(roll*RAD)
  // Rotation changes only grid lookups. Recycle normals and transmission
  // without retaining another full-screen buffer per camera position.
  const disc=[W,H,cx,cy,R,roll].join('|')
  const slot=geometries.findIndex(p=>p.disc===disc)
  if(slot>=0){
    const geo=geometries.splice(slot,1)[0]
    geo.key=key
    mapDisc(geo,gw,gh,sl,cl,sp,cp)
    geometries.unshift(geo)
    return {geo,cached:false}
  }
  const glowLo=1-0.5/R
  const active=new Uint8Array(W*H)
  let m=0
  for(let py=0;py<H;py++){
    const y=(cy-(py+.5))/R
    for(let px=0;px<W;px++){
      const x=(px+.5-cx)/R
      const xg=x*cr+y*sr,yg=-x*sr+y*cr
      const rho=Math.hypot(xg,yg)
      if(clamp(R-rho*R+0.5,0,1)>0||(rho>=glowLo&&rho<=1.1)){active[py*W+px]=1;m++}
    }
  }
  const geo:ViewGeometry={key,disc,bytes:m*GEOMETRY_BYTES_PER_PIXEL,m,pix:new Int32Array(m),rho:new Float64Array(m),ux:new Float64Array(m),uy:new Float64Array(m),
    nx:new Float64Array(m),ny:new Float64Array(m),zg:new Float64Array(m),cov:new Float64Array(m),
    b00:new Int32Array(m),b10:new Int32Array(m),b01:new Int32Array(m),b11:new Int32Array(m),fu:new Float64Array(m),fv:new Float64Array(m),
    trans:new Float64Array(m),transTau:NaN}
  let n=0
  for(let py=0;py<H;py++){
    const y=(cy-(py+.5))/R
    for(let px=0;px<W;px++){
      if(!active[py*W+px])continue
      const x=(px+.5-cx)/R
      const xg=x*cr+y*sr,yg=-x*sr+y*cr
      const rho=Math.hypot(xg,yg),cov=clamp(R-rho*R+0.5,0,1)
      geo.pix[n]=py*W+px;geo.rho[n]=rho;geo.cov[n]=cov
      geo.ux[n]=rho>0?xg/rho:0;geo.uy[n]=rho>0?yg/rho:0
      if(cov>0){
        const rc=rho>1?1:rho,zg=Math.sqrt(Math.max(0,1-rc*rc))
        geo.nx[n]=rho>1?xg/rho:xg;geo.ny[n]=rho>1?yg/rho:yg;geo.zg[n]=zg
      }
      n++
    }
  }
  mapDisc(geo,gw,gh,sl,cl,sp,cp)
  if(geo.bytes<=GEOMETRY_BUDGET_BYTES){
    geometries.unshift(geo)
    let total=0,keep=0
    for(;keep<geometries.length&&keep<3;keep++){total+=geometries[keep].bytes;if(total>GEOMETRY_BUDGET_BYTES&&keep>0)break}
    geometries.length=keep
  }
  return {geo,cached:false}
}

function mapDisc(geo:ViewGeometry,gw:number,gh:number,sl:number,cl:number,sp:number,cp:number){
  for(let n=0;n<geo.m;n++){
    if(geo.cov[n]<=0)continue
    const pxg=geo.nx[n],pyg=geo.ny[n]
    const pz=Math.sqrt(Math.max(0,1-pxg*pxg-pyg*pyg))
    const X=-pxg*sl-pyg*sp*cl+pz*cp*cl,Y=pxg*cl-pyg*sp*sl+pz*cp*sl,Z=pyg*cp+pz*sp
    const s=Math.fround((Math.atan2(Y,X)/Math.PI+1)/2),t=Math.fround((1-Z)/2)
    const gu=s*gw-.5,gv=t*gh-.5
    const i0f=Math.floor(gu),fu=gu-i0f,j0f=Math.floor(gv),fv=gv-j0f
    const i0=((i0f%gw)+gw)%gw,i1=(i0+1)%gw
    const j0=clamp(j0f,0,gh-1),j1=clamp(j0f+1,0,gh-1)
    geo.b00[n]=(j0*gw+i0)*NC;geo.b10[n]=(j0*gw+i1)*NC;geo.b01[n]=(j1*gw+i0)*NC;geo.b11[n]=(j1*gw+i1)*NC
    geo.fu[n]=fu;geo.fv[n]=fv
  }
}

/* ---------------------------------------------------------------- grid tables */
interface Tables {sinL:Float64Array;cosL:Float64Array;sinP:Float64Array;cosP:Float64Array}
const tableCache=new Map<string,Tables>()
function tables(w:number,h:number){
  const key=w+'x'+h,hit=tableCache.get(key);if(hit)return hit
  const sinL=new Float64Array(w),cosL=new Float64Array(w),sinP=new Float64Array(h),cosP=new Float64Array(h)
  for(let i=0;i<w;i++){const l=(360*(i+.5)/w-180)*RAD;sinL[i]=Math.sin(l);cosL[i]=Math.cos(l)}
  for(let j=0;j<h;j++){const s=1-2*(j+.5)/h;sinP[j]=s;cosP[j]=Math.sqrt(1-s*s)}
  if(tableCache.size>8)tableCache.clear()
  const t={sinL,cosL,sinP,cosP}
  tableCache.set(key,t)
  return t
}

/* ---------------------------------------------------------------- cell planes */
const acc=new Float64Array(14)
const NC=14 // 0-2 land rgb, 3-5 liquid rgb (linear), 6 liquid mask, 7 ice cover, 8 cloud, 9 relief term, 10-12 emission, 13 ice brightness
const LAND_TINT:readonly ClimateGlobeRgb[]=[[74,98,52],[110,120,64],[158,140,92],[140,122,104],[206,204,198]]
const lum=(r:number,g:number,b:number)=>.2126*r+.7152*g+.0722*b
function landTint(t:number,sat:number,out:number[]){
  const f=clamp(t,0,1)*(LAND_TINT.length-1),k=Math.min(LAND_TINT.length-2,Math.floor(f)),u=f-k
  let r=0,g=0,b=0
  r=lerp(LAND_TINT[k][0],LAND_TINT[k+1][0],u)/255;g=lerp(LAND_TINT[k][1],LAND_TINT[k+1][1],u)/255;b=lerp(LAND_TINT[k][2],LAND_TINT[k+1][2],u)/255
  r*=r;g*=g;b*=b
  const l=lum(r,g,b)||1
  r=lerp(l,r,sat)/l;g=lerp(l,g,sat)/l;b=lerp(l,b,sat)/l
  out[0]=r;out[1]=g;out[2]=b
}
function quantile(values:Float32Array|Float64Array,q:number){
  if(!values.length)return NaN
  const step=Math.max(1,Math.floor(values.length/65536)),m:number[]=[]
  for(let i=0;i<values.length;i+=step)if(Number.isFinite(values[i]))m.push(values[i])
  if(!m.length)return NaN
  const a=Float64Array.from(m).sort()
  return a[Math.min(a.length-1,Math.floor(q*(a.length-1)+.5))]
}
function checkField(name:string,f:ArrayLike<number>|undefined,n:number){
  if(f&&f.length!==n)throw RangeError(`${name} must have one value per world column`)
}

interface PaintContext {
  geo:ViewGeometry;surface:boolean;useAtm:boolean;limbH:number;sx:number;sy:number;sz:number;G0:number;scat:number[];warm:number[];exp1:number;expS:number
  planes:Float32Array;range:[number,number]|null;lut:Uint8ClampedArray|null;noLin:number[];shadeK:number;coast:boolean;glint:boolean;cloudGain:number;cloudTone:number
  ambient:number;exposure:number;hx:number;hy:number;hz:number;hl:number;out:Uint8ClampedArray;bg:readonly number[];bgA:number;glowLo:number
}
/** Pixel pass over the cached view geometry. A function of its own so the engine compiles this hot loop independently of the setup code. */
function paintPixels(c:PaintContext){
  const {geo,surface,useAtm,limbH,sx,sy,sz,G0,scat,warm,exp1,expS,planes,range,lut,noLin,shadeK,coast,glint,cloudGain,cloudTone,ambient,exposure,hx,hy,hz,hl,out,bg,bgA,glowLo}=c
  const sRGB=(x:number)=>Math.sqrt(x<0?0:x>1?1:x)*255
  const gm=geo.m,gpix=geo.pix,grho=geo.rho,gux=geo.ux,guy=geo.uy,gnx=geo.nx,gny=geo.ny,gzg=geo.zg,gcov=geo.cov
  const gb00=geo.b00,gb10=geo.b10,gb01=geo.b01,gb11=geo.b11,gfu=geo.fu,gfv=geo.fv,gtrans=geo.trans
  for(let q=0;q<gm;q++){
    const o=gpix[q]*4
    const rho=grho[q],cov=gcov[q]
    let r=0,g=0,b=0,a=0
    /* limb glow (behind the disc) */
    let hr=0,hg=0,hb=0,ha=0
    if(useAtm&&rho>=glowLo&&rho<1+limbH){
      const s=(Math.max(rho,1)-1)/limbH,ux=gux[q],uy=guy[q]
      const fl=ux*sx+uy*sy
      const sun=0.03+0.97*smooth(-0.35,0.5,fl)
      const w=Math.exp(-4*s)*(1-s*s)
      ha=G0*w*sun
      const wm=Math.exp(-(((fl-0.02)/0.12)**2))*0.6
      hr=lerp(scat[0],warm[0],wm);hg=lerp(scat[1],warm[1],wm);hb=lerp(scat[2],warm[2],wm)
      ha*=exp1
    }
    if(cov>0){
      const zg=gzg[q],nx=gnx[q],ny=gny[q]
      const flat=nx*sx+ny*sy+zg*sz
      /* bilinear sample of the cell planes */
      const fu=gfu[q],fv=gfv[q]
      const w00=(1-fu)*(1-fv),w10=fu*(1-fv),w01=(1-fu)*fv,w11=fu*fv
      const b00=gb00[q],b10=gb10[q],b01=gb01[q],b11=gb11[q]
      if(!surface){
        const mask=planes[b00+6]*w00+planes[b10+6]*w10+planes[b01+6]*w01+planes[b11+6]*w11
        let v=planes[b00]*w00+planes[b10]*w10+planes[b01]*w01+planes[b11]*w11
        if(!Number.isFinite(v))v=planes[fu<.5?(fv<.5?b00:b01):(fv<.5?b10:b11)]
        const rel=planes[b00+9]*w00+planes[b10+9]*w10+planes[b01+9]*w01+planes[b11+9]*w11
        const wl=smooth(0.3,0.7,mask)
        let cr0:number,cg0:number,cb0:number
        if(Number.isFinite(v)){
          const u=clamp((v-range![0])/(range![1]-range![0]),0,1),li=Math.round(u*255)*3
          cr0=lut![li]/255;cg0=lut![li+1]/255;cb0=lut![li+2]/255
        }else{cr0=noLin[0];cg0=noLin[1];cb0=noLin[2]}
        const lam=clamp(flat+rel*(1-wl),0,1)*smooth(-0.04,0.12,flat)
        const f=(1-shadeK)+shadeK*(0.28+0.72*lam)*exposure
        let e=1
        if(coast)e=1-0.5*(1-smooth(0,0.1,Math.abs(mask-0.5)))
        r=cr0*f*e*255;g=cg0*f*e*255;b=cb0*f*e*255;a=1
      }else{
        for(let c=0;c<NC;c++)acc[c]=planes[b00+c]*w00+planes[b10+c]*w10+planes[b01+c]*w01+planes[b11+c]*w11
        const mask=acc[6]
        const wl=smooth(0.3,0.7,mask)
        let br=lerp(acc[0],acc[3],wl),bgc=lerp(acc[1],acc[4],wl),bb=lerp(acc[2],acc[5],wl)
        const ia=smooth(0.05,0.85,acc[7])
        if(ia>0){const ib=acc[13];br=lerp(br,0.93*ib,ia);bgc=lerp(bgc,0.97*ib,ia);bb=lerp(bb,ib,ia)}
        const lam=clamp(flat+acc[9]*(1-wl),0,1)*smooth(-0.04,0.12,flat)
        const dif=(ambient+(1-ambient)*lam)*exposure
        let cr1=br*dif+acc[10],cg1=bgc*dif+acc[11],cb1=bb*dif+acc[12]
        if(glint&&wl>0.5&&ia<0.5&&flat>0){
          const nh=(nx*hx+ny*hy+zg*hz)/hl
          if(nh>0){const sp=nh**150*0.9*wl*(1-ia)*exposure;cr1+=sp;cg1+=sp*0.97;cb1+=sp*0.9}
        }
        const ca=acc[8]*cloudGain
        if(ca>0){
          const cl=(ambient+(1-ambient)*clamp((flat+0.08)/1.08,0,1))*cloudTone*exposure
          cr1=lerp(cr1,cl,ca);cg1=lerp(cg1,cl,ca);cb1=lerp(cb1,cl,ca)
        }
        if(useAtm){
          const trans=gtrans[q]
          const sun=0.03+0.97*smooth(-0.25,0.45,flat),wm=Math.exp(-(((flat-0.02)/0.12)**2))*0.6
          const sc=(1-trans)*sun*expS
          cr1=cr1*trans+lerp(scat[0],warm[0],wm)*sc
          cg1=cg1*trans+lerp(scat[1],warm[1],wm)*sc
          cb1=cb1*trans+lerp(scat[2],warm[2],wm)*sc
        }
        r=sRGB(cr1);g=sRGB(cg1);b=sRGB(cb1);a=1
      }
    }
    /* composite disc over glow over background */
    let fa:number,fr:number,fg:number,fb:number
    if(a>0){
      const ea=cov*a
      if(ha>0){
        const ra=ea+ha*(1-ea)
        fr=(ea*r+ha*(1-ea)*sRGB(hr))/ra;fg=(ea*g+ha*(1-ea)*sRGB(hg))/ra;fb=(ea*b+ha*(1-ea)*sRGB(hb))/ra;fa=ra
      }else{fr=r;fg=g;fb=b;fa=ea}
    }else if(ha>0){fr=sRGB(hr);fg=sRGB(hg);fb=sRGB(hb);fa=ha}
    else{fr=bg[0];fg=bg[1];fb=bg[2];fa=0}
    if(bgA>0&&fa<1){
      const oa=fa+bgA*(1-fa)
      out[o]=(fa*fr+bgA*(1-fa)*bg[0])/oa;out[o+1]=(fa*fg+bgA*(1-fa)*bg[1])/oa;out[o+2]=(fa*fb+bgA*(1-fa)*bg[2])/oa;out[o+3]=oa*255
    }else{out[o]=fr;out[o+1]=fg;out[o+2]=fb;out[o+3]=fa*255}
  }

}

/* ---------------------------------------------------------------- main */
export function renderClimateGlobe(world:ClimateWorld,state:ClimateState,options:ClimateGlobeOptions):Uint8ClampedArray{
  return renderClimateGlobeDetailed(world,state,options).rgba
}

export function renderClimateGlobeDetailed(world:ClimateWorld,state:ClimateState,options:ClimateGlobeOptions):ClimateGlobeResult{
  const W=options.width,H=options.height
  if(!Number.isInteger(W)||!Number.isInteger(H)||W<1||H<1||W>16384||H>16384)throw RangeError('Invalid climate globe size')
  const gw=world.width,gh=world.height,n=gw*gh,p=world.planet
  if(!Number.isInteger(gw)||!Number.isInteger(gh)||gw<2||gh<2||world.columns.length!==n||state.columns.length!==n)
    throw RangeError('Invalid climate world or state')
  const mode=options.mode??'surface',surface=mode==='surface'
  const {airEastMs,airNorthMs,oceanEastMs,oceanNorthMs,cloud:cloudField}=options
  checkField('airEastMs',airEastMs,n);checkField('airNorthMs',airNorthMs,n);checkField('oceanEastMs',oceanEastMs,n)
  checkField('oceanNorthMs',oceanNorthMs,n);checkField('cloud',cloudField,n);checkField('field',options.field,n)
  if(!airEastMs!==!airNorthMs||!oceanEastMs!==!oceanNorthMs)throw RangeError('Vector fields come in east and north pairs')
  const vectors=options.vectors??'none'
  if((vectors==='air'||vectors==='both')&&!airEastMs)throw RangeError('Air vectors need airEastMs and airNorthMs')
  if((vectors==='ocean'||vectors==='both')&&!oceanEastMs)throw RangeError('Ocean vectors need oceanEastMs and oceanNorthMs')
  if(mode==='airSpeed'&&!airEastMs)throw RangeError('airSpeed needs airEastMs and airNorthMs')
  if(mode==='oceanSpeed'&&!oceanEastMs)throw RangeError('oceanSpeed needs oceanEastMs and oceanNorthMs')
  if(mode==='field'&&!options.field)throw RangeError('Mode field needs options.field')
  const ambient=clamp(options.ambient??0.035,0,1),exposure=options.exposure??1
  if(!Number.isFinite(exposure)||exposure<0)throw RangeError('Invalid exposure')
  const seaLevel=options.seaLevelM??0,depthScale=options.liquidDepthM??2500
  if(!(depthScale>0)||!Number.isFinite(seaLevel))throw RangeError('Invalid liquid datum')

  /* view and sun */
  const lon0=options.longitudeDeg??0,lat0=options.latitudeDeg??0,roll=options.rollDeg??0
  if(![lon0,lat0,roll].every(Number.isFinite)||Math.abs(lat0)>90)throw RangeError('Invalid view')
  const frac=clamp(options.radiusFraction??0.9,0.05,1)
  const R=frac*Math.min(W,H)/2,cx=W/2,cy=H/2
  let sunLon:number,sunLat:number
  if(options.sunLongitudeDeg!==undefined||options.sunLatitudeDeg!==undefined){
    sunLon=options.sunLongitudeDeg??0;sunLat=options.sunLatitudeDeg??0
  }else{
    const lambda=solarLongitudeAt((state.timeS/p.yearS)%1,p.orbit)
    sunLat=Math.asin(Math.sin(lambda)*Math.sin(p.orbit.obliquityDeg*RAD))/RAD
    const turn=p.solarDayS?(state.timeS/p.solarDayS)%1:0
    sunLon=p.initialLongitudeDeg-360*turn
    sunLon=wrapLongitude(sunLon)
  }
  if(!Number.isFinite(sunLon)||!Number.isFinite(sunLat))throw RangeError('Invalid sun direction')
  const Sx=Math.cos(sunLat*RAD)*Math.cos(sunLon*RAD),Sy=Math.cos(sunLat*RAD)*Math.sin(sunLon*RAD),Sz=Math.sin(sunLat*RAD)
  const sl0=Math.sin(lon0*RAD),cl0=Math.cos(lon0*RAD),sp0=Math.sin(lat0*RAD),cp0=Math.cos(lat0*RAD)
  const xv=[-sl0,cl0,0],yv=[-sp0*cl0,-sp0*sl0,cp0],zv=[cp0*cl0,cp0*sl0,sp0]
  const sx=Sx*xv[0]+Sy*xv[1]+Sz*xv[2],sy=Sx*yv[0]+Sy*yv[1]+Sz*yv[2],sz=Sx*zv[0]+Sy*zv[1]+Sz*zv[2]
  const cr=Math.cos(roll*RAD),sr=Math.sin(roll*RAD)

  /* atmosphere implied by the planet data */
  const useAtm=(options.atmosphere??surface)&&p.pressurePa>0&&p.gravity>0
  let tau=0,limbH=0
  if(useAtm){
    const mass=p.pressurePa/p.gravity
    let sw=0
    try{sw=bulkProperties(p.gases).sw}catch{sw=0}
    tau=(options.scatteringM2kg??1e-5)*mass+sw*mass+Math.max(0,p.hazeDepth)
    let tMean=0
    for(let i=0;i<n;i++)tMean+=state.columns[i].airK
    tMean/=n
    const H0=8.314462618*tMean/((options.meanMolarMassKgMol??0.029)*p.gravity)
    limbH=clamp((options.limbExaggeration??3)*4*H0/p.radiusM,0.004,Math.min(0.1,1/frac-1))
    tau=Math.max(0,tau)
    if(!Number.isFinite(tau)||!Number.isFinite(limbH))throw RangeError('Invalid atmosphere')
  }
  const atmCol=(options.atmosphereRgb??[102,158,255]).map(v=>(v/255)**2)
  if(!rgbOk(atmCol))throw RangeError('Invalid atmosphere colour')

  /* per-cell raw fields */
  const tb=tables(gw,gh),cols=world.columns,st=state.columns
  const water=new Uint8Array(n),iceC=new Float32Array(n),cloud=new Float32Array(n)
  const useCloud=(options.clouds??(surface&&p.pressurePa>0))||mode==='cloud'
  for(let i=0;i<n;i++){
    const c=cols[i],q=st[i],v=c.volatile
    water[i]=c.ocean&&v&&q.liquid>0?1:0
    iceC[i]=v?clamp(q.ice/v.coverKgM2,0,1):0
    if(cloudField){cloud[i]=useCloud?clamp(cloudField[i],0,1):0}
    else if(useCloud&&v&&p.pressurePa>0&&p.cloudOpacity>0){
      const ps=v.referencePa*Math.exp(clamp(v.vaporizationJkg/v.gasConstant*(1/v.referenceK-1/q.airK),-700,700))
      const rh=q.vapor/(ps/p.gravity)
      cloud[i]=smooth(0.55,1.05,rh)
    }
  }
  /* relief: slopes by central differences on the equal-area grid, then the sun term per cell */
  const delta=new Float32Array(n),rows=gh
  const slopeE=new Float32Array(n),slopeN=new Float32Array(n)
  let sum2=0,cnt=0
  for(let j=0;j<gh;j++){
    const cosP=Math.max(tb.cosP[j],0.03),dxCell=p.radiusM*cosP*2*Math.PI/gw,dyCell=p.radiusM*2/(rows*Math.max(tb.cosP[j],0.03))
    const ja=Math.max(0,j-1),jb=Math.min(rows-1,j+1)
    for(let i=0;i<gw;i++){
      const k=j*gw+i
      const e=(cols[j*gw+(i+1)%gw].elevationM-cols[j*gw+(i+gw-1)%gw].elevationM)/(2*dxCell)
      const nn=(cols[ja*gw+i].elevationM-cols[jb*gw+i].elevationM)/((jb-ja)*dyCell)
      slopeE[k]=e;slopeN[k]=nn
      if(!water[k]&&Number.isFinite(e)&&Number.isFinite(nn)){sum2+=e*e+nn*nn;cnt++}
    }
  }
  const rms=cnt?Math.sqrt(sum2/cnt):0
  const exag=options.reliefExaggeration===undefined||options.reliefExaggeration==='auto'?(rms>0?clamp(0.4/rms,1,60):1):options.reliefExaggeration
  if(!Number.isFinite(exag)||exag<0)throw RangeError('Invalid relief exaggeration')
  for(let j=0;j<gh;j++)for(let i=0;i<gw;i++){
    const k=j*gw+i,sl=tb.sinL[i],cl=tb.cosL[i],sp=tb.sinP[j],cp=tb.cosP[j]
    const se=-Sx*sl+Sy*cl,sn=-sp*(Sx*cl+Sy*sl)+cp*Sz,su=cp*(Sx*cl+Sy*sl)+sp*Sz
    const a=exag*slopeE[k],b=exag*slopeN[k]
    const m=Math.hypot(a,b),sc=m>3?3/m:1
    delta[k]=hillshadeShade(a*sc,b*sc,se,sn,su,-1,1)-su
  }

  /* planes */
  const planes=new Float32Array(n*NC)
  let range:[number,number]|null=null,lut:Uint8ClampedArray|null=null,legend:ClimateGlobeLegend|null=null
  const noData=(options.noDataRgb??[70,70,78])
  if(surface){
    const sat=p.pressurePa>0?1:0.15
    const land=new Float32Array(n)
    let zl=Infinity,zh=-Infinity
    {
      const z=new Float64Array(n);for(let i=0;i<n;i++)z[i]=water[i]?NaN:cols[i].elevationM
      zl=quantile(z,0.02);zh=quantile(z,0.98)
    }
    const span=zh-zl
    for(let i=0;i<n;i++)land[i]=span>0?(cols[i].elevationM-zl)/span:0.5
    const shallow=(options.liquidRgb??[56,142,160]).map(v=>(v/255)**2),deep=(options.deepLiquidRgb??[8,38,82]).map(v=>(v/255)**2)
    if(!rgbOk(shallow)||!rgbOk(deep))throw RangeError('Invalid liquid colour')
    const tint=[0,0,0]
    for(let i=0;i<n;i++){
      const c=cols[i],q=st[i],o=i*NC
      landTint(land[i],sat,tint)
      for(let k=0;k<3;k++)planes[o+k]=tint[k]*c.albedo
      const d=Math.max(0,seaLevel-c.elevationM),u=1-Math.exp(-d/depthScale)
      for(let k=0;k<3;k++)planes[o+3+k]=lerp(shallow[k],deep[k],u)
      planes[o+6]=water[i];planes[o+7]=iceC[i];planes[o+8]=cloud[i];planes[o+9]=delta[i]
      planes[o+13]=c.volatile?c.volatile.iceAlbedo:0
      const g=clamp((q.temperatureK[0]-700)/900,0,1)
      if(g>0){
        const I=1.6*g**1.5
        planes[o+10]=I;planes[o+11]=I*(0.12+0.7*g);planes[o+12]=I*(0.02+0.55*g*g)
      }
    }
  }else{
    const val=new Float64Array(n)
    for(let i=0;i<n;i++){
      const c=cols[i],q=st[i],v=c.volatile
      let x:number
      switch(mode){
        case 'temperature':x=q.temperatureK[0];break
        case 'airTemperature':x=q.airK;break
        case 'iceCover':x=iceC[i];break
        case 'iceMass':x=q.ice;break
        case 'liquid':x=q.liquid;break
        case 'vapor':x=q.vapor;break
        case 'humidity':{
          if(!v||!(p.pressurePa>0)){x=NaN;break}
          const ps=v.referencePa*Math.exp(clamp(v.vaporizationJkg/v.gasConstant*(1/v.referenceK-1/q.airK),-700,700))
          x=q.vapor/(ps/p.gravity);break
        }
        case 'elevation':x=c.elevationM;break
        case 'albedo':x=c.albedo;break
        case 'insolation':{
          const g=climateCoordinatesFast(gw,gh,i);x=climateSun(p,g.lat,g.lon,state.timeS);break
        }
        case 'cloud':x=cloud[i];break
        case 'airSpeed':x=Math.hypot(airEastMs![i],airNorthMs![i]);break
        case 'oceanSpeed':x=water[i]?Math.hypot(oceanEastMs![i],oceanNorthMs![i]):NaN;break
        default:x=options.field![i]
      }
      val[i]=x
    }
    let lo=Infinity,hi=-Infinity
    if(options.range){
      if(!(options.range[1]>options.range[0])||!Number.isFinite(options.range[0])||!Number.isFinite(options.range[1]))throw RangeError('Invalid range')
      lo=options.range[0];hi=options.range[1]
    }else{
      for(let i=0;i<n;i++){const x=val[i];if(Number.isFinite(x)){if(x<lo)lo=x;if(x>hi)hi=x}}
      if(!(hi>=lo)){lo=0;hi=1}
      if(hi===lo){lo-=0.5;hi+=0.5}
    }
    range=[lo,hi]
    lut=paletteLut(options.palette??defaultPalette[mode])
    for(let i=0;i<n;i++){const o=i*NC;planes[o]=val[i];planes[o+6]=water[i];planes[o+9]=delta[i]}
  }

  /* legend description */
  const tempC=options.temperatureUnit==='C'&&(mode==='temperature'||mode==='airTemperature')
  if(range&&lut){
    const off=tempC?273.15:0,text=mode==='field'?{label:options.fieldLabel??'field',unit:options.fieldUnit??''}:modeText[mode]
    const lo=range[0]-off,hi=range[1]-off
    legend={mode,label:text.label,unit:tempC?'C':text.unit,min:lo,max:hi,
      ticks:niceTicks(lo,hi).map(value=>({value,text:formatNumber(value)})),lut}
  }

  /* pixel pass */
  const out=options.out??new Uint8ClampedArray(W*H*4)
  if(out.length!==W*H*4)throw RangeError('out must have width*height*4 bytes')
  const {geo,cached}=viewGeometry(W,H,cx,cy,R,lon0,lat0,roll,gw,gh)
  const bg=options.background??[0,0,0,0]
  if(bg.length!==4||!bg.every(Number.isFinite))throw RangeError('Invalid background')
  const bgA=clamp(bg[3],0,1)
  const shadeK=clamp(options.shading??0.5,0,1),coast=options.coastlines??!surface
  const glint=options.glint??surface,cloudGain=clamp(options.cloudGain??0.9,0,1)
  const noLin=noData.map(v=>v/255)
  const hx=sx,hy=sy,hz=sz+1,hl=Math.hypot(hx,hy,hz)||1
  const warm=[1,0.42,0.16]
  const G0=1-Math.exp(-tau*10)
  const tauMix=clamp(tau/3,0,1)
  const scat=[lerp(atmCol[0],0.9,tauMix*0.6),lerp(atmCol[1],0.85,tauMix*0.6),lerp(atmCol[2],0.8,tauMix*0.6)]
  const cloudTone=0.35+0.65*clamp(p.cloudAlbedo,0,1)
  const gm=geo.m,gcov=geo.cov,gzg=geo.zg
  if(useAtm&&geo.transTau!==tau){
    for(let q=0;q<gm;q++)if(gcov[q]>0)geo.trans[q]=Math.exp(-tau/Math.max(gzg[q],0.1))
    geo.transTau=tau
  }
  const glowLo=1-0.5/R
  const exp1=exposure>1?1:exposure,expS=Math.min(exposure,1)
  /* pixels outside the disc and glow band all hold the same colour */
  {
    const px4=new Uint8ClampedArray(4),fa=0,fr=bg[0],fg=bg[1],fb=bg[2]
    if(bgA>0&&fa<1){
      const oa=fa+bgA*(1-fa)
      px4[0]=(fa*fr+bgA*(1-fa)*bg[0])/oa;px4[1]=(fa*fg+bgA*(1-fa)*bg[1])/oa;px4[2]=(fa*fb+bgA*(1-fa)*bg[2])/oa;px4[3]=oa*255
    }else{px4[0]=fr;px4[1]=fg;px4[2]=fb;px4[3]=fa*255}
    const total=W*H*4
    out.set(px4,0)
    for(let len=4;len<total;len*=2)out.copyWithin(len,0,Math.min(len,total-len))
  }

  paintPixels({geo,surface,useAtm,limbH,sx,sy,sz,G0,scat,warm,exp1,expS,planes,range,lut,noLin,shadeK,coast,glint,cloudGain,cloudTone,ambient,exposure,hx,hy,hz,hl,out,bg,bgA,glowLo})

  /* vectors */
  const scale:{air:number|null;ocean:number|null}={air:null,ocean:null}
  if(vectors!=='none'){
    const sp=Math.max(6,options.vectorSpacingPx??Math.round(R/9)),maxLen=sp*0.9
    const lw=Math.max(0.6,R/260)
    const user=options.vectorScaleMs
    const pick=(e:Float64Array,nn:Float64Array,onlyWater:boolean,u:number|undefined)=>{
      if(u!==undefined){if(!(u>0))throw RangeError('Invalid vectorScaleMs');return u}
      const s=new Float64Array(n);let m=0
      for(let i=0;i<n;i++)if(!onlyWater||water[i])s[m++]=Math.hypot(e[i],nn[i])
      return quantile(s.subarray(0,m),0.95)||0
    }
    const uAir=typeof user==='number'?user:user?.air,uOcean=typeof user==='number'?user:user?.ocean
    const layers:{e:Float64Array;n:Float64Array;ocean:boolean;scale:number;rgb:ClimateGlobeRgb}[]=[]
    if(airEastMs&&(vectors==='air'||vectors==='both')){scale.air=pick(airEastMs,airNorthMs!,false,uAir);layers.push({e:airEastMs,n:airNorthMs!,ocean:false,scale:scale.air,rgb:options.airVectorRgb??[255,255,255]})}
    if(oceanEastMs&&(vectors==='ocean'||vectors==='both')){scale.ocean=pick(oceanEastMs,oceanNorthMs!,true,uOcean);layers.push({e:oceanEastMs,n:oceanNorthMs!,ocean:true,scale:scale.ocean,rgb:options.oceanVectorRgb??[90,235,255]})}
    for(const L of layers){
      if(!(L.scale>0))continue
      const reach=Math.ceil(R/sp)
      for(let rowI=-reach;rowI<=reach;rowI++){
        const gy=cy+rowI*sp
        for(let colI=-reach;colI<=reach;colI++){
          const gx0=cx+colI*sp+(rowI&1?sp/2:0)
          const x=(gx0-cx)/R,y=(cy-gy)/R
          const xg=x*cr+y*sr,yg=-x*sr+y*cr,rho2=xg*xg+yg*yg
          if(rho2>0.92)continue
          const zg=Math.sqrt(1-rho2)
          const X=xg*xv[0]+yg*yv[0]+zg*zv[0],Y=xg*xv[1]+yg*yv[1]+zg*zv[1],Z=xg*xv[2]+yg*yv[2]+zg*zv[2]
          const lon=Math.atan2(Y,X),sinPhi=clamp(Z,-1,1),cosPhi=Math.sqrt(1-sinPhi*sinPhi)
          const ci=clamp(Math.floor((lon/Math.PI+1)/2*gw),0,gw-1),cj=clamp(Math.floor((1-sinPhi)/2*gh),0,gh-1),ck=cj*gw+ci
          if(L.ocean&&!water[ck])continue
          const e=L.e[ck],nn=L.n[ck]
          if(!Number.isFinite(e)||!Number.isFinite(nn))continue
          const sl=Math.sin(lon),cl=Math.cos(lon)
          const eg=[-sl,cl,0],ng=[-sinPhi*cl,-sinPhi*sl,cosPhi]
          const ux=e*(eg[0]*xv[0]+eg[1]*xv[1])+nn*(ng[0]*xv[0]+ng[1]*xv[1]+ng[2]*xv[2])
          const uy=e*(eg[0]*yv[0]+eg[1]*yv[1])+nn*(ng[0]*yv[0]+ng[1]*yv[1]+ng[2]*yv[2])
          const f=maxLen/L.scale
          let dx=(ux*cr-uy*sr)*f,dy=-(ux*sr+uy*cr)*f
          let len=Math.hypot(dx,dy)
          if(len<0.8)continue
          if(len>maxLen*1.25){dx*=maxLen*1.25/len;dy*=maxLen*1.25/len;len=maxLen*1.25}
          const x0=gx0-dx/2,y0=gy-dy/2,x1=gx0+dx/2,y1=gy+dy/2
          const hl2=clamp(0.32*len,2,0.45*sp),ang=Math.atan2(dy,dx)
          const wing=(s:number)=>[x1-hl2*Math.cos(ang+s*0.5),y1-hl2*Math.sin(ang+s*0.5)]
          const w1=wing(1),w2=wing(-1)
          for(const pass of [0,1]){
            const hw=lw*(pass?1:2.2),cc=pass?L.rgb:[0,0,0],al=pass?1:0.4
            segment(out,W,H,x0,y0,x1,y1,hw,cc[0],cc[1],cc[2],al)
            segment(out,W,H,x1,y1,w1[0],w1[1],hw,cc[0],cc[1],cc[2],al)
            segment(out,W,H,x1,y1,w2[0],w2[1],hw,cc[0],cc[1],cc[2],al)
          }
        }
      }
    }
  }

  /* legend */
  if(legend){
    const side=options.legend===undefined?(surface?null:'bottom'):options.legend===true?'bottom':options.legend===false?null:options.legend
    if(side)drawLegend(out,W,H,legend,side)
  }

  return {rgba:out,info:{
    legend,subsolar:{longitudeDeg:sunLon,latitudeDeg:sunLat},view:{longitudeDeg:lon0,latitudeDeg:lat0,rollDeg:roll},
    radiusPx:R,centerPx:[cx,cy],atmosphere:useAtm?{opticalDepth:tau,heightFraction:limbH}:null,
    vectorScaleMs:scale,reliefExaggeration:exag,projectionCached:cached
  }}
}

function climateCoordinatesFast(w:number,h:number,i:number){
  const tb=tables(w,h),j=Math.floor(i/w)
  return {lat:Math.asin(tb.sinP[j])/RAD,lon:360*(i%w+.5)/w-180}
}
/** Anti-aliased thick segment, blended over the buffer. Coordinates are pixel units, centres at +0.5. */
function segment(buf:Uint8ClampedArray,W:number,H:number,x0:number,y0:number,x1:number,y1:number,hw:number,r:number,g:number,b:number,alpha:number){
  const xa=Math.max(0,Math.floor(Math.min(x0,x1)-hw-1)),xb=Math.min(W-1,Math.ceil(Math.max(x0,x1)+hw+1))
  const ya=Math.max(0,Math.floor(Math.min(y0,y1)-hw-1)),yb=Math.min(H-1,Math.ceil(Math.max(y0,y1)+hw+1))
  const dx=x1-x0,dy=y1-y0,l2=dx*dx+dy*dy
  for(let y=ya;y<=yb;y++)for(let x=xa;x<=xb;x++){
    const px=x+.5,py=y+.5
    const t=l2>0?clamp(((px-x0)*dx+(py-y0)*dy)/l2,0,1):0
    const d=Math.hypot(px-x0-t*dx,py-y0-t*dy),cov=clamp(hw+.5-d,0,1)
    if(cov>0)blend(buf,(y*W+x)*4,r,g,b,cov*alpha)
  }
}
