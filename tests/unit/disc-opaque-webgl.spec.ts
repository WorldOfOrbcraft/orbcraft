import {afterAll, expect, test} from 'bun:test'
import {join} from 'node:path'
import {bench, bundleOpaque, call, openOpaquePage, type OpenedPage} from '../../tools/perf/opaque-discs'

// The opaque-surface fast path of natural discs (docs/disc-opaque.md), in real Chromium WebGL2 with the shipped solar
// surfaces. ORBCRAFT_DISC_WEBGL=1 enables it; ORBCRAFT_DISC_ANGLE picks the backend (swiftshader, the default, or d3d11 on
// Windows). ORBCRAFT_DISC_SCREENSHOT_DIR saves contact sheets (slow | mapped | difference x16).
const runWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip
const angle = process.env.ORBCRAFT_DISC_ANGLE ?? 'swiftshader'
const hardware = angle !== 'swiftshader'
const LONG = 1_800_000

let bundle: string | undefined
let shared: Promise<OpenedPage> | undefined
const code = async () => bundle ??= await bundleOpaque()
const opened = () => shared ??= code().then(source => openOpaquePage({angle}, source))
afterAll(async () => {if (shared) await (await shared).browser.close()})

interface Agreement {covered: number; noiseMax: number; inner: number; innerMax: number; rim: number; rimMax: number; gapMax: number; gapOver: number}
function agreement(row: Agreement) {
  const noise = Math.max(1, row.noiseMax)
  return {
    inner: row.innerMax <= 1 && row.inner <= Math.max(8, row.covered * 1e-4),
    rim: row.rimMax <= noise && row.rim <= Math.max(16, row.covered * 5e-4),
    gap: row.gapMax <= Math.max(2, row.noiseMax) && row.gapOver <= 2,
  }
}

interface Diff {covered: number; solid: number; solidChanged: number; solidMax: number; edgeChanged: number; edgeMax: number; changed: number}
/**
 * "Looks the same": the interior (opaque in both frames) differs by no more than a stray 1-step pixel, and the antialiased
 * limb by a few pixels. The software rasteriser's partly covered limb pixels are not bit-stable even between two renders of
 * one program, which is why this is not an exact comparison there; real faults change thousands of pixels.
 */
function looksSame(diff: Diff, label: string) {
  const verdict = {label, interior: diff.solidMax <= 1 && diff.solidChanged <= Math.max(4, diff.covered * 2e-4),
    limb: diff.edgeChanged <= Math.max(8, diff.covered * 2e-3)}
  expect(verdict).toEqual({label, interior: true, limb: true})
}

runWebGL('manifest attestations equal the decoded pixels of the shipped levels, and only they select the fast path', async () => {
  const {page} = await opened()
  const rows = await call(page, 'audit', (hardware ? 4096 : 2048) as never)
  expect(rows.length).toBeGreaterThan(40)
  const conservative: string[] = []
  for (const row of rows) {
    const label = `${row.id}@${row.width}`
    if (row.flag === true) {
      // Soundness: a true flag must never cover a transparent texel.
      expect({label, transparent: row.transparent}).toEqual({label, transparent: 0})
    }
    // The reader trusts exactly the true flags; unknown and false stay unknown.
    expect({label, attested: row.attested}).toEqual({label, attested: row.flag === true})
    if (row.flag !== true && row.transparent > 0) continue
    if (row.flag !== true) conservative.push(label)
  }
  // Report: fully opaque levels the manifest does not claim (never wrong, only a missed fast path).
  console.log(JSON.stringify({audited: rows.length, trusted: rows.filter(row => row.flag === true).length, opaqueButUnclaimed: conservative}))
  // Earth, Moon, Mars, Io, Ceres and Vesta are the bodies the fast path is expected to serve.
  for (const id of ['earth', 'moon', 'mars', 'io', 'ceres', 'vesta']) expect(rows.some(row => row.id === id && row.flag === true)).toBe(true)
  // Gaps are never claimed away: every level with a hole is unclaimed, e.g. Mercury, Venus, Triton and the Rhea/Iapetus detail levels.
  for (const id of ['mercury', 'venus', 'triton', 'charon', 'pluto']) {
    expect(rows.filter(row => row.id === id).every(row => row.flag !== true && row.transparent > 0)).toBe(true)
  }
  expect(rows.some(row => row.id === 'rhea' && row.width === 512 && row.flag === true)).toBe(true)
  expect(rows.some(row => row.id === 'rhea' && row.width === 2048 && row.flag !== true && row.transparent > 0)).toBe(true)
}, LONG)

runWebGL('the fast path matches full natural shading across relief, light, clouds, view, strokes, eclipse and force fields', async () => {
  const {page} = await opened()
  const dir = process.env.ORBCRAFT_DISC_SCREENSHOT_DIR
  const {rows, attested} = await call(page, 'pairs', 2048 as never, (dir ? ['plain', 'everything', 'relief-grazing', 'lens', 'mixed-frame'] : []) as never, [] as never)
  // The reader attests the real earth, moon and mars levels, so the fast flag came from the manifest, not from the test.
  expect(attested).toEqual({earth: true, moon: true, mars: true})
  expect(rows.length).toBeGreaterThanOrEqual(30)
  const summary: string[] = []
  for (const row of rows) {
    expect({name: row.name, error: row.error}).toEqual({name: row.name, error: 0})
    expect(row.covered).toBeGreaterThan(1000)
    // The comparison is only meaningful if the two frames really used different programs.
    expect(row.slowKinds.length).toBeGreaterThan(0)
    expect(row.slowKinds.every((kind: string) => kind.startsWith('natural'))).toBe(true)
    if (row.name === 'mixed-frame') {
      expect(row.fastKinds.some((kind: string) => kind.startsWith('mapped'))).toBe(true)
      // The body without an image keeps the full material in the same frame.
      expect(row.fastKinds.some((kind: string) => kind.startsWith('natural'))).toBe(true)
    } else {
      expect({name: row.name, kinds: row.fastKinds.every((kind: string) => kind.startsWith('mapped'))}).toEqual({name: row.name, kinds: true})
    }
    // Pixels that held still in every render of both programs agree to the last bit, except a stray one-step pixel inside the
    // disc and, at the antialiased limb, steps no larger than the program's own frame to frame noise (at least 1).
    // Pixels that moved overlap between the programs to within the same bound.
    expect({name: row.name, ...agreement(row)}).toEqual({name: row.name, inner: true, rim: true, gap: true})
    summary.push(`${row.name}:${row.inner}+${row.rim}/${row.noisy}/${row.gapMax}`)
    if (dir && row.sheet) await Bun.write(join(dir, `opaque-${row.name}.png`), Buffer.from(row.sheet.split(',')[1], 'base64'))
  }
  console.log(`${angle} pairs (inner+rim differing / moving / gap):`, summary.join(' '))
  if (hardware) {
    // A deterministic device repeats itself exactly, so the comparison above is a plain pixel comparison there.
    expect(rows.every(row => row.noisy === 0)).toBe(true)
  }
}, LONG)

runWebGL('a partly transparent map keeps the procedural ground in its gaps; a wrong attestation would not', async () => {
  const {page} = await opened()
  const r = await call(page, 'holes')
  // Honest: no attestation, full material; the gap shows the same terrain as a disc without any map.
  expect(r.honestKinds).toEqual(['natural'])
  expect(r.inHoleSame).toBe(r.inHoleTotal)
  // Sensitivity: claiming the same holed map opaque selects the fast path and flattens the gap; the check sees it.
  expect(r.wrongKinds).toEqual(['mapped'])
  expect(r.inHoleWrongSame).toBeLessThan(r.inHoleTotal / 2)
  expect(r.honestVsWrong.solidChanged).toBeGreaterThan(5000)
  // A solid copy of the same artwork: fast path, looks the same as the full material.
  expect(r.solidFullKinds).toEqual(['natural'])
  expect(r.solidFastKinds).toEqual(['mapped'])
  looksSame(r.solid, 'solid map')
}, LONG)

runWebGL('real levels: the reader attestation alone chooses the program, and unattested maps keep their terrain', async () => {
  const {page} = await opened()
  const levels: [number, number, boolean][] = [
    [199, 512, false], [199, 2048, false], // Mercury: observation gaps
    [605, 512, true], [605, 2048, false], // Rhea: the coarse level is gap free, the detailed one is not
    [608, 512, true], [608, 2048, false],
    [606, 512, false], // Titan
    [399, 2048, true], [301, 2048, true], [2000001, 2048, true],
  ]
  const rows = await call(page, 'select', levels.map(([body, width]) => [body, width]) as never)
  expect(rows.length).toBe(levels.length)
  rows.forEach((row, i) => {
    const label = `${row.body}@${row.width}`
    expect({label, attested: row.attested}).toEqual({label, attested: levels[i][2]})
    expect({label, kinds: row.kinds}).toEqual({label, kinds: [levels[i][2] ? 'mapped' : 'natural']})
    // Neither program leaves a flat disc over the pole: the map or the terrain shows.
    expect(row.colours).toBeGreaterThan(100)
    expect({label, same: row.sameAsUnflagged <= 16}).toEqual({label, same: true})
  })
}, LONG)

runWebGL('upload failure, refusal and eviction fall back to the full material without stale bindings or leaks', async () => {
  const {page} = await opened()
  const r = await call(page, 'uploads')
  // A good upload takes the fast path and shows the map.
  expect(r.goodKinds).toEqual(['mapped'])
  expect(r.goodVsNone).toBeGreaterThan(20000)
  // A texture that fails to upload (tainted cross-origin image): attested, but looks exactly like a disc without a map.
  expect(r.foreignKinds).toEqual(['natural'])
  looksSame(r.foreignVsNone, 'cross-origin upload failure')
  expect(r.foreignLeak).toBe(0)
  // Good, failing and good bodies in one frame: no binding or flag carries over from a neighbour.
  expect(r.sequenceKinds.sort()).toEqual(['mapped', 'natural'])
  looksSame(r.sequence, 'good, failed, good in one frame')
  // A zero upload budget and an image beyond the texture limit never upload and never take the fast path.
  expect(r.zeroBudgetKinds).toEqual(['natural'])
  expect(r.zeroBudgetUploads).toBe(0)
  looksSame(r.zeroBudget, 'zero budget')
  expect(r.oversizeKinds).toEqual(['natural'])
  expect(r.oversizeUploads).toBe(0)
  looksSame(r.oversize, 'oversize image')
  // Two attested maps that cannot both stay resident: the budget thrashes but every frame is right.
  expect(r.crowdKinds).toEqual(['mapped'])
  looksSame(r.crowd, 'evicting budget')
  expect(r.crowdUploadsPerFrame).toBeLessThanOrEqual(2)
  expect(r.crowdError).toBe(0)
  expect(r.textureLeak).toBe(0)
}, LONG)

runWebGL('context loss draws nothing, restores to the same pixels and never touches an unready program', async () => {
  const {page} = await opened()
  const r = await call(page, 'loss')
  expect(r.first).toEqual(['mapped'])
  expect(r.duringLoss).toEqual({returned: false, ready: false, status: 'lost', drawn: 0})
  // After restoration the first frames may use a simpler material, never an empty frame, and settle on the fast path.
  expect(r.trail.length).toBeGreaterThan(0)
  for (const frame of r.trail) {
    expect(frame.returned).toBe(true)
    expect(frame.kinds.length).toBeGreaterThan(0)
  }
  expect(r.after).toEqual(['mapped'])
  looksSame(r.compared, 'after restore')
  expect(r.uploadsAfter).toBe(3)
  expect(r.violations).toEqual([])
  expect(r.error).toBe(0)
  expect(r.status).toBe('ready')
}, LONG)

runWebGL(`960x540 real data, one script: first load and steady frames (${angle})`, async () => {
  const source = await code()
  const rows = await bench({angle, w: 960, h: 540, imageWidth: 4096, rich: false, samples: hardware ? 12 : 3, batch: hardware ? 20 : 1}, source)
  const [full, mapped] = rows
  console.log(JSON.stringify(rows.map(row => ({renderer: row.renderer, parallel: row.parallel, mode: row.mode, steadyMs: +row.steady.median.toFixed(3),
    firstDrawMs: Math.round(row.cold.firstDrawMs), firstIntendedMs: Math.round(row.cold.firstIntendedMs), settledMs: Math.round(row.cold.settledMs),
    longestRenderMs: Math.round(row.cold.longestRenderMs), frames: row.cold.frameCount, linked: row.cold.linked}))))
  for (const row of rows) {
    const intended = row.mode === 'mapped' ? 'mapped' : 'natural'
    expect(row.cold.error).toBe(0)
    expect(row.steady.error).toBe(0)
    expect(row.cold.violations).toEqual([])
    expect(Number.isFinite(row.cold.settledMs)).toBe(true)
    expect(row.steady.kinds.every((kind: string) => kind.startsWith(intended))).toBe(true)
    // The 4096 × 2048 map uploads once and stays resident.
    expect(row.steady.uploads).toBe(1)
    for (const frame of row.cold.frames) {
      // A frame is whole or absent: nothing is drawn while not ready, and a drawn full-screen body is never blank.
      if (!frame.returned) expect(frame.kinds).toEqual([])
      else expect(frame.alpha).toBe(255)
      // The fast material never draws before the driver completed it (violations is empty) and the full material is
      // not what a fast frame waits behind.
      if (row.mode === 'mapped') expect(frame.kinds.every((kind: string) => !kind.startsWith('natural'))).toBe(true)
    }
  }
  // The expensive procedural material is not even compiled to wait for the fast one.
  expect(mapped.cold.linked.some((label: string) => label.startsWith('natural'))).toBe(false)
  expect(full.cold.linked.some((label: string) => label.startsWith('mapped'))).toBe(false)
  expect(mapped.cold.settledMs).toBeLessThan(full.cold.settledMs)
  expect(mapped.steady.median).toBeLessThan(full.steady.median)
}, LONG)

runWebGL('the same full-screen frame looks the same with the fast path', async () => {
  const {page} = await opened()
  const r = await call(page, 'fullscreen', {w: 960, h: 540, imageWidth: 4096, rich: false, repeats: hardware ? 1 : 2} as never)
  expect(r.slowKinds).toEqual(['natural'])
  expect(r.fastKinds).toEqual(['mapped'])
  expect(r.error).toBe(0)
  expect(agreement(r)).toEqual({inner: true, rim: true, gap: true})
}, LONG)

runWebGL('the program-use instrumentation sees a program used before the driver completed it', async () => {
  const {page, parallel} = await opened()
  const seen = await call(page, 'canary')
  if (!parallel) expect(seen).toBeNull()
  else expect(seen).toEqual(['use:mapped'])
}, LONG)

runWebGL('deferred compilation never uses a program before the driver reports it complete', async () => {
  const source = await code()
  const rows = await bench({angle, w: 960, h: 540, imageWidth: 4096, rich: true, samples: 2, batch: 1, defer: true, modes: ['mapped']}, source)
  const [row] = rows
  console.log(JSON.stringify({renderer: row.renderer, parallel: row.parallel, settledMs: Math.round(row.cold.settledMs), createMs: +row.cold.createMs.toFixed(1),
    firstDrawMs: Math.round(row.cold.firstDrawMs), firstIntendedMs: Math.round(row.cold.firstIntendedMs), longestRenderMs: Math.round(row.cold.longestRenderMs),
    kinds: row.cold.frames.map(frame => `${frame.returned ? 'F' : '-'}${frame.kinds.join('+')}`).slice(0, 30)}))
  expect(row.cold.error).toBe(0)
  expect(row.cold.violations).toEqual([])
  expect(Number.isFinite(row.cold.settledMs)).toBe(true)
  expect(row.steady.kinds.every((kind: string) => kind.startsWith('mapped'))).toBe(true)
  for (const frame of row.cold.frames) {
    if (!frame.returned) expect(frame.kinds).toEqual([])
    else expect(frame.alpha).toBe(255)
  }
  if (row.parallel) {
    // With background compilation the host got control back before any program existed, and drew only complete ones.
    expect(row.cold.createMs).toBeLessThan(250)
  }
}, LONG)
