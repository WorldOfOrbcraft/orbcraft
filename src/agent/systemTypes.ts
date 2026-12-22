export interface SystemBody {
  startS?: number
  endS?: number
  name: string
  color: string
  radius: number
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  track?: [number,number,number,number][]
}
export type SystemScene = {
  profile?: 'offline'|'realtime'
  bodies: SystemBody[]
  duration: number
  fps: number
  width: number
  height: number
  span: number
  segments: number
  background: string
}
