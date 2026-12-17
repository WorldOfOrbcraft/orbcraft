import {batch} from '../native/compute'
import binary from '../native/hexBinary'
export {hexRoute, hexReach, type HexRouteOptions, type HexRouteResult, type HexReachOptions, type HexReach, type HexReachCell} from './hexRoute'
const run=/* @__PURE__ */ batch(binary)
/** Offset coordinates. The shifted columns (q) or rows (r) advance half a cell.
 * Set yUp when row numbers increase downwards in a north-positive plane. */
export interface Hex { gx: number; gy: number }
export interface HexOptions {
  offset: 'odd-q' | 'even-q' | 'odd-r' | 'even-r'
  /** Circumradius in plane units. */
  size: number
  yUp?: boolean
}
const layouts=new WeakMap<(cell:Hex)=>Hex[],{flat:boolean;parity:number}>()
const unrestricted=()=>true
type Pair = [number, number]
export function hexLattice({offset, size, yUp = false}: HexOptions) {
  if (!Number.isFinite(size) || size <= 0) throw new RangeError('Expected a positive hex radius')
  const flat = offset.endsWith('q'), parity = offset.startsWith('odd') ? 1 : 0
  const shift = (n: number) => (n & 1) === parity ? 1 : 0
  const sign = yUp ? -1 : 1
  const unit: Pair = flat ? [size / 2, size * Math.sqrt(3) / 2] : [size * Math.sqrt(3) / 2, size / 2]
  const cell = (a: number, b: number): Hex => flat ? {gx: a, gy: b} : {gx: b, gy: a}
  function latticeCentre({gx, gy}: Hex): Pair {
    return flat ? [3 * gx, sign * (2 * gy + shift(gx))] : [2 * gx + shift(gy), sign * 3 * gy]
  }
  const scale = ([x, y]: Pair): Pair => [x * unit[0], y * unit[1]]
  const centre = (h: Hex) => scale(latticeCentre(h))
  function latticeRing(h: Hex): Pair[] {
    const [x, y] = latticeCentre(h)
    return flat
      ? [[x+2,y],[x+1,y+1],[x-1,y+1],[x-2,y],[x-1,y-1],[x+1,y-1],[x+2,y]]
      : [[x,y+2],[x-1,y+1],[x-1,y-1],[x,y-2],[x+1,y-1],[x+1,y+1],[x,y+2]]
  }
  function at([x, y]: Pair): Hex {
    const u = x / unit[0], v = sign * y / unit[1]
    const a = Math.round((flat ? u : v) / 3)
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(Math.round(flat ? v : u))) throw new RangeError('Point outside hex lattice')
    let best = cell(a, 0), min = Infinity
    for (let i = -1; i <= 1; i++) {
      const b = Math.round(((flat ? v : u) - shift(a + i)) / 2)
      for (let j = -1; j <= 1; j++) {
        const h = cell(a + i, b + j), [px, py] = centre(h)
        const d = (px - x) ** 2 + (py - y) ** 2
        if (d < min) {min = d; best = h}
      }
    }
    return best
  }
  function neighbours({gx, gy}: Hex): Hex[] {
    const a = flat ? gx : gy, b = flat ? gy : gx, n = b + shift(a) - 1
    return [cell(a,b-1),cell(a,b+1),cell(a-1,n),cell(a-1,n+1),cell(a+1,n),cell(a+1,n+1)]
  }
  function distance(a: Hex, b: Hex): number {
    const axisA = flat ? a.gx : a.gy, axisB = flat ? b.gx : b.gy
    // Convert the displacement, so close cells retain exact distances even when
    // either absolute axial coordinate would exceed the safe-integer range.
    const primary = axisA - axisB
    const secondary = (flat ? a.gy - b.gy : a.gx - b.gx) + (shift(axisA) - shift(axisB) - primary) / 2
    return Math.max(Math.abs(primary), Math.abs(secondary), Math.abs(primary + secondary))
  }
  layouts.set(neighbours,{flat,parity})
  return {unit, centre, at, latticeCentre, latticeRing, ring: (h: Hex) => latticeRing(h).map(scale), neighbours, distance}
}

/** Multi-source breadth-first expansion. First seed wins ties. A blocked cell cannot
 * be crossed. Seed positions themselves are always retained, including at range zero. */
export function hexPartition<T>(grid: Pick<ReturnType<typeof hexLattice>, 'neighbours'>,
  seeds: Iterable<{hex: Hex; value: T}>, range: number, allowed: (hex: Hex) => boolean = unrestricted) {
  if (!Number.isSafeInteger(range) || range < 0) throw new RangeError('Invalid hex range')
  type Claim = {hex: Hex; value: T; distance: number}
  const claims = new Map<string, Claim>()
  function add(hex: Hex, value: T, distance: number) {
    const key = hex.gx + ',' + hex.gy
    if (!claims.has(key) && (!distance || allowed(hex))) claims.set(key, {hex, value, distance})
  }
  for (const seed of seeds) add(seed.hex, seed.value, 0)
  const layout=layouts.get(grid.neighbours)
  if(layout && allowed===unrestricted && range>=8 && range<=1024){
    const sources=[...claims.values()]
    const valid=(n:number)=>Number.isSafeInteger(n)&&Math.abs(n)<=Number.MAX_SAFE_INTEGER-range
    if(sources.every(({hex})=>valid(hex.gx)&&valid(hex.gy))){
      const cells=run(0,3+2*sources.length,data=>{
        data.set([range,+layout.flat,layout.parity])
        sources.forEach(({hex},i)=>data.set([hex.gx,hex.gy],3+2*i))
      })
      for(let k=4*sources.length;k<cells.length;k+=4)
        add({gx:cells[k],gy:cells[k+1]},sources[cells[k+2]].value,cells[k+3])
      return claims
    }
  }
  // Map iteration visits newly appended cells in insertion order, one distance at a time.
  for (const claim of claims.values()) {
    if (claim.distance === range) break
    for (const next of grid.neighbours(claim.hex)) add(next, claim.value, claim.distance + 1)
  }
  return claims
}
