import {expect, test} from 'bun:test'
import {hexLattice, hexPartition} from '../../src/content/hex.ts'
import {createPointCloud} from '../../src/overlays/cloud.ts'
import {createRegionPainter} from '../../src/overlays/regions.ts'
import {regionLabelAnchors} from '../../src/labels/regions.ts'
import {buildRegionTopology} from '../../src/content/topology.ts'

for (const offset of ['odd-q','even-q','odd-r','even-r'] as const) test(offset + ' centres, shared edges and jumps', () => {
  for (const yUp of [true,false]) {
    const grid = hexLattice({offset, size: 1/Math.sqrt(3), yUp})
    for (let gx=-3;gx<=3;gx++) for (let gy=-3;gy<=3;gy++) {
      const h = {gx,gy}, ring = grid.latticeRing(h)
      const [x,y] = grid.centre(h)
      expect(grid.at([x+0.05,y-0.05])).toEqual(h)
      expect(ring[0]).toEqual(ring[6])
      for (const n of grid.neighbours(h)) {
        const [u,v] = grid.centre(n)
        expect(Math.hypot(x-u,y-v)).toBeCloseTo(1,10)
        expect(grid.distance(h,n)).toBe(1)
        const adjacent = new Set(grid.latticeRing(n).map(String))
        expect(ring.slice(0,6).filter(p => adjacent.has(String(p)))).toHaveLength(2)
      }
    }
  }
})

test('hex expansion respects obstacles, order, radius and negative coordinates', () => {
  const grid = hexLattice({offset:'even-q',size:1})
  const a = {hex:{gx:-1,gy:-1},value:'a'}, b = {hex:{gx:-1,gy:1},value:'b'}
  expect(hexPartition(grid,[a,b],1).get('-1,0')!.value).toBe('a')
  expect(hexPartition(grid,[b,a],1).get('-1,0')!.value).toBe('b')
  expect(hexPartition(grid,[b,a],1,h=>h.gy!==0).has('-1,0')).toBe(false)
  const domain = hexPartition(grid,[a],4)
  expect(domain.size).toBe(61)
  for (const {hex,distance} of domain.values()) expect(grid.distance(a.hex,hex)).toBe(distance)
  expect(() => grid.at([Infinity,0])).toThrow()
  expect(() => hexPartition(grid,[a],-1)).toThrow()
})

test('point cloud culls, reuses storage, preserves order and forgets stale hits', () => {
  const cloud = createPointCloud<[number, number] | null>(), drawn: number[] = []
  const items: ([number,number] | null)[] = [[1,2],[3,2],[11,10],null,[NaN,3]]
  const frame: import("../../src/overlays/cloud").CloudFrame<[number, number] | null> = {project:p=>p,width:10,height:10,order:[3,2,1,0,4],paint:(_,x: number,y: number,i: number)=>drawn.push(i)}
  const xy = cloud.update(items,frame)
  expect(drawn).toEqual([1,0])
  expect(cloud.pick([2,2],1)!.index).toBe(1)
  expect(cloud.pick([2,2],0.9)).toBeNull()
  const ops: (number[] | string)[] = []
  cloud.fill(({beginPath(){},moveTo(){},arc(x: number,y: number){ops.push([x,y])},fill(){ops.push('fill')}} as Pick<CanvasRenderingContext2D, "beginPath" | "arc" | "moveTo" | "fill"> as CanvasRenderingContext2D),2)
  expect(ops).toEqual([[3,2],[1,2],'fill'])
  expect(cloud.update(items,{...frame,order:[2],padding:1})).toBe(xy)
  expect(cloud.visibleCount).toBe(1)
  expect(cloud.pick([1,2],1)).toBeNull()
  expect(cloud.pick([11,10],0)!.index).toBe(2)
  cloud.update([],{...frame,order:[]})
  expect(cloud.pick([11,10])).toBeNull()
})

test('painter anchors use full geometry and independent generators per region', () => {
  const layer = {id:'test',title:{en:'test'},claims:[],regions:[{id:'a',name:{en:'a'},
    geometry:{type:'Polygon' as const,coordinates:[[[0,0],[4,0],[4,4],[0,4],[0,0]]]}}]}
  const source = JSON.stringify(layer)
  for (const input of [layer,buildRegionTopology(layer)]) {
    const p = createRegionPainter(input)
    const anchors = p.labelAnchors('a',regionLabelAnchors)
    expect(anchors.length).toBeGreaterThan(0)
    expect(p.labelAnchors('a',regionLabelAnchors)).toBe(anchors)
    expect(p.labelAnchors('a',()=>[42])).toEqual([42])
    expect(p.labelAnchors('unknown',regionLabelAnchors)).toEqual([])
  }
  expect(JSON.stringify(layer)).toBe(source)
})
