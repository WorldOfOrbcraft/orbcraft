import {expect, test} from 'bun:test'
import {orbitSvg, orbitSvgLimits, type OrbitSvgBody, type OrbitSvgInput} from '../../src/production/orbitSvg'

interface Node {name: string; attributes: Record<string, string>; children: Node[]; text: string}

/** A strict XML reader for the subset a standalone SVG may use. Throws on anything not well formed. */
function parseXml(text: string): Node {
  const root: Node = {name: '#document', attributes: {}, children: [], text: ''}
  const stack: Node[] = [root]
  let at = 0
  const fail = (message: string): never => { throw new Error(`${message} at ${at}`) }
  while (at < text.length) {
    if (text[at] !== '<') {
      const end = text.indexOf('<', at)
      const chunk = text.slice(at, end < 0 ? text.length : end)
      if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i.test(chunk)) fail('bad entity')
      if (stack.length === 1 && chunk.trim()) fail('text outside the root element')
      stack.at(-1)!.text += chunk
      at += chunk.length
      continue
    }
    if (text.startsWith('<!--', at) || text.startsWith('<![CDATA[', at) || text.startsWith('<!', at) || text.startsWith('<?', at)) {
      fail('markup declarations, comments and processing instructions are not allowed')
    }
    if (text[at + 1] === '/') {
      const close = /^<\/([A-Za-z][\w:-]*)\s*>/.exec(text.slice(at))
      if (!close) fail('bad end tag')
      const open = stack.pop()
      if (!open || open.name !== close![1]) fail(`mismatched </${close![1]}>`)
      at += close![0].length
      continue
    }
    const head = /^<([A-Za-z][\w:-]*)/.exec(text.slice(at))
    if (!head) fail('bad start tag')
    const node: Node = {name: head![1]!, attributes: {}, children: [], text: ''}
    at += head![0].length
    for (;;) {
      const space = /^\s+/.exec(text.slice(at))
      if (space) at += space[0].length
      if (text.startsWith('/>', at)) { at += 2; stack.at(-1)!.children.push(node); break }
      if (text[at] === '>') { at += 1; stack.at(-1)!.children.push(node); stack.push(node); break }
      if (!space) fail('attribute needs whitespace before it')
      const attribute = /^([A-Za-z][\w:-]*)="([^"<]*)"/.exec(text.slice(at))
      if (!attribute) fail('bad attribute')
      if (attribute![1]! in node.attributes) fail(`duplicate attribute ${attribute![1]}`)
      node.attributes[attribute![1]!] = attribute![2]!
      at += attribute![0].length
    }
  }
  if (stack.length !== 1) fail('unclosed element')
  if (root.children.length !== 1) fail('exactly one root element is required')
  return root.children[0]!
}
function all(node: Node, out: Node[] = []): Node[] {
  out.push(node)
  for (const child of node.children) all(child, out)
  return out
}
const find = (node: Node, id: string) => all(node).find(item => item.attributes.id === id)
const numbers = (d: string) => (d.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi) ?? []).map(Number)

const planet = {color: '#3a78c8', accent: '#9fd0ff', shadow: '#10244a'}
const scene = (): OrbitSvgInput => ({
  width: 640, height: 360, title: 'Test <scene> & "more"', description: 'two worlds', background: '#050912',
  bodies: [
    {x: 200, y: 180, radius: 60, depth: 5, ...planet, rings: true},
    {x: 330, y: 150, radius: 40, depth: -2, color: '#c99a3e', accent: '#ffe9a4', shadow: '#4a3010'},
    {x: 450, y: 200, radius: 30, color: '#ffd37a', accent: '#fff5d0', shadow: '#c8601e', kind: 'star', light: [0.5, -0.5, 0.7]},
    {x: 500, y: 100, radius: 11, kind: 'fragment', angle: 0.7, seed: 99, ...planet},
    {x: 300, y: 300, radius: 50, ...planet, tiles: [
      {x: 280, y: 300, radius: 26, ...planet, turn: 2},
      {x: 326, y: 300, radius: 26, color: '#aa6633', accent: '#ffcc99', shadow: '#331a0a', turn: 1, angle: 0.3},
    ]},
    {x: -900, y: 5000, radius: 20, ...planet},
  ],
  cells: [{x: 60, y: 300, radius: 22, ...planet}, {x: 9000, y: 9000, radius: 22, ...planet}],
  forecasts: [
    {points: [[0, 0], [100, 50], [220, 120], [1e6, 1e6]], color: '#ffb467ab'},
    {points: [[0, 350], [640, 350]], color: '#8ee6e4', width: 2, dash: null},
    {points: [[10, 10]], color: '#ffffff'},
  ],
})

test('serialises a parseable standalone SVG with named editable groups and no script, links, text labels or bitmap', () => {
  const text = orbitSvg(scene())
  const root = parseXml(text)
  expect(root.name).toBe('svg')
  expect(root.attributes).toMatchObject({xmlns: 'http://www.w3.org/2000/svg', width: '640', height: '360', viewBox: '0 0 640 360', role: 'img'})
  const elements = new Set(all(root).map(node => node.name))
  expect([...elements].sort()).toEqual(['circle', 'defs', 'desc', 'g', 'linearGradient', 'path', 'radialGradient', 'rect', 'stop', 'svg', 'title'])
  for (const node of all(root)) {
    for (const name of Object.keys(node.attributes)) expect(name).not.toMatch(/^on|href|^style$|^src$/i)
    if (!['title', 'desc'].includes(node.name)) expect(node.text.trim()).toBe('')
  }
  expect(text).not.toMatch(/<script|javascript:|<image|<use|<foreignObject|data:|https?:\/\/(?!www\.w3\.org\/2000\/svg")/i)
  const title = find(root, 'orbit-title')!
  expect(title.text).toBe('Test &lt;scene&gt; &amp; &quot;more&quot;')
  expect(root.attributes['aria-labelledby']).toBe('orbit-title orbit-desc')
  expect(find(root, 'orbit-desc')!.text).toBe('two worlds')
  expect(root.children.map(node => node.attributes.id ?? node.name)).toEqual(
    ['orbit-title', 'orbit-desc', 'defs', 'background', 'halos', 'forecasts', 'bodies', 'assemblies', 'fragments', 'cells'])
})

test('every gradient reference resolves, ids are unique and equal paints share one gradient', () => {
  const root = parseXml(orbitSvg(scene()))
  const nodes = all(root)
  const ids = nodes.map(node => node.attributes.id).filter((id): id is string => !!id)
  expect(new Set(ids).size).toBe(ids.length)
  const references = nodes.flatMap(node => Object.values(node.attributes).flatMap(value => [...value.matchAll(/url\(#([^)]+)\)/g)].map(match => match[1]!)))
  expect(references.length).toBeGreaterThan(5)
  for (const id of references) expect(ids).toContain(id)
  const defs = nodes.find(node => node.name === 'defs')!
  const unused = defs.children.filter(gradient => !references.includes(gradient.attributes.id!))
  expect(unused).toEqual([])
  const twice = parseXml(orbitSvg({width: 100, height: 100, bodies: [{x: 30, y: 50, radius: 10, ...planet}, {x: 70, y: 50, radius: 10, ...planet}]}))
  const discFills = all(twice).filter(node => node.attributes['data-part'] === 'disc').map(node => node.attributes.fill)
  expect(new Set(discFills).size).toBe(1)
})

test('bodies are drawn far to near, with rings split around the disc and each layer in its own group', () => {
  const root = parseXml(orbitSvg(scene()))
  const bodies = find(root, 'bodies')!.children
  expect(bodies.map(node => node.attributes.id)).toEqual(['body-2', 'body-3', 'body-1'])
  expect(bodies.map(node => node.attributes['data-kind'])).toEqual(['world', 'star', 'world'])
  const ringed = bodies.at(-1)!
  expect(ringed.children.map(node => node.attributes['data-part'])).toEqual(['ring-back', 'disc', 'ring-front'])
  const [back, front] = [ringed.children[0]!, ringed.children[2]!]
  expect(back.attributes.d).toMatch(/^M-93 0A93 20\.4 0 0 1 93 0$/)
  expect(front.attributes.d).toMatch(/^M93 0A93 20\.4 0 0 1 -93 0$/)
  expect(back.attributes.transform).toBe('translate(200 180) rotate(-13.75)')
  const star = bodies[1]!
  expect(star.children.map(node => node.attributes['data-part'])).toEqual(['glow', 'disc'])
  const halos = find(root, 'halos')!.children
  expect(halos).toHaveLength(2)
  const assemblies = find(root, 'assemblies')!.children
  expect(assemblies).toHaveLength(1)
  expect(assemblies[0]!.children).toHaveLength(2)
  for (const tile of assemblies[0]!.children) {
    expect(tile.children.map(node => node.attributes['data-part'] ?? 'outline')).toEqual(['outline', 'facet-light', 'facet-shade'])
    const outline = numbers(tile.children[0]!.attributes.d!)
    expect(outline).toHaveLength(12)
    expect(outline.every(Number.isFinite)).toBe(true)
  }
  const fragment = find(root, 'fragments')!.children[0]!
  expect(fragment.attributes['data-kind']).toBe('fragment')
  expect(numbers(fragment.children[0]!.attributes.d!)).toHaveLength(12)
  expect(find(root, 'cells')!.children).toHaveLength(1)
})

test('forecasts keep real geometry, convert alpha to opacity and omit segments wholly off the image', () => {
  const root = parseXml(orbitSvg(scene()))
  const [first, second, ...rest] = find(root, 'forecasts')!.children
  expect(rest).toHaveLength(0)
  expect(first!.attributes).toMatchObject({fill: 'none', stroke: '#ffb467', 'stroke-width': '1', 'stroke-dasharray': '3 7', 'stroke-linecap': 'round'})
  expect(Number(first!.attributes['stroke-opacity'])).toBeCloseTo(0xab / 255, 3)
  expect(first!.attributes.d).toBe('M0 0L100 50L220 120L1000000 1000000')
  expect(second!.attributes['stroke-dasharray']).toBeUndefined()
  expect(second!.attributes['stroke-width']).toBe('2')
  const far = orbitSvg({width: 100, height: 100, forecasts: [{points: [[0, 0], [50, 50], [5000, 5000], [5000, 9000], [60, 60], [90, 90]], color: '#fff'}]})
  expect(find(parseXml(far), 'forecast-1')!.attributes.d).toBe('M0 0L50 50L5000 5000M5000 9000L60 60L90 90')
})

test('culling is the default and can be turned off, and a body larger than the image still draws', () => {
  const input = scene()
  const kept = orbitSvg(input, {cull: false})
  expect(find(parseXml(kept), 'bodies')!.children.map(node => node.attributes.id)).toContain('body-6')
  expect(find(parseXml(kept), 'cells')!.children).toHaveLength(2)
  expect(find(parseXml(orbitSvg(input)), 'bodies')!.children.map(node => node.attributes.id)).not.toContain('body-6')
  const huge = parseXml(orbitSvg({width: 100, height: 100, bodies: [{x: 50, y: 50, radius: 1e5, ...planet}]}))
  expect(find(huge, 'bodies')!.children).toHaveLength(1)
})

test('light direction moves the highlight and the output is deterministic without touching the input', () => {
  const frozen = scene()
  const copy = structuredClone(frozen)
  for (const body of frozen.bodies!) Object.freeze(body)
  expect(orbitSvg(frozen)).toBe(orbitSvg(frozen))
  expect(frozen).toEqual(copy)
  const lit = (light: [number, number, number]) => orbitSvg({width: 50, height: 50, bodies: [{x: 25, y: 25, radius: 10, ...planet, light}]})
  const focus = (text: string) => {
    const gradient = all(parseXml(text)).find(node => node.name === 'radialGradient' && 'fx' in node.attributes)!
    return [Number(gradient.attributes.fx), Number(gradient.attributes.fy)]
  }
  const [rightX, rightY] = focus(lit([1, 0, 0.2]))
  const [leftX] = focus(lit([-1, 0, 0.2]))
  expect(rightX).toBeGreaterThan(0.5)
  expect(rightY).toBeCloseTo(0.5, 6)
  expect(leftX).toBeLessThan(0.5)
  expect(focus(lit([0, 0, 1]))).toEqual([0.5, 0.5])
  const [defaultX, defaultY] = focus(orbitSvg({width: 50, height: 50, bodies: [{x: 25, y: 25, radius: 10, ...planet}]}))
  expect(defaultX).toBeCloseTo(0.3, 6)
  expect(defaultY).toBeCloseTo(0.27, 6)
})

test('a fragment seed gives it a stable outline and different seeds differ', () => {
  const rock = (seed: number) => {
    const body: OrbitSvgBody = {x: 25, y: 25, radius: 10, kind: 'fragment', seed, ...planet}
    return all(parseXml(orbitSvg({width: 50, height: 50, bodies: [body]}))).find(node => node.name === 'path' && !!node.attributes.d)!.attributes.d
  }
  expect(rock(7)).toBe(rock(7))
  expect(rock(7)).not.toBe(rock(8))
})

test('colours are normalised and transparent backgrounds omit the backdrop', () => {
  const root = parseXml(orbitSvg({width: 10, height: 10, background: '#abc8', bodies: [{x: 5, y: 5, radius: 3, color: '#abc', accent: '#ffffff', shadow: '#000000ff'}]}))
  const backdrop = find(root, 'background')!
  expect(backdrop.attributes.fill).toBe('#aabbcc')
  expect(Number(backdrop.attributes['fill-opacity'])).toBeCloseTo(0x88 / 255, 3)
  expect(find(parseXml(orbitSvg({width: 10, height: 10})), 'background')).toBeUndefined()
  expect(parseXml(orbitSvg({width: 10, height: 10})).children.map(node => node.name)).toEqual(['title'])
})

test('rejects invalid numbers, colours and oversized input instead of writing a broken file', () => {
  const body = {x: 1, y: 1, radius: 1, ...planet}
  expect(() => orbitSvg({width: 0, height: 10})).toThrow('width')
  expect(() => orbitSvg({width: 10, height: orbitSvgLimits.maxSize + 1})).toThrow('side')
  expect(() => orbitSvg({width: 10, height: 10, bodies: [{...body, x: NaN}]})).toThrow('bodies[0].x')
  expect(() => orbitSvg({width: 10, height: 10, bodies: [{...body, radius: 0}]})).toThrow('radius')
  expect(() => orbitSvg({width: 10, height: 10, bodies: [{...body, color: 'url(javascript:alert(1))'}]})).toThrow('hex colour')
  expect(() => orbitSvg({width: 10, height: 10, bodies: [{...body, color: '#12'}]})).toThrow('hex colour')
  expect(() => orbitSvg({width: 10, height: 10, bodies: [{...body, kind: 'moon' as 'world'}]})).toThrow('kind')
  expect(() => orbitSvg({width: 10, height: 10, forecasts: [{points: [[0, 0], [Infinity, 1]], color: '#fff'}]})).toThrow('points')
  expect(() => orbitSvg({width: 10, height: 10, forecasts: [{points: [[0, 0], [1, 1]], color: '#fff', dash: [-1]}]})).toThrow('dash')
  expect(() => orbitSvg({width: 10, height: 10, cells: Array.from({length: orbitSvgLimits.maxTiles + 1}, () => ({x: 1, y: 1, radius: 1, ...planet}))})).toThrow('tiles')
})

test('control characters in the title cannot break the document', () => {
  const root = parseXml(orbitSvg({width: 10, height: 10, title: 'a\u0000b\u0008c\ud800d</title><script>', description: 'x\ufffey'}))
  expect(find(root, 'orbit-title')!.text).toBe('abcd&lt;/title&gt;&lt;script&gt;')
  expect(find(root, 'orbit-desc')!.text).toBe('xy')
})
