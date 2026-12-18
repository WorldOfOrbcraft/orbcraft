import {expect, test} from 'bun:test'
import {lcg} from '../fixtures/random'
import {reliefSvg, type ReliefSvgInput, type ReliefSvgOptions} from '../../src/production/reliefSvg.ts'

// reliefSvg (docs/relief-svg.md): checked with a small XML reader and path reader written here, not with the writer's own helpers.

interface El {name: string; attrs: Record<string, string>; children: (El | string)[]}
const ENTITY = /&(?!(?:amp|lt|gt|quot|#39);)/
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ({amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'"})[e]!)

/** A strict reader for the subset the writer emits: prolog, elements with double-quoted attributes, escaped text. */
function parse(text: string): El {
  const open = /<([A-Za-z_][\w:.-]*)((?:\s+[A-Za-z_:][\w:.-]*="[^"<]*")*)\s*(\/?)>/y
  const close = /<\/([A-Za-z_][\w:.-]*)>/y
  let at = 0
  if (text.startsWith('<?xml')) at = text.indexOf('?>') + 2
  const root: El = {name: '#root', attrs: {}, children: []}
  const stack = [root]
  while (at < text.length) {
    if (text[at] === '<') {
      close.lastIndex = at
      const c = close.exec(text)
      if (c) {
        const top = stack.pop()!
        if (top.name !== c[1]) throw Error(`mismatched </${c[1]}> for <${top.name}>`)
        at = close.lastIndex
        continue
      }
      open.lastIndex = at
      const o = open.exec(text)
      if (!o) throw Error('bad markup at ' + at + ': ' + text.slice(at, at + 40))
      const attrs: Record<string, string> = {}
      for (const m of o[2].matchAll(/([A-Za-z_:][\w:.-]*)="([^"<]*)"/g)) {
        if (m[1] in attrs) throw Error('duplicate attribute ' + m[1])
        if (ENTITY.test(m[2])) throw Error('bad entity in ' + m[1])
        attrs[m[1]] = decode(m[2])
      }
      const el: El = {name: o[1], attrs, children: []}
      stack[stack.length - 1].children.push(el)
      if (!o[3]) stack.push(el)
      at = open.lastIndex
    } else {
      const next = text.indexOf('<', at), end = next < 0 ? text.length : next, s = text.slice(at, end)
      if (ENTITY.test(s) || s.includes('>')) throw Error('bad text ' + s.slice(0, 40))
      if (stack.length > 1) stack[stack.length - 1].children.push(decode(s))
      else if (s.trim()) throw Error('text outside the root')
      at = end
    }
  }
  if (stack.length !== 1) throw Error('unclosed ' + stack[stack.length - 1].name)
  if (root.children.filter(c => typeof c !== 'string').length !== 1) throw Error('one root element expected')
  return root.children.find(c => typeof c !== 'string') as El
}
const kids = (e: El) => e.children.filter((c): c is El => typeof c !== 'string')
const textOf = (e: El): string => e.children.map(c => typeof c === 'string' ? c : textOf(c)).join('')
function walk(e: El, f: (e: El) => void) {f(e); kids(e).forEach(k => walk(k, f))}
const byId = (root: El, id: string) => {let found: El | undefined; walk(root, e => {if (e.attrs.id === id) found = e}); return found}
const all = (root: El) => {const out: El[] = []; walk(root, e => out.push(e)); return out}

type Pt = [number, number]
interface Sub {pts: Pt[]; closed: boolean}
/** Path data as the writer emits it: M, l, h, v, H, V, z. */
function parsePath(d: string): Sub[] {
  const subs: Sub[] = []
  let cur: Sub | null = null, x = 0, y = 0
  for (const m of d.matchAll(/([MlhvHVz])([^MlhvHVz]*)/g)) {
    const cmd = m[1], nums = (m[2].match(/-?(?:\d*\.\d+|\d+)/g) ?? []).map(Number)
    if (cmd === 'M') {x = nums[0]; y = nums[1]; cur = {pts: [[x, y]], closed: false}; subs.push(cur)}
    else if (cmd === 'l') for (let i = 0; i < nums.length; i += 2) {x += nums[i]; y += nums[i + 1]; cur!.pts.push([x, y])}
    else if (cmd === 'h') {x += nums[0]; cur!.pts.push([x, y])}
    else if (cmd === 'v') {y += nums[0]; cur!.pts.push([x, y])}
    else if (cmd === 'H') {x = nums[0]; cur!.pts.push([x, y])}
    else if (cmd === 'V') {y = nums[0]; cur!.pts.push([x, y])}
    else if (cmd === 'z') {cur!.closed = true; x = cur!.pts[0][0]; y = cur!.pts[0][1]}
  }
  return subs
}
/** Even-odd containment in the closed subpaths of a path. */
function covers(d: string | undefined, x: number, y: number): boolean {
  if (!d) return false
  let inside = false
  for (const s of parsePath(d)) {
    if (!s.closed) continue
    for (let i = 0, j = s.pts.length - 1; i < s.pts.length; j = i++) {
      const [xi, yi] = s.pts[i], [xj, yj] = s.pts[j]
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
    }
  }
  return inside
}
const shoelace = (pts: Pt[]) => {let s = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1]; return s / 2}

interface Made {root: El; svg: string; details: any; at: (lon: number, lat: number) => Pt; d: (id: string) => string | undefined; layers: string[]}
function make(input: ReliefSvgInput, options: ReliefSvgOptions = {}): Made {
  const result = reliefSvg(input, {width: 900, ...options}), bytes = result.bytes, details = result.details as any
  const root = parse(bytes)
  const [west, south, east, north] = input.bounds, m = details.map, [kx, ky] = details.projection.pixelsPerDegree
  void east; void south
  return {
    root, svg: bytes, details,
    at: (lon, lat) => [m.left + (lon - west) * kx, m.top + (north - lat) * ky],
    d: id => byId(root, id)?.attrs.d,
    layers: kids(root).filter(e => e.name === 'g' && e.attrs['inkscape:groupmode'] === 'layer').map(e => e.attrs.id),
  }
}
function grid(w: number, h: number, f: (x: number, y: number, i: number, j: number) => number) {
  const out = new Float32Array(w * h)
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out[j * w + i] = f((i + 0.5) / w, (j + 0.5) / h, i, j)
  return out
}

test('the structure: ordered layer groups, safe markup, escaped credit and basis, exact byte count', () => {
  const w = 60, h = 40
  const heights = grid(w, h, (x, y) => 2500 * Math.exp(-((x - 0.7) ** 2 + (y - 0.4) ** 2) / 0.03) - 2000 * Math.exp(-((x - 0.25) ** 2 + (y - 0.6) ** 2) / 0.05) - 300)
  const ice = grid(w, h, (x, y) => (x - 0.7) ** 2 + (y - 0.4) ** 2 < 0.004 ? 900 : 0)
  const evil = `<script>alert(1)</script> & "quoted" 'apos' \u0000\u0007 x\ud800y ]]> <![CDATA[`
  const m = make({width: w, height: h, bounds: [10, 40, 40, 60], heights, ice}, {
    title: `Old <Earth> & "basins"\nline`, credit: evil, basis: ['Source A: <https://example.test/a?x=1&y=2>', 'Method B'],
  })
  const names = new Set(all(m.root).map(e => e.name))
  for (const bad of ['script', 'image', 'foreignObject', 'a', 'use', 'style', 'iframe', 'link', 'animate', 'set']) expect(names.has(bad)).toBe(false)
  for (const e of all(m.root)) for (const k of Object.keys(e.attrs)) {
    expect(k.startsWith('on')).toBe(false)
    expect(/href/i.test(k)).toBe(false)
  }
  expect(m.svg).not.toContain('url(')
  expect(m.svg.replace(/xmlns(?::\w+)?="[^"]*"/g, '')).not.toMatch(/<script|<!\[CDATA|\]\]>/)
  // The only attribute values with a scheme are the two namespaces; a URL in the basis is text, never a link.
  for (const e of all(m.root)) for (const [k, v] of Object.entries(e.attrs)) if (/https?:/.test(v)) expect(k.startsWith('xmlns')).toBe(true)
  expect(m.root.attrs.xmlns).toBe('http://www.w3.org/2000/svg')
  expect(m.root.attrs.viewBox).toBe(`0 0 ${m.root.attrs.width} ${m.root.attrs.height}`)
  expect(m.layers).toEqual(['background', 'sea', 'land', 'ice', 'contours', 'coastline', 'graticule', 'frame', 'contour-labels', 'scale-bar', 'legend', 'credit', 'basis', 'title'])
  // Text is decoded back to what was given, minus the characters XML forbids.
  expect(textOf(byId(m.root, 'credit')!)).toBe(`<script>alert(1)</script> & "quoted" 'apos' x\ufffdy ]]> <![CDATA[`)
  expect(textOf(byId(m.root, 'basis')!).replace(/\s+/g, ' ')).toContain('Source A: <https://example.test/a?x=1&y=2>')
  expect(textOf(byId(m.root, 'basis')!)).toContain('Method B')
  expect(textOf(byId(m.root, 'title')!)).toBe('Old <Earth> & "basins" line')
  expect(textOf(kids(m.root).find(e => e.name === 'title')!)).toBe('Old <Earth> & "basins" line')
  const meta = JSON.parse(textOf(kids(m.root).find(e => e.name === 'metadata')!))
  expect(meta.credit).toContain('<script>')
  expect(meta.basis).toHaveLength(2)
  expect(m.details.bytes).toBe(new TextEncoder().encode(m.svg).length)
  expect(m.details.credit).toBe(meta.credit)
  // Bands carry their bounds; every band path has a closed fill.
  const sea0 = byId(m.root, 'sea-0')!
  expect(sea0.attrs['data-max']).toBeDefined()
  expect(parsePath(sea0.attrs.d).every(s => s.closed)).toBe(true)
  const legend = byId(m.root, 'legend')!
  expect(textOf(legend)).toContain('Sea depth, m')
  expect(textOf(legend)).toContain('Elevation, m')
  expect(textOf(legend)).toContain('Ice thickness, m')
})

test('a long credit is wrapped in the drawing and kept whole in the metadata; a CJK one is wrapped too', () => {
  const credit = Array.from({length: 120}, (_, i) => `word${i}`).join(' ') + ' 数据来源：国家海洋数据中心，古地形重建由作者完成。'.repeat(8)
  const m = make({width: 4, height: 4, bounds: [0, 0, 10, 10], heights: [5, 5, 5, 5, -5, -5, -5, -5, 5, 5, 5, 5, -5, -5, -5, -5]}, {credit})
  const lines = kids(byId(m.root, 'credit')!).filter(e => e.name === 'text')
  expect(lines.length).toBeLessThanOrEqual(4)
  expect(textOf(lines[lines.length - 1]).endsWith('\u2026')).toBe(true)
  expect(JSON.parse(textOf(kids(m.root).find(e => e.name === 'metadata')!)).credit.length).toBe(credit.length)
  expect(m.details.warnings.some((w: string) => w.includes('credit is longer'))).toBe(true)
  const none = make({width: 2, height: 2, bounds: [0, 0, 1, 1], heights: [1, 2, 3, 4]})
  expect(none.details.credit).toBeNull()
  expect(none.details.warnings.some((w: string) => w.includes('no credit'))).toBe(true)
  expect(byId(none.root, 'credit')).toBeUndefined()
})

test('plane geometry: east bound beyond 180, mid-latitude scale, ticks wrapped to ±180', () => {
  const heights = grid(30, 20, (x, y) => (x < 0.5 ? -800 : 400) + 50 * y)
  const m = make({width: 30, height: 20, bounds: [170, -10, 200, 10], heights})
  expect(m.details.projection.standardParallelDeg).toBe(0)
  expect(m.details.map.height / m.details.map.width).toBeCloseTo(20 / 30, 6)
  const labels = textOf(byId(m.root, 'tick-labels')!)
  expect(labels).toContain('180\u00b0')
  expect(labels).toContain('178\u00b0W')
  expect(labels).toContain('0\u00b0')
  expect(labels).toContain('2\u00b0N')
  expect(labels).toContain('2\u00b0S')
  expect(labels).not.toMatch(/18[2-9]\u00b0E/)
  const north = make({width: 30, height: 20, bounds: [0, 60, 30, 70], heights})
  expect(north.details.projection.standardParallelDeg).toBe(65)
  expect(north.details.map.height / north.details.map.width).toBeCloseTo(10 / 30 / Math.cos(65 * Math.PI / 180), 6)
  const [kx, ky] = north.details.projection.pixelsPerDegree
  expect(kx / ky).toBeCloseTo(Math.cos(65 * Math.PI / 180), 9)
  // The scale bar is true along the standard parallel: its label km against its pixels.
  const bar = kids(byId(north.root, 'scale-bar')!).filter(e => e.name === 'rect'), half = Number(bar[0].attrs.width)
  const km = Number(textOf(byId(north.root, 'scale-bar')!).match(/(\d+) km/)![1])
  const kmPerPx = north.details.projection.metresPerPixelEast / 1000
  expect(Math.abs(2 * half * kmPerPx / km - 1)).toBeLessThan(1e-3)
  const fixed = make({width: 30, height: 20, bounds: [0, 60, 30, 70], heights}, {standardParallel: 0})
  expect(fixed.details.map.height / fixed.details.map.width).toBeCloseTo(10 / 30, 6)
})

test('the coast sits where the height crosses zero, between cell centres, and the layers meet there', () => {
  const heights = grid(40, 20, (x) => x < 0.5 ? -100 : 300)
  // Water node -100 m at lon 19.5, land node +300 m at 20.5: linear height crosses zero a quarter of the way: 19.75.
  const m = make({width: 40, height: 20, bounds: [0, 0, 40, 20], heights})
  const coast = parsePath(m.d('coast')!)
  expect(coast).toHaveLength(1)
  const [x0, yTop] = m.at(19.75, 20), yBottom = m.at(19.75, 0)[1]
  for (const [x] of coast[0].pts) expect(Math.abs(x - x0)).toBeLessThan(0.06)
  const ys = coast[0].pts.map(p => p[1])
  expect(Math.min(...ys)).toBeCloseTo(yTop, 1)
  expect(Math.max(...ys)).toBeCloseTo(yBottom, 1)
  const [sx, sy] = m.at(10, 10), [lx, ly] = m.at(30, 10)
  expect(covers(m.d('sea-0'), sx, sy) || covers(m.d('sea-1'), sx, sy)).toBe(true)
  expect(covers(m.d('sea-0'), lx, ly)).toBe(false)
  expect(covers(m.d('land-0'), lx, ly)).toBe(true)
  expect(covers(m.d('land-0'), sx, sy)).toBe(false)
  // The region outline is closed by the paths themselves: the base sea touches the left edge.
  const base = parsePath(m.d('sea-0')!)[0].pts
  expect(Math.min(...base.map(p => p[0]))).toBeCloseTo(m.at(0, 0)[0], 1)
  expect(m.details.cells).toMatchObject({sea: 400, lake: 0, land: 400, exposed: 0, ice: 0})
})

test('holes: an enclosed lake is a hole in the land and its own filled layer; a big enclosed basin stays sea', () => {
  const w = 60, h = 60
  const heights = grid(w, h, () => 200)
  const water = new Uint8Array(w * h)
  for (let j = 25; j < 35; j++) for (let i = 25; i < 35; i++) water[j * w + i] = 1
  const lake = make({width: w, height: h, bounds: [0, 0, 60, 60], heights, water})
  expect(lake.details.cells).toMatchObject({lake: 100, sea: 0, land: 3500})
  expect(lake.layers).toContain('lakes')
  expect(lake.layers).not.toContain('sea')
  const [cx, cy] = lake.at(30, 30), [ox, oy] = lake.at(10, 10)
  expect(covers(lake.d('land-0'), ox, oy)).toBe(true)
  expect(covers(lake.d('land-0'), cx, cy)).toBe(false)
  expect(covers(lake.d('lake'), cx, cy)).toBe(true)
  expect(covers(lake.d('lake'), ox, oy)).toBe(false)
  expect(parsePath(lake.d('land-0')!).length).toBeGreaterThanOrEqual(2)
  expect(parsePath(lake.d('lake-shore')!)[0].closed).toBe(true)
  // 40 × 40 of 3600 cells is over 4 %: a sea, even if enclosed.
  const big = new Uint8Array(w * h)
  for (let j = 10; j < 50; j++) for (let i = 10; i < 50; i++) big[j * w + i] = 1
  const sea = make({width: w, height: h, bounds: [0, 0, 60, 60], heights, water: big})
  expect(sea.details.cells).toMatchObject({sea: 1600, lake: 0})
  expect(sea.layers).not.toContain('lakes')
  // And the fraction is the caller's to set.
  expect(make({width: w, height: h, bounds: [0, 0, 60, 60], heights, water: big}, {lakeMaxFraction: 0.5}).details.cells).toMatchObject({lake: 1600, sea: 0})
  // A water body on the region's outline is never a lake, however small.
  const edge = new Uint8Array(w * h)
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) edge[j * w + i] = 1
  expect(make({width: w, height: h, bounds: [0, 0, 60, 60], heights, water: edge}).details.cells).toMatchObject({sea: 9, lake: 0})
})

test('a lake above sea level and a basin below it follow the mask, not the sign of the height', () => {
  const w = 40, h = 20
  const heights = grid(w, h, (x) => x < 0.5 ? 150 : -60)
  const water = new Uint8Array(w * h)
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) water[j * w + i] = i < 20 ? 1 : 0
  const m = make({width: w, height: h, bounds: [0, 0, 40, 20], heights, water})
  // Left half: water at +150 m (mask wins). Right half: dry at -60 m.
  expect(m.details.cells).toMatchObject({sea: 400, land: 400})
  const [lx, ly] = m.at(10, 10), [rx, ry] = m.at(30, 10)
  const sea = ['sea-0', 'sea-1', 'sea-2'].map(id => m.d(id))
  expect(sea.some(d => covers(d, lx, ly))).toBe(true)
  expect(sea.some(d => covers(d, rx, ry))).toBe(false)
  expect(covers(m.d('land-0'), rx, ry)).toBe(true)
})

test('exposed seabed is dry whatever the water mask says, in its own layer with its own colours', () => {
  const w = 40, h = 20
  const heights = grid(w, h, (x) => x < 0.5 ? -400 : -150)
  const exposed = new Uint8Array(w * h)
  for (let j = 0; j < h; j++) for (let i = 20; i < w; i++) exposed[j * w + i] = 1
  const water = new Uint8Array(w * h).fill(1)
  const m = make({width: w, height: h, bounds: [0, 0, 40, 20], heights, water, exposed})
  expect(m.layers).toContain('dry-seabed')
  const [lx, ly] = m.at(10, 10), [rx, ry] = m.at(30, 10)
  expect(covers(m.d('dry-seabed-0'), rx, ry)).toBe(true)
  expect(covers(m.d('dry-seabed-0'), lx, ly)).toBe(false)
  expect(covers(m.d('sea-0'), rx, ry)).toBe(false)
  expect(m.details.cells).toMatchObject({sea: 400, exposed: 400, land: 0})
  const seabed = byId(m.root, 'dry-seabed-0')!.attrs.fill, land = make({width: w, height: h, bounds: [0, 0, 40, 20], heights: grid(w, h, () => 100)}).root
  expect(seabed).not.toBe(byId(land, 'land-0')!.attrs.fill)
  // Exposed seabed lies over the dry base of the map, so the land layer needs no hole for it.
  expect(covers(m.d('land-0'), rx, ry)).toBe(true)
})

test('ice: one metre or more, by thickness class, with an edge; thinner is no ice', () => {
  const w = 40, h = 20
  const heights = grid(w, h, () => 800)
  const ice = new Float32Array(w * h)
  for (let j = 0; j < h; j++) {ice[j * w + 5] = 0.5; for (let i = 10; i < 20; i++) ice[j * w + i] = 3; for (let i = 25; i < 35; i++) ice[j * w + i] = 2600}
  const m = make({width: w, height: h, bounds: [0, 0, 40, 20], heights, ice})
  expect(m.details.cells.ice).toBe(400)
  const thin = m.at(15, 10), thick = m.at(30, 10), faint = m.at(5.5, 10), none = m.at(22, 10)
  expect(covers(m.d('ice-0'), thin[0], thin[1])).toBe(true)
  expect(covers(m.d('ice-2'), thin[0], thin[1])).toBe(false)
  expect(covers(m.d('ice-2'), thick[0], thick[1])).toBe(true)
  expect(covers(m.d('ice-0'), faint[0], faint[1])).toBe(false)
  expect(covers(m.d('ice-0'), none[0], none[1])).toBe(false)
  expect(byId(m.root, 'ice-0')!.attrs.stroke).toBeDefined()
  expect(Number(byId(m.root, 'ice-2')!.attrs['fill-opacity'])).toBeGreaterThan(Number(byId(m.root, 'ice-0')!.attrs['fill-opacity']))
})

test('missing cells: a no-data layer on top, no gap under it, and a map with nothing valid still renders', () => {
  const w = 40, h = 30
  const heights = grid(w, h, (x) => x < 0.5 ? -500 : 700)
  for (let j = 10; j < 14; j++) for (let i = 10; i < 16; i++) heights[j * w + i] = NaN
  for (let j = 10; j < 14; j++) for (let i = 30; i < 36; i++) heights[j * w + i] = -32768
  for (let j = 20; j < 22; j++) heights[j * w + 2] = Infinity
  const m = make({width: w, height: h, bounds: [0, 0, 40, 30], heights, noData: -32768})
  expect(m.details.grid.missing).toBe(24 + 24 + 2)
  expect(m.layers.indexOf('no-data')).toBeGreaterThan(m.layers.indexOf('coastline'))
  const a = m.at(13, 18), b = m.at(33, 18), c = m.at(25, 15)
  expect(covers(m.d('no-data-area'), a[0], a[1])).toBe(true)
  expect(covers(m.d('no-data-area'), b[0], b[1])).toBe(true)
  expect(covers(m.d('no-data-area'), c[0], c[1])).toBe(false)
  // Under the patches the ground carries on from the nearest valid cells.
  expect(['sea-0', 'sea-1', 'sea-2'].some(id => covers(m.d(id), a[0], a[1]))).toBe(true)
  expect(covers(m.d('land-0'), b[0], b[1])).toBe(true)
  expect(textOf(byId(m.root, 'legend')!)).toContain('No data')
  const none = make({width: 5, height: 5, bounds: [0, 0, 5, 5], heights: new Float32Array(25).fill(NaN)})
  expect(none.layers).toContain('no-data')
  expect(none.layers).not.toContain('sea')
  expect(none.details.warnings.some((s: string) => s.includes('no valid height'))).toBe(true)
  const a2 = none.at(2.5, 2.5)
  expect(covers(none.d('no-data-area'), a2[0], a2[1])).toBe(true)
})

test('levels: custom thresholds split the bands and set the contour lines; zero is the coast, not a contour', () => {
  const w = 80, h = 40
  const heights = grid(w, h, (x, y) => -3000 + 5000 * x + 400 * y)
  const m = make({width: w, height: h, bounds: [0, 0, 80, 40], heights}, {levels: [500, -1000, -200, -1000, 0, 5000, 1500]})
  expect(m.details.levels).toEqual([-1000, -200, 0, 500, 1500, 5000])
  const sea = kids(byId(m.root, 'sea')!)
  expect(sea.map(e => [e.attrs['data-min'], e.attrs['data-max']])).toEqual([[undefined, '-1000'], ['-1000', '-200'], ['-200', undefined]] as any)
  const land = kids(byId(m.root, 'land')!)
  expect(land.map(e => e.attrs['data-min'])).toEqual([undefined, '500', '1500'] as any)
  const lines = all(m.root).filter(e => e.attrs['data-level'] !== undefined).map(e => e.attrs['data-level'])
  expect([...new Set(lines)].sort()).toEqual(['-1000', '-200', '1500', '500'])
  // The stack is gap-free: each band is inside the one below, so the deepest class is the whole sea.
  const deep = m.at(0.5, 20), shallow = m.at(44, 30)
  expect(covers(m.d('sea-0'), shallow[0], shallow[1])).toBe(true)
  expect(covers(m.d('sea-0'), deep[0], deep[1])).toBe(true)
  expect(covers(m.d('sea-2'), shallow[0], shallow[1])).toBe(true)
  expect(covers(m.d('sea-2'), deep[0], deep[1])).toBe(false)
})

test('default levels are fine, ascending, round, and follow the relief of the region', () => {
  const deep = make({width: 40, height: 20, bounds: [0, 0, 40, 20], heights: grid(40, 20, x => -9500 + 17000 * x)}).details.levels as number[]
  expect(deep).toEqual([...deep].sort((a, b) => a - b))
  expect(deep).toContain(-1000)
  expect(deep).toContain(4000)
  expect(deep).not.toContain(0)
  expect(Math.max(...deep)).toBeLessThan(7500)
  expect(Math.min(...deep)).toBeGreaterThan(-9500)
  const flat = make({width: 40, height: 20, bounds: [0, 0, 40, 20], heights: grid(40, 20, x => -40 + 80 * x)}).details.levels as number[]
  expect(flat.length).toBeGreaterThanOrEqual(6)
  expect(Math.max(...flat)).toBeLessThan(40)
  expect(Math.min(...flat)).toBeGreaterThan(-40)
  const same = make({width: 8, height: 8, bounds: [0, 0, 8, 8], heights: new Float32Array(64).fill(12)})
  expect(same.layers).toContain('land')
  expect(same.layers).not.toContain('sea')
})

test('accuracy: the land of a cone has the cone\'s area, and the pen error stays under its tolerance', () => {
  const w = 200, h = 200
  const heights = grid(w, h, (_x, _y, i, j) => 500 - 10 * Math.hypot(i + 0.5 - 100, j + 0.5 - 100))
  const m = make({width: w, height: h, bounds: [0, 0, 20, 20], heights}, {levels: [100, 300]})
  const [kx, ky] = m.details.projection.pixelsPerDegree
  const rings = parsePath(m.d('land-0')!).filter(s => s.closed)
  expect(rings).toHaveLength(1)
  // The coast is the 0 m line: radius 50 cells = 5°. Area in square degrees from the pixels.
  const area = Math.abs(shoelace(rings[0].pts)) / (kx * ky)
  expect(Math.abs(area / (Math.PI * 25) - 1)).toBeLessThan(0.01)
  // Every vertex is 5° from the centre, within the pen's tolerance and rounding.
  const [cx, cy] = m.at(10, 10)
  for (const [x, y] of rings[0].pts) expect(Math.abs(Math.hypot((x - cx) / kx, (y - cy) / ky) - 5) * Math.min(kx, ky)).toBeLessThan(0.5)
  // Tighter pen, more points, same area; coarser pen, fewer points.
  const fine = make({width: w, height: h, bounds: [0, 0, 20, 20], heights}, {levels: [100, 300], tolerancePx: 0})
  const coarse = make({width: w, height: h, bounds: [0, 0, 20, 20], heights}, {levels: [100, 300], tolerancePx: 2})
  expect(fine.details.layers.land.points).toBeGreaterThan(m.details.layers.land.points)
  expect(coarse.details.layers.land.points).toBeLessThan(m.details.layers.land.points)
  expect(Math.abs(shoelace(parsePath(fine.d('land-0')!)[0].pts) / shoelace(rings[0].pts) - 1)).toBeLessThan(0.005)
})

test('labels: contour labels turn along their line and never upside down; the options switch the extras off', () => {
  const heights = grid(80, 40, (x, y) => -4000 + 9000 * x + 600 * y)
  const m = make({width: 80, height: 40, bounds: [0, 0, 80, 40], heights})
  const labels = kids(byId(m.root, 'contour-labels')!)
  expect(labels.length).toBeGreaterThan(2)
  for (const t of labels) {
    const a = Number(t.attrs.transform.match(/rotate\((-?[\d.]+)\)/)![1])
    expect(a).toBeGreaterThan(-90.01)
    expect(a).toBeLessThanOrEqual(90.01)
    expect(textOf(t)).toMatch(/^\u2212?\d+(\.\d+)? m$/)
  }
  const plain = make({width: 80, height: 40, bounds: [0, 0, 80, 40], heights}, {contours: false, graticule: false, legend: false})
  expect(plain.layers).not.toContain('contours')
  expect(plain.layers).not.toContain('contour-labels')
  expect(plain.layers).not.toContain('graticule')
  expect(plain.layers).not.toContain('legend')
  expect(plain.layers).toContain('coastline')
  expect(make({width: 80, height: 40, bounds: [0, 0, 80, 40], heights}, {contourLabels: false}).layers).not.toContain('contour-labels')
})

test('the byte budget: coarser pen and less detail until it fits, each step named; an impossible cap says so', () => {
  const w = 300, h = 200
  const rough = grid(w, h, (x, y, i, j) => 1500 * Math.sin(x * 14) * Math.cos(y * 11) + 400 * Math.sin(i * 0.9) * Math.cos(j * 0.7))
  const full = reliefSvg({width: w, height: h, bounds: [0, 0, 30, 20], heights: rough}, {width: 1200})
  expect(full.details.degraded).toEqual([])
  expect(full.details.overBudget).toBe(false)
  const cap = Math.round((full.details.bytes as number) / 3)
  const fit = reliefSvg({width: w, height: h, bounds: [0, 0, 30, 20], heights: rough}, {width: 1200, maxBytes: cap})
  expect((fit.details.degraded as string[]).length).toBeGreaterThan(0)
  expect(fit.details.bytes).toBe(new TextEncoder().encode(fit.bytes).length)
  expect(fit.details.overBudget).toBe((fit.details.bytes as number) > cap)
  expect(fit.details.bytes as number).toBeLessThan(full.details.bytes as number)
  expect(() => parse(fit.bytes)).not.toThrow()
  const tiny = reliefSvg({width: w, height: h, bounds: [0, 0, 30, 20], heights: rough}, {width: 1200, maxBytes: 4096})
  expect(tiny.details.overBudget).toBe(true)
  expect((tiny.details.degraded as string[]).at(-1)).toMatch(/tolerance 4 px|whole pixels|thinned/)
  expect(() => parse(tiny.bytes)).not.toThrow()
  // A budget the first pass meets changes nothing.
  expect(reliefSvg({width: w, height: h, bounds: [0, 0, 30, 20], heights: rough}, {width: 1200, maxBytes: 8e6}).bytes).toBe(full.bytes)
})

test('inputs are not modified, and the same input gives the same bytes', () => {
  const w = 50, h = 30
  const heights = grid(w, h, (x, y) => 1800 * Math.sin(x * 9) - 400 + 300 * y)
  heights[7] = NaN
  const water = new Uint8Array(w * h).map((_, i) => heights[i] < 0 ? 1 : 0)
  const exposed = new Uint8Array(w * h).map((_, i) => i % 11 === 0 ? 1 : 0)
  const ice = grid(w, h, x => x > 0.8 ? 40 : 0)
  const bounds = Object.freeze([-20, 30, 10, 50] as const)
  const snapshot = [heights, water, exposed, ice].map(a => Uint8Array.from(new Uint8Array(a.buffer)))
  const input = {width: w, height: h, bounds, heights, water, exposed, ice}
  const a = reliefSvg(input, {credit: 'x'}).bytes, b = reliefSvg(input, {credit: 'x'}).bytes
  expect(a).toBe(b)
  expect([heights, water, exposed, ice].map(x => Uint8Array.from(new Uint8Array(x.buffer)))).toEqual(snapshot)
  // Plain arrays and typed arrays of other kinds read the same.
  const plain = reliefSvg({width: w, height: h, bounds, heights: Array.from(heights), water: Array.from(water), exposed: Array.from(exposed), ice: Array.from(ice)}, {credit: 'x'}).bytes
  expect(plain).toBe(a)
})

test('bad inputs throw RangeError with the reason', () => {
  const ok: ReliefSvgInput = {width: 2, height: 2, bounds: [0, 0, 1, 1], heights: [0, 0, 0, 0]}
  expect(() => reliefSvg(ok)).not.toThrow()
  for (const bad of [
    {...ok, width: 0}, {...ok, width: 1.5}, {...ok, heights: [0, 0, 0]}, {...ok, water: [1]}, {...ok, exposed: [1]}, {...ok, ice: [1]},
    {...ok, bounds: [1, 0, 0, 1] as const}, {...ok, bounds: [0, 1, 1, 0] as const}, {...ok, bounds: [0, -91, 1, 1] as const}, {...ok, bounds: [0, 0, 1, 91] as const},
    {...ok, bounds: [0, 0, 361, 1] as const}, {...ok, bounds: [0, 0, NaN, 1] as const}, {...ok, bounds: [0, 0, 1] as never},
  ]) expect(() => reliefSvg(bad)).toThrow(RangeError)
  for (const options of [{width: 100}, {width: 800.5}, {maxBytes: 10}, {precision: 4}, {tolerancePx: -1}, {radiusM: 0}, {lakeMaxFraction: 2}, {levels: [1, NaN]}]) {
    expect(() => reliefSvg(ok, options)).toThrow(RangeError)
  }
  // A longitude span of exactly 360 is fine; a thin polar band is a very wide map, not a broken one.
  expect(() => reliefSvg({width: 4, height: 4, bounds: [-180, -90, 180, 90], heights: new Float32Array(16)})).not.toThrow()
  expect(() => reliefSvg({width: 4, height: 4, bounds: [0, 89.5, 360, 90], heights: new Float32Array(16)})).not.toThrow()
  // An extreme sliver cannot be drawn at any sensible size.
  expect(() => reliefSvg({width: 4, height: 4, bounds: [0, 10, 360, 10.001], heights: new Float32Array(16)})).toThrow(RangeError)
})

test('near view: a million cells, default levels, in seconds, within the budget, with exact layers', () => {
  const w = 1024, h = 512
  const bounds = [112.5, 20, 122.5, 25] as const
  const heights = grid(w, h, (x, y, i, j) => {
    let v = 1800 * Math.sin(x * 7 + y * 3) * Math.cos(y * 5) - 200
    for (let o = 1; o < 6; o++) v += (900 / o) * Math.sin(i * 0.05 * o + j * 0.043 * o + o) * Math.cos(j * 0.037 * o - i * 0.021 * o)
    return v
  })
  const started = performance.now()
  const result = reliefSvg({width: w, height: h, bounds, heights}, {width: 2400, credit: 'test', basis: 'synthetic'})
  const bytes = result.bytes, details = result.details as any
  const ms = performance.now() - started
  expect(details.overBudget).toBe(false)
  expect(details.degraded).toEqual([])
  expect(details.bytes as number).toBeLessThan(8e6)
  expect(details.bytes).toBe(new TextEncoder().encode(bytes).length)
  expect(ms).toBeLessThan(20000)
  expect(details.layers.coastline.points).toBeGreaterThan(1000)
  expect(details.grid.cellPx[0]).toBeGreaterThan(1.5)
  expect(() => parse(bytes)).not.toThrow()
})

test('odd inputs never write NaN or broken markup: tiny and huge regions, one cell, random masks, holes in the data', () => {
  const rand = lcg(12345)
  const cases: ReliefSvgInput[] = [
    {width: 1, height: 1, bounds: [10, 10, 10.05, 10.04], heights: [3]},
    {width: 1, height: 1, bounds: [-180, -90, 180, 90], heights: [-3]},
    {width: 3, height: 2, bounds: [179.9, -0.1, 180.3, 0.1], heights: [1, -1, 1, -1, 1, -1]},
    {width: 2, height: 2, bounds: [-10, 85, 30, 90], heights: [100, -100, -100, 100], ice: [5, 5, 5, 5]},
    {width: 2, height: 2, bounds: [0, -90, 360, -80], heights: [1e9, -1e9, 0, 0]},
  ]
  for (let k = 0; k < 24; k++) {
    const w = 1 + Math.floor(rand() * 40), h = 1 + Math.floor(rand() * 40), n = w * h
    const west = rand() * 360 - 200, south = rand() * 150 - 80
    cases.push({
      width: w, height: h, bounds: [west, south, west + 0.05 + rand() * 100, Math.min(90, south + 0.05 + rand() * 30)],
      heights: Array.from({length: n}, () => rand() < 0.1 ? NaN : (rand() - 0.5) * 12000),
      water: rand() < 0.5 ? Uint8Array.from({length: n}, () => rand() < 0.4 ? 1 : 0) : undefined,
      exposed: rand() < 0.5 ? Uint8Array.from({length: n}, () => rand() < 0.2 ? 1 : 0) : undefined,
      ice: rand() < 0.5 ? Array.from({length: n}, () => rand() < 0.2 ? rand() * 3000 : 0) : undefined,
    })
  }
  for (const input of cases) {
    const {bytes, details} = reliefSvg(input, {credit: 'c', width: 700})
    expect(bytes).not.toMatch(/NaN|undefined|Infinity|null"/)
    expect(() => parse(bytes)).not.toThrow()
    expect(details.bytes).toBe(new TextEncoder().encode(bytes).length)
    for (const path of bytes.matchAll(/ d="([^"]*)"/g)) expect(path[1]).not.toMatch(/[^MlhvHVz0-9. \-]/)
  }
})
