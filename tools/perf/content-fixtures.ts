// Synthetic content packs for the performance suite and the 0.14.0 equivalence tests.
// Deterministic (seeded), shaped after the site packs: thousands of entities, relations,
// claims and events, hundreds of dispersals with over a thousand legs, and a deep lineage tree.
// No site content is copied here.

/** Seeded PRNG (mulberry32), returns [0, 1). */
export function random(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const KINDS = ['extinction', 'radiation', 'climate', 'volcanic', 'impact', 'war', 'battle', 'migration', 'founding', 'fall']
const TYPES = ['place', 'settlement', 'region', 'person', 'polity', 'culture', 'taxon', 'fossil-site', 'language', 'work']
const RELATIONS = ['located-in', 'part-of', 'member-of', 'allied-with', 'related-to', 'successor-of', 'rules', 'speaks']
const STATUS = ['evidenced-waypoints', 'inferred', 'schematic', 'endpoints-only'] as const
const METRICS = [['genus-loss', '%', 'marine genera'], ['species-loss', '%', 'marine species'], ['duration', 'kyr', 'whole event'], ['population-decline', '%', 'regional population']]

/**
 * A content pack of roughly the given scale (1 = 20 000 claims, 3 000 events, 1 200 legs,
 * 5 000 lineage nodes). `seed` changes every value but not the shape.
 */
export function syntheticPack({scale = 1, seed = 1, id = 'synthetic'} = {}) {
  const rnd = random(seed)
  const int = (n: number) => Math.floor(rnd() * n)
  const pick = <const T>(list: readonly T[]): T => list[int(list.length)]
  const n = (k: number) => Math.max(1, Math.round(k * scale))
  const age = () => { const older = Math.round(rnd() * 5e8), span = Math.round(rnd() * 5e6); return {older, younger: Math.max(0, older - span), basis: 'radiometric' as const, display: 'Ma'} }
  const sources = Array.from({length: n(3000)}, (_, i) => ({id: `s${i}`, title: `Source ${i}`, authors: [`Author ${i % 97}`, `Author ${i % 31}`], year: 1950 + i % 75, ...(i % 3 ? {doi: `10.1000/${i}`} : {url: `https://example.org/${i}`})}))
  const claims: import('../../src/content/types').Claim[] = Array.from({length: n(20000)}, (_, i) => ({
    id: `c${i}`, subject: `syn:item:${i % 4000}`, statement: {en: `Statement ${i} about item ${i % 4000}`, ...(i % 2 ? {zh: `论断 ${i}`} : {})},
    nature: i % 7 ? 'scientific' : 'editorial', confidence: pick(['high', 'medium', 'low', 'contested']),
    links: Array.from({length: 1 + int(3)}, () => ({sourceId: `s${int(sources.length)}`, relation: pick(['supports', 'supports', 'contradicts', 'contextualizes']), ...(rnd() < .4 ? {pages: `${int(300)}–${int(300) + 300}`} : {})})),
  }))
  const claim = () => `c${int(claims.length)}`
  const measure = () => { const [metric, unit, scope] = pick(METRICS); const v = Math.round(rnd() * 900) / 10; const value = rnd() < .7; return {metric, unit, scope: {en: scope}, ...(value ? {value: v} : {}), ...(!value || rnd() < .5 ? {low: v / 2, high: v + 5} : {}), ...(rnd() < .2 ? {method: 'rarefied' as const} : {}), claimId: claim()} }
  const events = Array.from({length: n(3000)}, (_, i) => {
    const time = age()
    return {
      id: `e${i}`, ref: `syn:event:e${i}`, kind: pick(KINDS), title: {en: `Event ${i}`, zh: `事件 ${i}`}, time,
      ...(rnd() < .3 ? {summary: {en: `Summary of event ${i}`}} : {}),
      ...(rnd() < .3 ? {phases: [{id: 'p1', label: {en: 'onset'}, time: {...time, younger: Math.round((time.older + time.younger) / 2)}, measures: [measure()]}]} : {}),
      ...(rnd() < .6 ? {measures: Array.from({length: 1 + int(3)}, measure)} : {}),
      ...(rnd() < .4 ? {causes: Array.from({length: 1 + int(3)}, (_, k) => ({id: `h${k}`, label: {en: `Cause ${k}`}, status: pick(['leading', 'contributing', 'contested', 'rejected']), claims: [{sourceId: `s${int(sources.length)}`, relation: pick(['supports', 'contradicts', 'contextualizes'])}]}))} : {}),
      ...(rnd() < .2 ? {datings: [{id: 'd1', label: {en: 'Alt'}, time: age(), claims: [claim()]}]} : {}),
      ...(rnd() < .3 ? {participants: [{ref: `syn:entity:${int(3000)}`, role: pick(['affected', 'context', 'survivor'])}]} : {}),
      claims: [claim(), claim()],
    }
  })
  const position = (): [number, number] => [Math.round((rnd() * 340 - 170) * 1e4) / 1e4, Math.round((rnd() * 150 - 75) * 1e4) / 1e4]
  const dispersals = Array.from({length: n(300)}, (_, i) => {
    let at = position(), clock = 2e5 + int(1e6)
    return {
      id: `d${i}`, ref: `syn:dispersal:d${i}`, subject: `syn:population:${i}`, subjectKind: 'population' as const, title: {en: `Dispersal ${i}`}, claims: [claim()],
      legs: Array.from({length: 2 + int(5)}, (_, k) => {
        const next: [number, number] = [Math.max(-179, Math.min(179, at[0] + rnd() * 60 - 30)), Math.max(-80, Math.min(80, at[1] + rnd() * 40 - 20))]
        const status = STATUS[int(rnd() < .9 ? 3 : 4)]
        const older = clock, younger = clock = clock - 1000 - int(40000)
        const leg: import('../../src/content/types').DispersalLeg = {id: `l${k}`, from: {kind: 'place' as const, position: at}, to: {kind: 'place' as const, position: next}, time: {older, younger, basis: 'modelled' as const}, routeStatus: status, frame: 'present-day' as const, claims: [claim()], ...(rnd() < .3 ? {corridorKm: 50 + int(500)} : {})}
        if (status === 'evidenced-waypoints') leg.via = [{kind: 'place' as const, position: [(at[0] + next[0]) / 2 + rnd() * 4 - 2, (at[1] + next[1]) / 2 + rnd() * 4 - 2]}]
        else if (status === 'inferred' && rnd() < .3) leg.route = {type: 'LineString' as const, coordinates: [at, [(at[0] + next[0]) / 2, (at[1] + next[1]) / 2 + 3], next]}
        at = next
        return leg
      }),
    }
  })
  const nodes: (import('../../src/content/types').LineageNode & {rank?: string})[] = [{id: 't0', parent: null, label: 'Root', claims: [claim()], age: {older: 6e8, younger: 0, basis: 'molecular-clock' as const}}]
  for (let i = 1; i < n(5000); i++) {
    // Mostly recent parents, so the tree grows deep (depth in the hundreds).
    const parent = rnd() < .85 ? Math.max(0, i - 1 - int(8)) : int(i)
    nodes.push({id: `t${i}`, parent: `t${parent}`, label: `Taxon ${i}`, rank: 'clade' as const, claims: [claim()], ...(rnd() < .5 ? {age: age()} : {})})
  }
  const trees: import('../../src/content/types').LineageTree[] = [{id: 'tree', ref: 'syn:tree:tree', kind: 'phylogeny' as const, title: {en: 'Synthetic tree'}, nodes, alternatives: [{id: 'alt', label: {en: 'Alt'}, edges: Array.from({length: 40}, () => [`t${int(nodes.length)}`, `t${int(nodes.length)}`]), claims: [claim()]}]}]
  const entities = Array.from({length: n(3000)}, (_, i) => {
    const type = TYPES[i % TYPES.length]
    const attributes: Record<string, number | string | boolean> | undefined = type === 'settlement' ? {population: int(1e6)} : type === 'taxon' ? {scientificName: `Genus species${i}`, extinct: rnd() < .5} : type === 'polity' ? {capital: `syn:entity:${(i + 1) % 3000}`, government: 'monarchy'} : type === 'place' ? {elevationM: int(4000)} : undefined
    return {
      id: `n${i}`, ref: `syn:entity:${i}`, type, name: {en: `Entity ${i}`, ...(i % 3 ? {zh: `实体 ${i}`} : {})}, claims: [claim()],
      ...(rnd() < .5 ? {time: age()} : {}),
      ...(['place', 'settlement', 'region', 'fossil-site'].includes(type) ? {places: [{kind: 'place' as const, position: position(), claims: [claim()]}]} : {}),
      ...(attributes ? {attributes} : {}),
    }
  })
  const relations = Array.from({length: n(6000)}, (_, i) => ({
    id: `r${i}`, type: pick(RELATIONS), from: `syn:entity:${int(entities.length)}`, to: `syn:entity:${int(entities.length)}`, claims: [claim()],
    ...(rnd() < .3 ? {time: age()} : {}),
  }))
  const units: import('../../src/content/types').ChronoUnit[] = []
  const ranks = ['eon', 'era', 'period', 'epoch', 'age'] as const
  const split = (parent: string | null, rank: string, older: number, younger: number, depth: number) => {
    const count = depth === 0 ? 4 : 2 + int(4)
    const step = (older - younger) / count
    for (let k = 0; k < count; k++) {
      const id = `${parent ?? 'u'}.${k}`
      const o = older - k * step, y = k === count - 1 ? younger : older - (k + 1) * step
      units.push({id, parent, rank: ranks[depth], name: {en: `Unit ${id}`}, older: o, younger: y, abbreviation: `U${units.length}`})
      if (depth < ranks.length - 1) split(id, ranks[depth + 1], o, y, depth + 1)
    }
  }
  split(null, 'eon', 4e9, 0, 0)
  const scales = [{id: 'synthetic-scale', version: '1' as const, title: {en: 'Synthetic scale'}, nature: 'chronostratigraphic' as const, source: 'synthetic', units}]
  return {format: 'orbcraft.content/v1' as const, id, version: '1' as const, producer: 'synthetic', generatedAt: '2026-12-08T00:00:00Z', sources, claims, events, dispersals, trees, scales, entities, relations}
}
