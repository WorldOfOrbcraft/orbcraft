import {describe, expect, test} from 'bun:test'
import {makePack, rng} from './content-tooling-fixture'
import {
  EditSession, addLine, addPoint, addRegion, addRelation, addTimelineEntry, createPackSession, editKindOf, editKinds, flattenEdit,
  invertEdit, movePoint, parseEditJournal, removePlace, removeRelation, replayEditJournal, replayPackJournal, serializeEditJournal, setLabel,
  setLineCoordinates, setRegionGeometry, setRelation, setTime, withProvenance, PACK_KEYS, getAt,
} from '../../src/editor/model'
import {parseContentPack, serializeContentPack, validateContentPack} from '../../src/content/pack'
import {provenanceOf} from '../../src/content/fieldProvenance'
import type {ContentPack} from '../../src/content/types'

const pack = () => makePack({entities: 60, seed: 5}) as unknown as ContentPack

describe('EditSession', () => {
  test('apply, undo and redo give back the very documents', () => {
    const p = pack(), session = createPackSession(p)
    const ref = p.entities![0].ref
    const a = session.apply(setLabel(p, {entity: ref}, 'Alpha'), {label: 'rename'})
    const b = session.apply(addPoint(a, ref, [10, 20], {frame: 'earth'}))
    expect(session.undoLabel).toBe('edit')
    expect(serializeContentPack(session.undo())).toBe(serializeContentPack(a))
    expect(serializeContentPack(session.undo())).toBe(serializeContentPack(p))
    expect(session.canUndo).toBe(false)
    expect(serializeContentPack(session.redo())).toBe(serializeContentPack(a))
    expect(serializeContentPack(session.redo())).toBe(serializeContentPack(b))
    expect(session.canRedo).toBe(false)
    // A new edit drops the redo steps.
    session.undo()
    session.apply(setLabel(session.doc, {entity: ref}, 'Beta'))
    expect(session.canRedo).toBe(false)
  })
  test('groups and transactions are one step; cancel and a throwing body take their edits back', () => {
    const p = pack(), session = createPackSession(p)
    const [e0, e1] = p.entities!
    session.transaction('two names', s => {
      s.apply(setLabel(s.doc, {entity: e0.ref}, 'One'))
      s.begin('inner')
      s.apply(setLabel(s.doc, {entity: e1.ref}, 'Two'))
      s.commit()
    })
    expect(session.undoSteps.length).toBe(1)
    expect(session.undoLabel).toBe('two names')
    expect(session.undoSteps[0].ops.length).toBe(2)
    session.undo()
    expect(session.doc.entities![0].name.en).toBe(e0.name.en)
    expect(session.doc.entities![1].name.en).toBe(e1.name.en)
    expect(() => session.transaction('fails', s => {s.apply(setLabel(s.doc, {entity: e0.ref}, 'X')); throw new Error('stop')})).toThrow('stop')
    expect(session.doc.entities![0].name.en).toBe(e0.name.en)
    session.begin('open')
    expect(() => session.undo()).toThrow(/group is open/)
    session.cancel()
    expect(session.depth).toBe(0)
  })
  test('coalesced applies (a drag) are one step with the first prior and last value', () => {
    const p = pack(), session = createPackSession(p)
    const ref = p.entities![0].ref
    let doc = session.apply(addPoint(p, ref, [0, 0]), {label: 'add point'})
    const place = doc.entities![0].places!.length - 1
    for (let k = 1; k <= 60; k++) doc = session.apply(movePoint(doc, ref, place, [k / 10, k / 20]), {label: 'drag', coalesce: 'drag'})
    expect(session.undoSteps.length).toBe(2)
    expect(session.undoSteps[1].ops.length).toBe(1)
    expect(doc.entities![0].places![place].position).toEqual([6, 3])
    session.undo()
    expect(session.doc.entities![0].places![place].position).toEqual([0, 0])
    // A new drag after an undo is a new step.
    session.apply(movePoint(session.doc, ref, place, [1, 1]), {coalesce: 'drag'})
    expect(session.undoSteps.length).toBe(2)
  })
  test('accept refuses a step and leaves the document', () => {
    const p = pack()
    const session = createPackSession(p, {accept: next => {const problems = validateContentPack(next, {topology: false}); if (problems.length > validateContentPack(p, {topology: false}).length) throw new Error(problems[0].message)}})
    expect(() => session.apply(addRelation(p, {id: 'bad', type: 'x', from: p.entities![0].ref, to: p.entities![1].ref, claims: ['no-such-claim']}))).toThrow(/claim/)
    expect(session.doc).toBe(p)
    expect(session.canUndo).toBe(false)
  })
  test('the limit drops the oldest steps', () => {
    const session = new EditSession({n: 0}, {limit: 3})
    for (let k = 1; k <= 5; k++) session.apply({op: 'set', path: ['n'], value: k, prior: k - 1})
    expect(session.undoSteps.length).toBe(3)
    session.undo(); session.undo(); session.undo()
    expect(session.doc).toEqual({n: 2})
  })
  test('listeners hear every change', () => {
    const session = new EditSession({n: 0}), heard: string[] = []
    const stop = session.subscribe(change => heard.push(change.type))
    session.apply({op: 'set', path: ['n'], value: 1, prior: 0}); session.undo(); session.redo()
    stop(); session.undo()
    expect(heard).toEqual(['apply', 'undo', 'redo'])
  })
})

describe('journal', () => {
  test('replay gives the same document and history', () => {
    const p = pack(), session = createPackSession(p), r = rng(3)
    for (let k = 0; k < 40; k++) {
      const e = p.entities![Math.floor(r() * 20)]
      if (r() < .2 && session.canUndo) session.undo()
      else if (r() < .1 && session.canRedo) session.redo()
      else session.apply(setLabel(session.doc, {entity: e.ref}, `N${k}`, r() < .5 ? 'en' : 'zh'), {label: `l${k}`, ...(r() < .3 ? {coalesce: 'c'} : {})})
    }
    const journal = parseEditJournal(serializeEditJournal(session.journal({by: 'test'})))
    const replayed = replayEditJournal(p, journal, {keys: PACK_KEYS})
    expect(serializeContentPack(replayed.doc)).toBe(serializeContentPack(session.doc))
    expect(replayed.undoSteps.map(s => s.label)).toEqual(session.undoSteps.map(s => s.label))
    expect(replayed.redoSteps.map(s => s.label)).toEqual(session.redoSteps.map(s => s.label))
    expect(journal.meta).toEqual({by: 'test'})
  })
  test('a pack journal replays with the pack keys (entities by ref) through replayPackJournal', () => {
    const p = pack(), session = createPackSession(p)
    session.apply(setLabel(session.doc, {entity: p.entities![3].ref}, 'Renamed'))
    const journal = parseEditJournal(serializeEditJournal(session.journal()))
    expect(() => replayEditJournal(p, journal)).toThrow()
    expect(serializeContentPack(replayPackJournal(p, journal).doc)).toBe(serializeContentPack(session.doc))
  })
  test('full precision: every double, -0, NaN, infinities and typed arrays read back bit for bit', () => {
    const r = rng(9), values: number[] = [0.1 + 0.2, 1e-308, 5e-324, Number.MAX_VALUE, -Number.MIN_VALUE, 2 ** 53 + 2, Math.PI, -0, NaN, Infinity, -Infinity]
    for (let k = 0; k < 2000; k++) {
      const bits = new Float64Array(1), words = new Uint32Array(bits.buffer)
      words[0] = Math.floor(r() * 2 ** 32); words[1] = Math.floor(r() * 2 ** 32)
      values.push(bits[0])
    }
    const doc = {values: [] as number[], grid: new Float32Array([1.1, NaN, -0, 3.4028234663852886e38]), tag: {$num: 'not a tag'}, esc: {$esc: [1]}}
    const session = new EditSession(doc)
    session.apply({op: 'set', path: ['values'], value: values, prior: []})
    session.apply({op: 'set', path: ['grid'], value: new Float32Array([2.5, -0, NaN]), prior: doc.grid})
    const text = serializeEditJournal(session.journal())
    const replayed = replayEditJournal(doc, parseEditJournal(text))
    const out = replayed.doc.values
    expect(out.length).toBe(values.length)
    for (let i = 0; i < values.length; i++) expect(Object.is(out[i], values[i])).toBe(true)
    expect(replayed.doc.grid).toBeInstanceOf(Float32Array)
    expect(Array.from(replayed.doc.grid).map(v => Object.is(v, -0) ? '-0' : String(v))).toEqual(['2.5', '-0', 'NaN'])
    // Look-alike objects stay objects.
    const back = parseEditJournal(serializeEditJournal({format: 'orbcraft.edit-journal/v1', entries: [{type: 'step', label: 'x', ops: [{op: 'set', path: ['t'], value: {$num: '-0'}}, {op: 'set', path: ['u'], value: {$typed: 'Float32Array', values: [1]}}]}]}))
    const ops = (back.entries[0] as unknown as {ops: {value: unknown}[]}).ops
    expect(ops[0].value).toEqual({$num: '-0'})
    expect(ops[1].value).toEqual({$typed: 'Float32Array', values: [1]})
  })
  test('a pack saved after edits reads back with every coordinate exact', () => {
    const p = pack(), session = createPackSession(p), r = rng(17)
    const ref = p.entities![0].ref
    const coords = Array.from({length: 200}, () => [r() * 360 - 180, r() * 180 - 90])
    session.apply(addLine(p, ref, coords, {frame: 'earth'}))
    const text = serializeContentPack(session.doc)
    const read = parseContentPack(text, {topology: false})
    const line = read.entities![0].places!.at(-1)!.geometry as {coordinates: number[][]}
    line.coordinates.forEach((c, i) => {expect(c[0]).toBe(coords[i][0]); expect(c[1]).toBe(coords[i][1])})
  })
})

describe('pack edits', () => {
  test('kinds: regions, lines, points, labels, relations and timeline entries', () => {
    const p = pack()
    const ref = p.entities![1].ref
    const withLine = createPackSession(p).apply(addLine(p, ref, [[0, 0], [1, 1]]))
    const lineIndex = withLine.entities![1].places!.length - 1
    expect(editKinds(addLine(p, ref, [[0, 0], [1, 1]]), p)).toEqual(['point'])
    expect(editKinds(setLineCoordinates(withLine, ref, lineIndex, [[0, 0], [2, 2]]), withLine)).toEqual(['line'])
    expect(editKinds(addPoint(p, ref, [1, 2]))).toEqual(['point'])
    expect(editKinds(setLabel(p, {entity: ref}, 'L'))).toEqual(['label'])
    expect(editKinds(setLabel(p, {region: ['L0', 'g0-0']}, 'R'))).toEqual(['label'])
    expect(editKinds(setRegionGeometry(p, 'L0', 'g0-0', p.regionLayers![0].regions[0].geometry))).toEqual(['region'])
    expect(editKinds(addRelation(p, {id: 'rx', type: 'x', from: ref, to: ref, claims: []}))).toEqual(['relation'])
    expect(editKinds(setTime(p, {relation: p.relations![0].id}, {older: 2, younger: 1, basis: 'fictional'}))).toEqual(['timeline'])
    expect(editKinds(addTimelineEntry(p, {id: 'ev', ref: 'syn:event:ev', kind: 'battle', title: {en: 'E'}, time: {older: 1, younger: 1, basis: 'fictional'}, claims: []}))).toEqual(['timeline'])
    expect(editKindOf(['sources', 's1', 'title'])).toBeUndefined()
    expect(editKinds(addRegion(p, 'L0', {id: 'gx', name: {en: 'X'}, geometry: {type: 'Polygon', coordinates: [[[100, 100], [101, 100], [101, 101], [100, 100]]]}}))).toEqual(['region'])
  })
  test('builders refuse what is not there and labels keep English', () => {
    const p = pack()
    expect(() => setLabel(p, {entity: 'no:such'}, 'x')).toThrow()
    expect(() => addRelation(p, {...p.relations![0]})).toThrow(/exists/)
    const ref = p.entities![0].ref
    const placed = p.entities!.findIndex(e => e.places?.length && !e.places[0].label)
    const applied = createPackSession(p).apply(setLabel(p, {place: [p.entities![placed].ref, 0]}, '地点', 'zh'))
    expect(applied.entities![placed].places![0].label).toEqual({en: '地点', zh: '地点'})
    expect(() => setLabel(p, {place: [ref, 5]}, 'x')).toThrow()
    expect(() => setLabel(p, {entity: ref}, '', 'en')).toThrow(/English/)
    expect(() => setTime(p, {event: p.events![0].id}, undefined)).toThrow()
  })
  test('the last place goes with its list, a relation set and removed', () => {
    const p = pack()
    const e = p.entities!.find(x => x.places?.length === 1)!
    const s = createPackSession(p)
    s.apply(removePlace(p, e.ref, 0))
    expect(s.doc.entities!.find(x => x.ref === e.ref)!.places).toBeUndefined()
    s.apply(setRelation(s.doc, p.relations![0].id, {type: 'rival-of', to: e.ref}))
    expect(s.doc.relations![0]).toMatchObject({type: 'rival-of', to: e.ref})
    s.apply(removeRelation(s.doc, p.relations![0].id))
    expect(s.doc.relations!.length).toBe(p.relations!.length - 1)
    s.undo(); s.undo(); s.undo()
    expect(serializeContentPack(s.doc)).toBe(serializeContentPack(p))
  })
  test('withProvenance stamps the fields an edit sets and the items it adds, and undoes with it', () => {
    const p = {...pack(), sources: [...pack().sources, {id: 'atlas', title: 'Atlas'}]}
    const ref = p.entities![2].ref, stamp = {source: 'atlas', date: '2026-12-20', confidence: 'medium' as const, by: 'editor'}
    const s = createPackSession(p)
    const edit = withProvenance(p, setLabel(p, {entity: ref}, '名', 'zh'), stamp)
    s.apply(edit)
    expect(provenanceOf(s.doc.entities![2], 'name.zh')).toEqual(stamp)
    expect(provenanceOf(s.doc.entities![2], 'summary')).toBeUndefined()
    const relation = {id: 'rp', type: 'x', from: ref, to: ref, claims: []}
    s.apply(withProvenance(s.doc, addRelation(s.doc, relation), stamp))
    expect(provenanceOf(getAt(s.doc, ['relations', 'rp'], PACK_KEYS))).toEqual(stamp)
    s.apply(withProvenance(s.doc, addRegion(s.doc, 'L0', {id: 'gz', name: {en: 'Z'}, geometry: {type: 'Polygon', coordinates: [[[200, 200], [201, 200], [201, 201], [200, 200]]]}}), stamp))
    expect(provenanceOf(s.doc.regionLayers![0].regions.at(-1))).toEqual(stamp)
    expect(validateContentPack(s.doc, {topology: false}).filter(x => x.path.includes('provenance'))).toEqual([])
    s.undo(); s.undo(); s.undo()
    expect(serializeContentPack(s.doc)).toBe(serializeContentPack(p))
  })
  test('invertEdit and flattenEdit', () => {
    const edit = {op: 'group' as const, label: 'g', ops: [{op: 'set' as const, path: ['a'], value: 1}, {op: 'group' as const, ops: [{op: 'set' as const, path: ['b'], value: 2, prior: 1}]}]}
    expect(flattenEdit(edit).length).toBe(2)
    expect(invertEdit(edit)).toEqual({op: 'group', label: 'g', ops: [{op: 'set', path: ['b'], value: 1, prior: 2}, {op: 'set', path: ['a'], prior: 1}]})
  })
})
