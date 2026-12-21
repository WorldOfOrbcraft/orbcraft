import {hexLattice, hexReach, type Hex, type HexOptions} from '../content/hex'
import {hexFiles} from './formats'
import {AgentFault, fields, record, type AgentData, type Prepare} from './contracts'

const fail = (message: string): never => {throw new AgentFault('invalid_input', message)}
const key = (h: Hex) => `${h.gx},${h.gy}`
const cell = (value: unknown, context: string): Hex => {
  if (!Array.isArray(value) || value.length !== 2 ||
      !value.every(n => Number.isSafeInteger(n) && Math.abs(n) <= 1000000)) return fail(`Invalid ${context} cell`)
  return {gx:value[0] || 0, gy:value[1] || 0}
}
const pair = (h: Hex): [number, number] => [h.gx, h.gy]

/** Cost to enter each cell defaults to 1. Zero is valid; maxVisited bounds expansion. */
export const prepareHex: Prepare = (input) => {
  record(input, 'hex')
  fields(input, ['offset', 'start', 'maxCost', 'maxVisited', 'blocked', 'costs'], 'hex')
  const offset = input.offset === undefined ? 'odd-q' : input.offset
  if (typeof offset !== 'string' || !['odd-q','even-q','odd-r','even-r'].includes(offset)) return fail('Invalid hex offset')
  const start = cell(input.start === undefined ? [0,0] : input.start, 'start')
  const budget = input.maxCost === undefined ? 4 : input.maxCost
  const maxVisited = input.maxVisited === undefined ? 1000 : input.maxVisited
  if (typeof budget !== 'number' || !Number.isFinite(budget) || budget < 0 || budget > 10000) return fail('maxCost must be between 0 and 10000')
  const maxCost = budget || 0
  if (typeof maxVisited !== 'number' || !Number.isSafeInteger(maxVisited) || maxVisited < 1 || maxVisited > 5000) return fail('maxVisited must be between 1 and 5000')
  const blockedInput = input.blocked === undefined ? [] : input.blocked
  const costsInput = input.costs === undefined ? [] : input.costs
  if (!Array.isArray(blockedInput) || blockedInput.length > 5000 ||
      !Array.isArray(costsInput) || costsInput.length > 5000) return fail('Invalid hex cell lists')
  const blocked = new Map<string, Hex>(), costs = new Map<string, number>(), costCells: [number, number, number][] = []
  for (const value of blockedInput) {
    const h = cell(value, 'blocked')
    if (blocked.has(key(h))) return fail('Duplicate blocked cell')
    blocked.set(key(h), h)
  }
  if (blocked.has(key(start))) return fail('Start cell is blocked')
  for (const value of costsInput) {
    if (!Array.isArray(value) || value.length !== 3) return fail('Invalid cost cell')
    const h = cell(value.slice(0,2), 'cost'), n = value[2]
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 10000 || costs.has(key(h))) return fail('Invalid or duplicate cell cost')
    costs.set(key(h), n || 0); costCells.push([h.gx,h.gy,n || 0])
  }
  const grid = hexLattice({offset: offset as HexOptions['offset'], size: 24})
  const reach = hexReach(grid, start, {maxCost, maxVisited,
    allowed: h => Math.abs(h.gx) <= 1000000 && Math.abs(h.gy) <= 1000000 && !blocked.has(key(h)),
    edgeCost: (_, h) => costs.get(key(h)) ?? 1})
  const makeScene = (): AgentData => ({offset, start:pair(start), maxCost, maxVisited,
    blocked:[...blocked.values()].map(pair), costs:costCells.map(c => [...c])})
  const scene = makeScene()
  const summary: AgentData = {status:reach.status, visited:reach.visited, ...(reach.next === undefined ? {} : {next:reach.next})}
  const probe = (at: readonly [number,number]): AgentData => {
    const h = cell(at, 'probe'), cost = reach.cost(h)
    if (cost !== undefined) return {status:'reachable', cost, route:reach.route(h)!.map(pair)}
    if (blocked.has(key(h))) return {status:'unreachable', reason:'blocked'}
    return reach.status === 'complete' ? {status:'unreachable', reason:'not-reached'} : {status:'unknown', reason:'visit-limit'}
  }
  let svgCache: string | undefined
  const svg = () => {
    if (svgCache !== undefined) return svgCache
    // Show blocked neighbours of settled cells; distant blocked cells do not inflate the view.
    const shownBlocked = new Map<string, Hex>()
    for (const h of reach.cells) for (const n of grid.neighbours(h)) {
      if (blocked.has(key(n))) shownBlocked.set(key(n), n)
    }
    const drawn = [...reach.cells, ...shownBlocked.values()]
    const centres = drawn.map(h => grid.centre(h)), xs = centres.map(p => p[0]), ys = centres.map(p => p[1])
    const left = Math.min(...xs) - 30, top = Math.min(...ys) - 30
    const width = Math.max(...xs) - left + 30, height = Math.max(...ys) - top + 30
    const polygon = (h: Hex, fill: string, label: string) => {
      const [x,y] = grid.centre(h), vertices = grid.ring(h).map(p => p.map(n => n.toFixed(2)).join(',')).join(' ')
      return `<polygon points="${vertices}" fill="${fill}" stroke="#52616b" stroke-width="1"/>` +
        `<text x="${x.toFixed(2)}" y="${(y+4).toFixed(2)}" text-anchor="middle" font-size="10" fill="#10212b">${label}</text>`
    }
    const cells = reach.cells.map(h => polygon(h, key(h) === key(start) ? '#7dcf93' : '#d8ecfa',
      key(h) === key(start) ? 'start' : String(Number(h.cost.toPrecision(4))))).join('')
    const obstacles = [...shownBlocked.values()].map(h => polygon(h, '#e8a6a6', '×')).join('')
    return svgCache = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${width} ${height}" role="img" aria-label="Hex reachability">` +
      `<rect x="${left}" y="${top}" width="${width}" height="${height}" fill="white"/>${cells}${obstacles}</svg>`
  }
  return {kind:'hex', scene, summary, files:hexFiles, probe,
    preview(mode) {
      if (mode !== 'single') throw new AgentFault('invalid_input', 'Hex supports single preview only')
      return {mimeType:'image/svg+xml', data:Buffer.from(svg()).toString('base64')}
    },
    async write(format, path) {
      if (format !== 'svg' && format !== 'json' && format !== 'csv') throw new AgentFault('invalid_input', 'Unsupported hex format')
      const data = format === 'svg' ? svg() : format === 'csv' ?
        'gx,gy,cost\n' + reach.cells.map(h => [h.gx, h.gy, h.cost].join(',')).join('\n') + '\n' : JSON.stringify({scene:makeScene(), summary,
        cells:reach.cells.map(h => ({at:pair(h), cost:h.cost}))}, null, 2)
      await (await import('node:fs/promises')).writeFile(path, data, {flag: 'wx'})
    }}
}
