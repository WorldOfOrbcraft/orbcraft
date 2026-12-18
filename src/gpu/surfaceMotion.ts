import type {PlanetForces, ShoreChange} from '../simulation/planetForces'
import type {SurfaceTransport} from '../simulation/forceGrid'

export interface SurfaceMotionTarget {
  data:Float32Array
  channels:2|4
  /** Both maps are required for a reduced, nearest-cell texture. */
  columns?:Int32Array
  rows?:Int32Array
  /** Diagnostic textures preserve the two vector components instead of speed and shore. */
  velocity?:boolean
}

/** Shared layout for globe and disc shaders. RG = scalar speed (m/s) and
 * signed inundation. Optional BA = inverse atmospheric flow in radians.
 * Fill only when the velocity, shoreline or displacement revision changes. */
export function packSurfaceMotion(target:SurfaceMotionTarget,field:Pick<PlanetForces,'width'|'height'|'windEast'|'windNorth'>,
  transport?:SurfaceTransport, shore?:ShoreChange) {
  const {data,channels,rows,columns,velocity}=target
  const w=columns?.length??field.width,h=rows?.length??field.height
  if(data.length!==w*h*channels||!!rows!==!!columns)throw RangeError('Invalid surface motion target')
  const back=transport?.width===field.width&&transport.height===field.height ? transport : undefined
  const changes=shore?.count?shore.cells:undefined
  const {windEast,windNorth,width}=field
  let displaced=false,peak=0
  for(let y=0,o=0;y<h;y++){
    const row=(rows?rows[y]:y)*width
    for(let x=0;x<w;x++,o+=channels){
      const i=row+(columns?columns[x]:x)
      const east=Number.isFinite(windEast[i])?windEast[i]:0
      const north=Number.isFinite(windNorth[i])?windNorth[i]:0
      const speed2=east*east+north*north
      if(speed2>peak)peak=speed2
      data[o]=velocity?east:Math.sqrt(speed2)
      data[o+1]=velocity?north:(changes?.[i]??0)
      if(channels===4){
        const u=back?.east[i]??0,v=back?.north[i]??0
        data[o+2]=Number.isFinite(u)?u:0
        data[o+3]=Number.isFinite(v)?v:0
        if(data[o+2]||data[o+3])displaced=true
      }
    }
  }
  return {displaced,peak:Math.sqrt(peak)}
}
