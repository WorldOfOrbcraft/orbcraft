export {hexRoute, hexReach, type HexRouteOptions, type HexRouteResult, type HexReachOptions, type HexReach, type HexReachCell} from './hexRoute'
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

/**
 * The multi-source flood of native/compute/hex.rs (0.43: TypeScript, so `./content/hex` no longer carries the 13.5 kB
 * gzip kernel): every cell within `range` steps of the seeds, nearest first, each claimed by the seed whose wave
 * reaches it first, in the kernel's order. Cells are keyed by their integer coordinates in an open-addressed table
 * (the kernel's HashSet), and the queue holds (gx, gy, seed, distance) records. Seeds are distinct safe integers.
 */
function flood(range:number,flat:boolean,parity:number,seeds:readonly Hex[],emit:(gx:number,gy:number,source:number,distance:number)=>void) {
  let size=1024
  while (size<4*seeds.length) size*=2
  let keys=new Float64Array(2*size), used=new Uint8Array(size), count=0
  const slot=(x:number,y:number)=>{
    // Low and high 32 bits of each coordinate (x - (x | 0) is an exact multiple of 2^32 for a safe integer).
    const lx=x|0, ly=y|0, hx=(x-lx)/4294967296|0, hy=(y-ly)/4294967296|0
    let h=Math.imul(lx^Math.imul(hx,0x27d4eb2d),0x9e3779b1)^Math.imul(ly^Math.imul(hy,0x165667b1),0x85ebca6b)
    h=(h^(h>>>15))&(size-1)
    while (used[h]&&(keys[2*h]!==x||keys[2*h+1]!==y)) h=(h+1)&(size-1)
    return h
  }
  /** Marks the cell seen; false where it was already. */
  const insert=(x:number,y:number)=>{
    let h=slot(x,y)
    if (used[h]) return false
    used[h]=1; keys[2*h]=x; keys[2*h+1]=y
    if (++count*2>size) {
      const oldKeys=keys, oldUsed=used, oldSize=size
      size*=2; keys=new Float64Array(2*size); used=new Uint8Array(size)
      for(let k=0;k<oldSize;k++) if (oldUsed[k]) {h=slot(oldKeys[2*k],oldKeys[2*k+1]); used[h]=1; keys[2*h]=oldKeys[2*k]; keys[2*h+1]=oldKeys[2*k+1]}
    }
    return true
  }
  let queue=new Float64Array(4*Math.max(64,seeds.length)), length=0
  const push=(x:number,y:number,source:number,distance:number)=>{
    if (length+4>queue.length) {const grown=new Float64Array(queue.length*2); grown.set(queue); queue=grown}
    queue[length++]=x; queue[length++]=y; queue[length++]=source; queue[length++]=distance
  }
  // -0 is the kernel's 0 (it reads seeds as i64).
  seeds.forEach(({gx,gy},i)=>{if (insert(gx+0,gy+0)) push(gx+0,gy+0,i,0)})
  for(let at=0;at<length;) {
    const distance=queue[at+3]
    if (distance>=range) break
    const x=queue[at], y=queue[at+1], source=queue[at+2]
    at+=4
    const a=flat?x:y, b=flat?y:x, n=b+((a&1)===parity?1:0)-1
    for(let k=0;k<6;k++) {
      const i=k<2?a:k<4?a-1:a+1, j=k===0?b-1:k===1?b+1:k%2===0?n:n+1
      const u=flat?i:j, v=flat?j:i
      if (insert(u,v)) {push(u,v,source,distance+1); emit(u,v,source,distance+1)}
    }
  }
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
      flood(range,layout.flat,layout.parity,sources.map(s=>s.hex),(gx,gy,source,distance)=>add({gx,gy},sources[source].value,distance))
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
