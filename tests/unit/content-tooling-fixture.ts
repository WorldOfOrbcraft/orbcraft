// Synthetic content packs for the content-tooling tests and perf cases. Deterministic for a seed.

export function rng(seed = 1) {
  let s = seed >>> 0 || 1
  return () => {s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296}
}

const SYLLABLES = ['ka', 'ra', 'mon', 'del', 'is', 'tor', 'an', 'vel', 'or', 'eth', 'gal', 'u', 'min', 'sar', 'qu', 'zen', 'lo', 'phi', 'dra', 'bel']
const ACCENTED = ['é', 'ü', 'ñ', 'å', 'ø']
const HAN = '天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往秋收冬藏闰余成岁律吕调阳云腾致雨露结为霜金生丽水玉出昆冈剑号巨阙珠称夜光果珍李柰菜重芥姜海咸河淡鳞潜羽翔龙师火帝鸟官人皇'

export function word(r: () => number) {
  let w = ''
  const n = 1 + Math.floor(r() * 3)
  for (let i = 0; i < n; i++) w += SYLLABLES[Math.floor(r() * SYLLABLES.length)]
  if (r() < .05) w += ACCENTED[Math.floor(r() * ACCENTED.length)]
  return w
}
export function sentence(r: () => number, words: number) {
  const out = []
  for (let i = 0; i < words; i++) out.push(word(r))
  return out.join(' ')
}
export function han(r: () => number, chars: number) {
  let s = ''
  for (let i = 0; i < chars; i++) s += HAN[Math.floor(r() * HAN.length)]
  return s
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

/**
 * A pack that passes validateContentPack (without a world) and has known completeness gaps.
 * `entities` sets the size; claims ≈ 5 per entity.
 */
export function makePack({entities: entityCount = 200, seed = 7, bodyWords = 12, layers = 1, grid = 4} = {}) {
  const r = rng(seed)
  const sourceCount = Math.max(4, Math.floor(entityCount / 10))
  const sources: import('../../src/content/types').SourceRecord[] = Array.from({length: sourceCount}, (_, i) => ({id: `s${i}`, title: `Source ${i}`, year: 1900 + i % 120, ...(i % 3 === 0 ? {locator: `ch. ${i}`} : {})}))
  const claims: import('../../src/content/types').Claim[] = []
  const claim = (subject: string, extra = {}) => {
    const id = `c${claims.length}`
    const links: import('../../src/content/types').ClaimLink[] = [{sourceId: `s${Math.floor(r() * (sourceCount - 1))}`, relation: 'supports' as const, ...(r() < .5 ? {pages: `${1 + Math.floor(r() * 300)}`} : {})}]
    if (r() < .3) links.push({sourceId: `s${Math.floor(r() * (sourceCount - 1))}`, relation: r() < .5 ? 'contradicts' : 'contextualizes'})
    claims.push({id, subject, statement: r() < .8 ? {en: sentence(r, 6), zh: han(r, 8)} : {en: sentence(r, 6)}, nature: 'scientific' as const, confidence: 'medium' as const, links, ...extra})
    return id
  }
  const types = ['person', 'place', 'faction', 'artifact']
  const frames = [
    {id: 'earth', label: {en: 'Earth'}, shape: 'sphere' as const, radiusM: 6371008.8, nature: 'measured' as const, claims: []},
    {id: 'map', label: {en: 'Map'}, shape: 'plane' as const, extent: [0, 0, 1000, 1000] as [number, number, number, number], unit: 'league' as const, nature: 'editorial' as const, claims: []},
  ]
  const entities: import('../../src/content/types').ContentEntity[] = []
  for (let i = 0; i < entityCount; i++) {
    const ref = `syn:entity:e${i}`
    const name = cap(word(r)) + (i % 50 === 7 ? '' : ` ${i}`)
    const older = Math.floor(r() * 5000), younger = older - Math.floor(r() * 400)
    const e: import('../../src/content/types').ContentEntity = {
      id: `e${i}`, ref, type: types[i % types.length],
      name: r() < .85 ? {en: name, zh: han(r, 3)} : {en: name},
      claims: r() < .9 ? Array.from({length: 1 + Math.floor(r() * 4)}, () => claim(ref)) : [],
    }
    if (r() < .7) e.summary = r() < .8 ? {en: sentence(r, 10), zh: han(r, 20)} : {en: sentence(r, 10)}
    if (r() < .5) e.body = {en: sentence(r, bodyWords), zh: han(r, bodyWords * 2)}
    if (r() < .3) e.aliases = [{en: cap(word(r))}]
    if (r() < .6) e.time = {older, younger, basis: 'fictional' as const}
    if (r() < .3) e.places = [r() < .5
      ? {kind: 'place' as const, position: [r() * 360 - 180, r() * 170 - 85], frame: 'earth', claims: [claim(ref)]}
      : {kind: 'place' as const, position: [r() * 1000, r() * 1000], frame: 'map'}]
    if (r() < .1) e.summary = {en: '  ', zh: han(r, 4)}
    entities.push(e)
  }
  const pick = () => entities[Math.floor(r() * entities.length)].ref
  const relations = Array.from({length: Math.floor(entityCount * .8)}, (_, i) => {
    const from = pick()
    return {id: `r${i}`, type: 'allied-with' as const, from, to: r() < .02 ? 'other:entity:x' : pick(), claims: r() < .8 ? [claim(from)] : [], ...(r() < .4 ? {time: {older: 3000, younger: 1000 + i % 500, basis: 'fictional' as const}} : {})}
  })
  const events = Array.from({length: Math.floor(entityCount / 5)}, (_, i) => {
    const ref = `syn:event:v${i}`, older = Math.floor(r() * 5000)
    return {
      id: `v${i}`, ref, kind: 'battle' as const, title: {en: `Battle of ${cap(word(r))}`, zh: `${han(r, 2)}之战`}, ...(r() < .6 ? {summary: {en: sentence(r, 8)}} : {}),
      time: {older, younger: older - Math.floor(r() * 30), basis: 'fictional' as const},
      participants: [{ref: pick(), role: 'attacker' as const}, {ref: pick(), role: 'defender' as const, claims: [claim(ref)]}],
      measures: r() < .3 ? [{metric: 'casualties', scope: {en: 'all sides'}, value: 1000, unit: 'people' as const, claimId: claim(ref)}] : undefined,
      claims: [claim(ref)],
    }
  })
  const dispersals: import('../../src/content/types').Dispersal[] = Array.from({length: Math.max(1, Math.floor(entityCount / 20))}, (_, i) => {
    const ref = `syn:dispersal:d${i}`, older = 4000 + Math.floor(r() * 900)
    return {
      id: `d${i}`, ref, title: {en: `March of ${cap(word(r))}`}, subject: pick(), subjectKind: 'army', claims: [claim(ref)],
      legs: [0, 1].map(j => ({
        id: `l${j}`, from: {kind: 'place' as const, position: [100 + j * 50, 100]}, to: {kind: 'place' as const, position: [200 + j * 50, 300]},
        time: {older: older - j * 100, younger: older - j * 100 - 50, basis: 'fictional' as const}, routeStatus: j ? 'schematic' : 'inferred',
        frame: {world: 'map'}, claims: j ? [] : [claim(ref)],
      })),
    }
  })
  const trees = [{
    id: 't0', ref: 'syn:tree:t0', kind: 'dynasty' as const, title: {en: 'House tree', zh: '家谱'},
    nodes: Array.from({length: Math.max(3, Math.floor(entityCount / 10))}, (_, i) => ({id: `n${i}`, parent: i ? `n${Math.floor((i - 1) / 2)}` : null, label: `N${i}`, name: {en: cap(word(r))}, ref: i % 4 === 0 ? entities[i % entities.length].ref : undefined, claims: i % 3 ? [] : [claim('syn:tree:t0')]})),
  }]
  const square = (x: number, y: number, w: number) => ({type: 'Polygon' as const, coordinates: [[[x, y], [x + w, y], [x + w, y + w], [x, y + w], [x, y]]]})
  const regionLayers = [], regionAssignments = []
  for (let l = 0; l < layers; l++) {
    const regions = []
    for (let i = 0; i < grid; i++) for (let j = 0; j < grid; j++) regions.push({id: `g${i}-${j}`, ref: `syn:region:L${l}-${i}-${j}`, name: {en: `Zone ${i}-${j}`, ...(j % 2 ? {} : {zh: `区${i}${j}`})}, geometry: square(i * 10, j * 10, 10)})
    regionLayers.push({id: `L${l}`, title: {en: `Layer ${l}`}, frame: 'map', time: {older: 5000 - l * 1000, younger: 4000 - l * 1000, basis: 'fictional' as const}, regions, claims: [claim(`syn:layer:L${l}`)]})
    for (let a = 0; a < grid * 2; a++) regionAssignments.push({id: `a${l}-${a}`, layer: `L${l}`, region: regions[a % regions.length].id, holder: pick(), time: {older: 5000 - l * 1000 - a, younger: 4000 - l * 1000 + a, basis: 'fictional' as const}, claims: a % 2 ? [] : [claim('syn:holding')]})
  }
  // Unused material.
  for (let i = 0; i < 3; i++) claim(`syn:entity:e${i}`)
  sources.push({id: 'unused-source', title: 'Never cited'})
  return {
    format: 'orbcraft.content/v1' as const, id: 'synthetic', version: '1.0.0' as const, producer: 'syn', generatedAt: '2026-12-08T00:00:00Z',
    timeAxis: {kind: 'fictional' as const, id: 'syn', label: {en: 'Synthetic'}, era: {en: 'SE'}},
    sources, claims, events, dispersals, trees, entities, relations, frames, regionLayers, regionAssignments,
  }
}
