import type {Hex,hexLattice} from './hex'

type Grid = Pick<ReturnType<typeof hexLattice>,'centre'|'distance'|'neighbours'>
type Point = readonly [number,number]
type Cell = Hex & {weight:number;radius:number}

export interface HexAssemblyOptions<T extends Hex> {
  weight(cell:T):number
  radius(cell:T):number
  /** Cell pitch as a multiple of the largest input radius. Default 1. */
  pitchScale?:number
}

export interface HexAssemblyLayout {
  readonly mass:number
  readonly radius:number
  /** Cell positions relative to the centre of mass, in input order. */
  readonly offsets:readonly Point[]
}

interface AssemblyState {
  cells:Cell[]
  geometry?:{centre:Point;layout:HexAssemblyLayout}
  topology?:{connected:boolean;slots:readonly Readonly<Hex>[]}
}

const key = ({gx,gy}:Hex) => `${gx},${gy}`
const validHex = ({gx,gy}:Hex) => Number.isSafeInteger(gx) && Number.isSafeInteger(gy)
const point = (x:number,y:number):Point => Object.freeze([x,y] as [number,number])
const emptyGeometry = {centre:point(0,0),layout:Object.freeze({mass:0,radius:0,offsets:Object.freeze([])})}
const emptyTopology = {connected:false,slots:Object.freeze([])}

/** Hex connectivity, open slots and rigid-body geometry over caller-owned cells.
 * Accessors must be pure. A weak cache observes in-place edits and keeps unchanged queries allocation-free.
 */
export function createHexAssembly<T extends Hex>(grid:Grid,{weight,radius,pitchScale=1}:HexAssemblyOptions<T>) {
  if (!Number.isFinite(pitchScale) || pitchScale <= 0) throw new RangeError('Expected a positive hex assembly pitch')
  const cache = new WeakMap<readonly T[],AssemblyState>()

  function state(cells:readonly T[]) {
    const prior = cache.get(cells)
    if (prior && prior.cells.length === cells.length) {
      let i = 0
      for (;i<cells.length;i++) {
        const a = cells[i], b = prior.cells[i]
        if (a.gx !== b.gx || a.gy !== b.gy || weight(a) !== b.weight || radius(a) !== b.radius) break
      }
      if (i === cells.length) return prior
    }
    const measured = cells.map(cell=>{
      const w = weight(cell), r = radius(cell)
      if (!validHex(cell) || !Number.isFinite(w) || w <= 0 || !Number.isFinite(r) || r <= 0) {
        throw new RangeError('Expected safe hex coordinates and a finite positive weight and radius')
      }
      return {gx:cell.gx,gy:cell.gy,weight:w,radius:r}
    })
    const current:AssemblyState = {cells:measured}
    cache.set(cells,current)
    return current
  }

  function geometry(cells:readonly T[]) {
    if (!cells.length) return emptyGeometry
    const measured = state(cells)
    if (measured.geometry) return measured.geometry
    let mass = 0, maximumRadius = 0
    for (const cell of measured.cells) {
      mass += cell.weight
      maximumRadius = Math.max(maximumRadius,cell.radius)
    }
    const pitch = maximumRadius*pitchScale
    if (!Number.isFinite(mass) || !Number.isFinite(pitch)) throw new RangeError('Hex assembly dimensions overflow')
    const centres = measured.cells.map(cell=>grid.centre(cell))
    let cx = 0, cy = 0
    for (let i=0;i<centres.length;i++) {
      const share = measured.cells[i].weight/mass
      cx += centres[i][0]*share
      cy += centres[i][1]*share
    }
    let bound = 0
    const offsets = centres.map(([x,y],i)=>{
      const dx = (x-cx)*pitch, dy = (y-cy)*pitch
      bound = Math.max(bound,Math.hypot(dx,dy)+measured.cells[i].radius)
      return point(dx,dy)
    })
    if (!Number.isFinite(bound) || !Number.isFinite(cx*pitch) || !Number.isFinite(cy*pitch)) {
      throw new RangeError('Hex assembly dimensions overflow')
    }
    measured.geometry = {centre:point(cx*pitch,cy*pitch),
      layout:Object.freeze({mass,radius:bound,offsets:Object.freeze(offsets)})}
    return measured.geometry
  }

  function topology(cells:readonly T[]) {
    if (!cells.length) return emptyTopology
    const measured = state(cells)
    if (measured.topology) return measured.topology
    const map = new Map(measured.cells.map(cell=>[key(cell),cell]))
    const visited = new Set<string>(), candidates = new Map<string,Readonly<Hex>>()
    let components = 0
    for (const seed of measured.cells) {
      const seedId = key(seed)
      if (visited.has(seedId)) continue
      components++
      visited.add(seedId)
      const queue:Hex[] = [seed]
      for (const cell of queue) for (const near of grid.neighbours(cell)) {
        const id = key(near)
        if (map.has(id)) {
          if (!visited.has(id)) {
            visited.add(id)
            queue.push(near)
          }
        } else if (!candidates.has(id) && validHex(near)) {
          candidates.set(id,Object.freeze({gx:near.gx,gy:near.gy}))
        }
      }
    }
    measured.topology = {
      connected:components === 1 && visited.size === measured.cells.length,
      slots:Object.freeze([...candidates.values()]),
    }
    return measured.topology
  }

  return {
    /** True when the target shares an edge with an occupied cell. */
    adjacent(cells:readonly T[],target:Hex) {
      if (validHex(target)) for (const cell of cells) if (grid.distance(cell,target) === 1) return true
      return false
    },
    connected:(cells:readonly T[]) => topology(cells).connected,
    openSlots:(cells:readonly T[]) => topology(cells).slots,
    /** Weighted centre in the scaled lattice coordinate system. */
    centre:(cells:readonly T[]) => geometry(cells).centre,
    layout:(cells:readonly T[]) => geometry(cells).layout,
  }
}

/** Reuse a rigid rotation and scale for all offsets of one assembly. */
export function createHexAssemblyTransform(angle:number,scale=1):(offset:Point)=>[number,number] {
  if (!Number.isFinite(angle) || !Number.isFinite(scale) || scale <= 0) throw new RangeError('Invalid hex assembly pose')
  const c = Math.cos(angle)*scale, s = Math.sin(angle)*scale
  return ([x,y])=>[c*x-s*y,s*x+c*y]
}
