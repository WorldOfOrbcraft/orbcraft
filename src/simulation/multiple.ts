import {skyScattering, type AtmosphereProfile} from './scattering'

type Color=[number,number,number]

/** Ground radiance per unit incident irradiance. The first order retains the spherical
 * directional solution. Higher orders use the angular mean field of a stratified column
 * with isotropic redistribution, no ground reflection, and spherical solar and exit rays. */
export function multipleScattering(profile:AtmosphereProfile, sunAltitudeDeg:number, viewAltitudeDeg:number,
  relativeAzimuthDeg:number, orders=4, samples=24) {
  if (!Number.isInteger(orders) || orders<1 || orders>16) throw new RangeError('Expected 1 to 16 scattering orders')
  const first=skyScattering(profile,sunAltitudeDeg,viewAltitudeDeg,relativeAzimuthDeg,samples)
  const radiance:Color=[...first.radiance], byOrder:Color[]=[first.radiance]
  const result={radiance,transmittance:first.transmittance,byOrder}
  if (orders===1) return result
  const {radiusM:R,heightM:H,rayleighScaleM:hr,aerosolScaleM:hm,rayleighRGB:beta,aerosolPerM:m}=profile
  const solar=Math.sin(sunAltitudeDeg*Math.PI/180), up=R*Math.sin(viewAltitudeDeg*Math.PI/180)
  // Resolve the thin lower layers. The same grid is reused for all orders.
  const height=(i:number)=>H*(i/samples)**2
  const path=(h:number)=>Math.sqrt(up*up+h*(2*R+h))-up
  const streams=8, pairs=streams/2
  const beam=new Float64Array(samples*3), exitWeight=beam.slice()
  // Opposite rays have the same |mu|, and the layer depths are fixed across orders.
  const halfTransmission=new Float64Array(pairs*beam.length)
  const twoAbsMu=Float64Array.from({length:pairs}, (_, ray)=>2*Math.abs((ray+.5)*2/streams-1))
  const attenuation:Color=[1,1,1]
  for (let i=0;i<samples;i++) {
    const lo=height(i), hi=height(i+1), h=(lo+hi)/2
    const along=(R+h)*solar, delta=h*(2*R+h)
    const lit=along>=0 || along*along<=delta
    let r=0, a=0
    if (lit) {
      const dl=(Math.sqrt(along*along+(H-h)*(2*R+H+h))-along)/samples
      for (let j=0;j<samples;j++) {
        const l=(j+.5)*dl, z=Math.sqrt((R+h)**2+l*(l+2*along))-R
        r+=dl*Math.exp(-z/hr)
        a+=dl*Math.exp(-z/hm)
      }
    }
    const scale=(path(hi)-path(lo))/(hi-lo)
    const rayleighColumn=Math.exp(-lo/hr)-Math.exp(-hi/hr)
    const aerosolColumn=Math.exp(-lo/hm)-Math.exp(-hi/hm)
    for (let k=0;k<3;k++) {
      const j=3*i+k
      beam[j]=lit?Math.exp(-beta[k]*r-m*a)/(4*Math.PI):0
      const depth=beta[k]*hr*rayleighColumn+m*hm*aerosolColumn
      for (let pair=0;pair<pairs;pair++) halfTransmission[pair*beam.length+j]=Math.exp(-depth/twoAbsMu[pair])
      const loss=-Math.expm1(-depth*scale)
      exitWeight[j]=attenuation[k]*loss
      attenuation[k]*=1-loss
    }
  }
  // Midpoint quadrature in cosine of zenith angle. Propagate each layer's source
  // to both hemispheres, then use that angular mean as the next source function.
  let source=beam, mean=new Float64Array(beam.length)
  const incoming:Color=[0,0,0]
  for (let order=2;order<=orders;order++) {
    mean.fill(0)
    for (let ray=0;ray<streams;ray++) {
      const upward=ray>=pairs, at=(upward?streams-1-ray:ray)*beam.length
      incoming.fill(0)
      for (let layer=0;layer<samples;layer++) {
        const i=upward?layer:samples-1-layer
        for (let k=0;k<3;k++) {
          const j=3*i+k, half=halfTransmission[at+j]
          const middle=source[j]+(incoming[k]-source[j])*half
          mean[j]+=middle/streams
          incoming[k]=source[j]+(middle-source[j])*half
        }
      }
    }
    const color:Color=[0,0,0]
    for (let j=0;j<mean.length;j++) color[j%3]+=mean[j]*exitWeight[j]
    byOrder.push(color)
    for (let k=0;k<3;k++) radiance[k]+=color[k]
    const previous=source
    source=mean
    mean=previous
  }
  return result
}
