import {hexLattice, hexRoute, type Hex, type HexRouteOptions} from '../../src/content/hex'

const grid = hexLattice({offset: 'odd-q', size: 1})
const start = {gx: -30, gy: 0}, goal = {gx: 30, gy: 0}
const allowed = ({gx, gy}: Hex) => gx !== 0 || gy === -12 || gy === 14
const edgeCost = (_from: Hex, to: Hex) => 1 + Math.abs((to.gx * 13 + to.gy * 17) % 11) / 4

function measure(label: string, options: HexRouteOptions) {
  let route = hexRoute(grid, start, goal, options)
  for (let i = 0; i < 6; i++) route = hexRoute(grid, start, goal, options)
  const times = Array.from({length: 21}, () => {
    const time = performance.now()
    route = hexRoute(grid, start, goal, options)
    return performance.now() - time
  }).sort((a, b) => a - b)
  if (route.status !== 'found') throw Error(`Expected a route, got ${route.status}`)
  console.log(`${label}: ${times[10].toFixed(2)} ms median, cost ${route.cost}, ${route.path.length - 1} steps, ${route.visited} visited`)
}

const bounds = {maxRange: 76, maxVisited: 18000, allowed}
measure('unit costs', bounds)
measure('weighted costs', {...bounds, edgeCost})
