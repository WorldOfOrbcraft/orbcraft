import {expect,test} from 'bun:test'
import {hexLattice} from '../../src/content/hex'
import {createHexAssembly,createHexAssemblyTransform} from '../../src/content/hexAssembly'

type Tile = {gx:number;gy:number;material:{mass:number;size:number}}
const tile = (gx:number,gy:number,mass=1,size=2):Tile => ({gx,gy,material:{mass,size}})
const options = {weight:(cell:Tile)=>cell.material.mass,radius:(cell:Tile)=>cell.material.size,pitchScale:1.25}
const lattice = hexLattice({offset:'odd-r',size:1})

test('neighbour slots are unique, omit occupied cells and survive disconnected pieces', () => {
  const tools = createHexAssembly(lattice,options)
  const a = tile(0,0), b = tile(1,0), distant = tile(40,-40)
  const cells = [a,b]
  expect(tools.connected([])).toBe(false)
  expect(tools.openSlots([])).toEqual([])
  expect(tools.connected(cells)).toBe(true)
  const slots = tools.openSlots(cells)
  expect(new Set(slots.map(h=>`${h.gx},${h.gy}`)).size).toBe(8)
  for (const slot of slots) {
    expect(tools.adjacent(cells,slot)).toBe(true)
    expect(cells.some(cell=>cell.gx === slot.gx && cell.gy === slot.gy)).toBe(false)
  }
  cells.push(distant)
  expect(tools.connected(cells)).toBe(false)
  expect(tools.openSlots(cells)).toHaveLength(14)
  expect(tools.connected([a,a])).toBe(false)
})

test('layout reports a weighted centre, local offsets and enclosing radius', () => {
  const tools = createHexAssembly(lattice,options)
  const cells = [tile(0,0,1,2),tile(1,0,3,4)]
  const layout = tools.layout(cells), separation = Math.sqrt(3)*5
  expect(layout.mass).toBe(4)
  expect(layout.offsets[0][0]).toBeCloseTo(-.75*separation)
  expect(layout.offsets[1][0]).toBeCloseTo(.25*separation)
  expect(layout.offsets[0][0]+3*layout.offsets[1][0]).toBeCloseTo(0)
  expect(tools.centre(cells)[0]).toBeCloseTo(.75*separation)
  expect(layout.radius).toBeCloseTo(.75*separation+2)
  const rotate = createHexAssemblyTransform(Math.PI/2,2)
  expect(rotate([3,4])[0]).toBeCloseTo(-8)
  expect(rotate([3,4])[1]).toBeCloseTo(6)
  expect(()=>createHexAssemblyTransform(Infinity)).toThrow()
})

test('warm queries reuse frozen geometry and topology until the caller changes cells', () => {
  let centreCalls = 0, neighbourCalls = 0
  const tools = createHexAssembly({...lattice,
    centre(cell) { centreCalls++; return lattice.centre(cell) },
    neighbours(cell) { neighbourCalls++; return lattice.neighbours(cell) },
  },options)
  const cells = [tile(0,0),tile(1,0),tile(2,0)]
  const first = tools.layout(cells), slots = tools.openSlots(cells)
  expect(Object.isFrozen(first.offsets[0])).toBe(true)
  expect(Object.isFrozen(slots[0])).toBe(true)
  for (let i=0;i<500;i++) {
    expect(tools.layout(cells)).toBe(first)
    expect(tools.openSlots(cells)).toBe(slots)
  }
  expect(centreCalls).toBe(3)
  expect(neighbourCalls).toBe(3)
  cells[0].material.mass = 6
  expect(tools.layout(cells).mass).toBe(8)
  cells[1].material.size = 7
  expect(tools.layout(cells).radius).toBeGreaterThan(first.radius)
  cells[2].gx = 90
  expect(tools.connected(cells)).toBe(false)
  cells[2].gx = .5
  expect(()=>tools.layout(cells)).toThrow('coordinates')
})
