import type {RingProfile} from '../gpu/ringProfile'
import {cassiniBands} from './ringSamples'

/** The image measures appearance. Attenuation is a separately authored approximation. */
export const saturnRingSource = {
  image: 'PIA11142', date: '2008-11-26', credit: 'NASA/JPL/Space Science Institute',
  url: 'https://science.nasa.gov/photojournal/a-full-sweep-of-saturns-rings/',
  boundaries: 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html',
  gaps: 'https://planetarynames.wr.usgs.gov/Page/Rings?rings=saturn',
  opticalDepth: 'display model', radiusM: 60_268_000, innerM: 74_658_000, outerM: 136_780_000,
} as const

// Representative normal optical depths from NSSDC ranges. Gap centres and
// approximate widths are from the USGS/IAU nomenclature table, in kilometres.
// The inclined mosaic gives no individual ray optical depths.
const gaps = [[77800,100],[87500,270],[88705,30],[90210,20],[117680,340],
  [118234,102],[118613.5,33],[118950,38],[119404.5,3],[119967,238],
  [120241,10],[120311.5,13],[133570,325],[136505,35]] as const

function depthIn(a:number,b:number) {
  const km = (a+b)/2
  const tau = km < 91975 ? .14 : km < 117507 ? 1.45 : km < 122340 ? .05 : .64
  let solid = 1
  for (const [r,w] of gaps) solid -= Math.max(0,Math.min(b,r+w/2)-Math.max(a,r-w/2))/(b-a)
  return tau*Math.max(0,solid)
}

/** A new immutable-by-convention C–B–Cassini–A profile, suitable for a shared scene cache.
 * Orbcraft supplies no D, F, G, E or faint outer ring data in this product. */
export function saturnRingProfile():RingProfile {
  const rgb = atob(cassiniBands)
  const bins = rgb.length/3, rgba = new Uint8Array(bins*4), maxDepth = 2.5
  const {innerM,outerM,radiusM} = saturnRingSource
  const km = (i:number) => (innerM + (outerM-innerM)*i/bins)/1000
  for (let i=0; i<bins; i++) {
    for (let j=0; j<3; j++) rgba[4*i+j] = rgb.charCodeAt(3*i+j)
    rgba[4*i+3] = Math.round(255 * depthIn(km(i),km(i+1)) / maxDepth)
  }
  return {inner:innerM/radiusM,outer:outerM/radiusM,maxDepth,rgba}
}
