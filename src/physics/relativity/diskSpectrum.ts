import {createDiskScreen} from './diskRay'
import type {buildThinDisk} from './thinDisk'
import {integrateTransfer,type TransferOptions} from './transfer'
import {diskEmissionCosine,diskSurfaceEmitter,type DiskAtmosphere} from './transferDisk'

type Foreground = Pick<TransferOptions,'rays'|'medium'|'order'|'transmittanceCutoff'|'opticalDepth'>

/** Trace once per screen location. Reuse the intersections across bands and
 * changes of atmosphere. A missing emitter is physical only on escape/capture. */
export function prepareDiskSpectrum(disk:ReturnType<typeof buildThinDisk>,
  options:{inclinationRad:number; startRadius?:number; profile?:'offline'|'realtime'},
  alpha:ArrayLike<number>,beta:ArrayLike<number>) {
  const n=alpha.length
  if (!n || n!==beta.length) throw new RangeError('Expected paired screen coordinates')
  const screen=createDiskScreen({...options,spin:disk.spin,innerRadius:disk.innerRadius,outerRadius:disk.outerRadius})
  const redshift=new Float64Array(n), effectiveTemperatureK=new Float64Array(n), cosEmission=new Float64Array(n)
  const samples=Array.from({length:n},(_,j)=>{
    const ray=screen.trace(alpha[j]!,beta[j]!)
    const {hit,status,maxInvariantError}=ray
    if (!hit) {
      if (status!=='escape' && status!=='horizon') throw new RangeError('Unresolved disk ray '+j+' ('+status+')')
      return {status,maxInvariantError}
    }
    const radius=hit.radius, frequencyRatio=disk.frequencyRatio(radius,ray.angularMomentum)
    redshift[j]=frequencyRatio
    effectiveTemperatureK[j]=disk.temperatureK(radius)
    cosEmission[j]=diskEmissionCosine(hit.polarMomentum,-1,radius,frequencyRatio)
    return {status,maxInvariantError,radius,frequencyRatio,redshiftedTemperatureK:frequencyRatio*effectiveTemperatureK[j]!}
  })
  const vacuum={rays:{rayOffsets:new Uint32Array(n+1),pathM:new Float64Array(0),redshift:new Float64Array(0)},
    medium:{coefficients(){throw new Error('Unexpected vacuum segment')}}}
  /** Output is ray-major specific intensity, W m⁻² Hz⁻¹ sr⁻¹. Foreground
   * segments, if supplied, must stop at the first opaque intersection. */
  function spectrumInto(nuObsHz:Float64Array,out:Float64Array,atmosphere:DiskAtmosphere={},foreground?:Foreground) {
    if (foreground && foreground.rays.rayOffsets.length!==n+1) throw new RangeError('Foreground ray count mismatch')
    const emitter=diskSurfaceEmitter({...atmosphere,effectiveTemperatureK,cosEmission})
    return integrateTransfer({...(foreground??vacuum),nuObsHz,out,surface:{emitter,redshift}})
  }
  return {samples,spectrumInto}
}
