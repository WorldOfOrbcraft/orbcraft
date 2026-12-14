#!/usr/bin/env bun
// Weakens the rules of the view culling one at a time and runs the unit tests that are to catch each.
//
//   bun tools/weakenings.ts [name ...] [--jobs=4] [--all-tests] [--keep] [--json]
//   node tools/weakenings.ts ...   (the same: the tests are run by `bun test`, found on the PATH)
//
// Each weakening is one text replacement in one source file, made in a copy of src/ and tests/ under
// .local/weaken/<name>/ (inside the checkout, so that dependencies resolve as they do for the sources), where the
// unit tests of the culling are run (`SPECS`; --all-tests runs tests/unit whole). A weakening passes when the tests
// fail with it; the copy without any weakening (`none`) has to pass them. The text to replace has to occur exactly
// once, so that a change to the sources that moves a rule makes this script fail rather than test nothing.
// docs/frames-0154.md, docs/frames-more-0155.md, docs/frames-core-0155.md, docs/cull-dev-0156.md and docs/view-labels-0158.md list the weakenings and
// the tests that catch each.
import {spawn} from 'node:child_process'
import {cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const args = process.argv.slice(2)
const jobs = Number(args.find(arg => arg.startsWith('--jobs='))?.slice(7) ?? 4)
const keep = args.includes('--keep'), json = args.includes('--json'), allTests = args.includes('--all-tests')

/** The unit tests of the culling, of the frames and of their registration. */
export const SPECS = ['circle-poles', 'cull-exact', 'frame-conic', 'frame-core-0155', 'frame-maps', 'frame-margins', 'frame-monotone', 'frame-split', 'paint-view', 'sphere-caps', 'view-cost', 'view-cull-dev-0156', 'view-geometry', 'view-idle', 'view-labels-0158', 'view-runs', 'view-0159']
  .map(name => `tests/unit/${name}.spec.ts`)

const caps = 'src/overlays/caps.ts', frames = 'src/core/frames.ts', projection = 'src/core/projection.ts'
const conic = 'src/core/framesConic.ts', transverse = 'src/core/framesTransverse.ts', view = 'src/overlays/viewGeometry.ts'
const byId = (id: string) => `src/projections/by-id/${id}.ts`
const regions = 'src/overlays/regions.ts', regionDraw = 'src/overlays/regionDraw.ts', culling = 'src/overlays/culling.ts'
/** [name, rule, file, text, weakened text]. */
type Weakening = [string, string, string | null, string, string]
export const WEAKENINGS: Weakening[] = [
  // How a map is known by its formula (`frameOf`).
  ['frame-shape', 'a frame is tried only in the pass of its shape', caps, "      if (frame.shape === 'azimuthal' === pass > 0) continue\n", ''],
  ['azimuthal-circle', 'azimuthal frames are tried only under a clip circle', caps, 'for (let pass = circle ? 0 : 1; !raw && pass < 2; pass++)', 'for (let pass = 0; !raw && pass < 2; pass++)'],
  ['probe-tolerance', 'the ten points match to a millionth of a pixel and a billionth of the scale', caps, 'tolerance = 1e-6 + 1e-9 * k', 'tolerance = 1e-6 + 1e-6 * k'],
  ['side-margin', 'a point is beyond a side only a thousandth of a pixel clear of it', caps, 'const clear = 1e-3 + 1e-9 * k', 'const clear = 0'],
  ['reach-margin', 'the azimuthal reach lies a millionth of a radian beyond the clip circle', caps, 'Math.cos(Math.min(Math.PI, angle * RAD + 1e-6))', 'Math.cos(Math.min(Math.PI, angle * RAD))'],
  // What the formula says of a cap (`beyondFrame`).
  ['reach-clamp', 'nothing from beyond the reach counts (from = low)', caps, 'from = Math.max(-dx >= cos ? -1 : dx * cos - sx * sin, reach)', 'from = -dx >= cos ? -1 : dx * cos - sx * sin'],
  ['room', 'a relative room of 1e-12 on s and f (ROOM)', caps, 'const ROOM = 1e-12', 'const ROOM = 0'],
  ['pole-clearance', 'a pseudocylindrical cap keeps 1e-4 rad clear of the poles', caps, 'const POLE_CLEAR = Math.cos(1e-4)', 'const POLE_CLEAR = Math.cos(1e-8)'],
  ['cut-clearance', 'a pseudocylindrical cap keeps a millionth of a radian clear of the cut', caps, 'if (!(lon - half > -Math.PI + 1e-6 && lon + half < Math.PI - 1e-6)) return false', 'if (!(lon - half > -Math.PI && lon + half < Math.PI)) return false'],
  ['top-bracket', 'the bracket of the top is found at the top, with room', caps, 'crossing(raw, frame.top + 1e-12)', 'crossing(raw, frame.top - 1e-9)'],
  ['f-grid-side', 'f at the farthest latitude is read at the far side of its grid cell', caps, 'grid[Math.ceil(far * GRID)] * (1 - ROOM), grid[Math.floor(near * GRID)]', 'grid[Math.floor(far * GRID)] * (1 - ROOM), grid[Math.floor(near * GRID)]'],
  ['s-grid-side', 's at the innermost x is read at the inner side of its grid cell', caps, 'grid[Math.min(GRID, Math.ceil(h))], grid[Math.max(0, Math.floor(f))])) return true', 'grid[Math.max(0, Math.floor(h))], grid[Math.max(0, Math.floor(f))])) return true'],
  // What a monotone frame says of a cap (`boxBeyond`, `boxSize`).
  ['monotone-branch', 'a monotone frame is not read as an azimuthal one', caps, 'if (!frame.cylindrical && !monotone) {', 'if (!frame.cylindrical) {'],
  ['monotone-x-corner', 'x is largest east of the middle at the latitude nearest the equator', caps, 'boxSize(frame, reading, east, near, 0, true)', 'boxSize(frame, reading, east, far, 0, true)'],
  ['monotone-y-corner', 'y is largest north of the equator at the longitude farthest from the middle', caps, 'boxSize(frame, reading, wide, most, BOX, true)', 'boxSize(frame, reading, narrow, most, BOX, true)'],
  ['monotone-longitude-cell', 'x and y are read at the side of the longitude cell their bound asks', caps, '(up ? Math.ceil(i) : Math.floor(i))', 'Math.round(i)'],
  ['monotone-latitude-cell', 'x and y are read at the side of the latitude cell their bound asks', caps, '(up === (at > 0) ? Math.ceil(j) : Math.floor(j))', 'Math.floor(j)'],
  // Lines given whole before they are prepared, and prepared in idle time (`viewGeometry`).
  ['idle-first', 'a line is given whole before it is prepared only from LINES_WHOLE_FIRST', 'src/overlays/viewShare.ts', 'LINES_WHOLE_FIRST = 0.4', 'LINES_WHOLE_FIRST = 0'],
  ['idle-groups', 'idle time makes the groups of a geometry of several', 'src/overlays/viewGeometry.ts', 'if (known === undefined || Array.isArray(known)) groupsOf(', 'if (false) groupsOf('],
  ['idle-prepared', 'a prepared geometry is judged, not given whole', 'src/overlays/viewGeometry.ts', 'if (early && groupsByLines.get(geometry.coordinates) === undefined)', 'if (early)'],
  // The registry (`src/core/frames.ts`) and what registers in it.
  ['registry-order', 'registeredProjectionFrames lists the azimuthal frames first', frames, "return [...registered.filter(frame => frame.shape === 'azimuthal'), ...registered.filter(frame => frame.shape !== 'azimuthal')]", 'return [...registered]'],
  ['registry-once', 'a frame is registered once', frames, 'if (!registered.includes(frame)) registered.push(frame)', 'registered.push(frame)'],
  ['create-registers', 'createProjection registers the frame of its map', projection, '  // The view culling knows a map that has been made here by its formula.\n  if (definition.frame) registerProjectionFrame(definition.frame)\n', ''],
  ['define-registers', 'registerProjection registers the frame of a definition', 'src/core/projectionRegistry.ts', "  if (definition.frame) registerProjectionFrame(definition.frame)\n  rangeKind = ''", "  rangeKind = ''"],
  ['equal-earth-frame', 'the Equal Earth definition carries its frame', projection, 'unitWidth: 5.413259967393, frame: equalEarthFrame}', 'unitWidth: 5.413259967393}'],
  ['other-frame', 'a definition carries the frame of its own map', projection, 'unitWidth: 5.413259967393, frame: equalEarthFrame}', 'unitWidth: 5.413259967393, frame: naturalEarthFrame}'],
  // The formulas of the catalogue's frames.
  ['robinson-table', "the Robinson frame's table is d3-geo-projection's", 'src/projections/by-id/robinson.ts', '0.9216, 0.7900155506159884', '0.9217, 0.7900155506159884'],
  ['mollweide-iteration', "the Mollweide frame iterates as d3-geo-projection does", 'src/projections/by-id/mollweide.ts', 'while (Math.abs(delta) > 1e-6 && --i > 0)', 'while (Math.abs(delta) > 1e-3 && --i > 0)'],
  ['winkel-formula', "the Winkel tripel frame is d3-geo-projection's formula", 'src/projections/by-id/winkel-tripel.ts', 'c = cosy * Math.cos(half)', 'c = cosy * Math.sin(HALF_PI - half)'],
  ['winkel-shape', 'the Winkel tripel frame is monotone', 'src/projections/by-id/winkel-tripel.ts', "shape: 'monotone'", "shape: 'pseudocylindrical'"],
  ['gnomonic-shape', 'the gnomonic frame is azimuthal', 'src/projections/by-id/gnomonic.ts', "shape: 'azimuthal'", "shape: 'pseudocylindrical'"],
  // Frames that read their own bounds: the conic maps and transverse Mercator (0.15.5, docs/frames-more-0155.md).
  ['conic-centred', 'the formula of a cone is moved to put the middle of the turned sphere at 0', conic, 'readingOf(centred(cone))', 'readingOf(cone)'],
  ['reading-dispatch', 'beyondFrame asks a frame that reads its own bounds', caps, '  if (reading) return reading.beyond(frame, west, east, least, most)\n', ''],
  ['roll-turn', 'a frame with a roll is tried on the sphere turned by it', caps, 'geoRotation([rotate[0], rotate[1], (rotate[2] ?? 0) + roll])', 'geoRotation([rotate[0], rotate[1], rotate[2] ?? 0])'],
  ['roll-marks', 'the turn of a rolled map is the one d3 applies, for its marks and seam too', caps, '  if (frame) turned = frame.turned!\n', '  if (frame) {}\n'],
  ['conic-parallels', 'a conic frame reads the parallels of the projection', conic, 'const cone = make(p[0] * RAD, p[1] * RAD)', 'const cone = make(30 * RAD, 30 * RAD)'],
  ['conic-room', 'a relative room of 1e-12 on the box of a cone', conic, 'EPSILON = 1e-6, BANDS = 64, ROOM = 1e-12', 'EPSILON = 1e-6, BANDS = 64, ROOM = 0'],
  ['conic-sin-peak', 'sin nλ is 1 where a quarter turn lies inside the box', conic, '      if (holds(lo, hi, HALF_PI)) s1 = 1\n', ''],
  ['conic-sin-trough', 'sin nλ is -1 where minus a quarter turn lies inside the box', conic, '      if (holds(lo, hi, -HALF_PI)) s0 = -1\n', ''],
  ['conic-cos-peak', 'cos nλ is 1 where the middle meridian lies inside the box', conic, '      if (holds(lo, hi, 0)) c1 = 1\n', ''],
  ['conic-rho-ends', 'ρ is read at both the least and the most latitude', conic, 'const ra = Math.min(r0, r1), rb = Math.max(r0, r1)', 'const ra = r0, rb = r0'],
  ['transverse-room', 'a relative room of 1e-12 on the box of transverse Mercator', transverse, 'BANDS = 64, ROOM = 1e-12', 'BANDS = 64, ROOM = 0'],
  ['transverse-y', 'y of transverse Mercator is minus the turned longitude', transverse, '-west + ry < frame.bottom || -east - ry > frame.top', 'east + ry < frame.bottom || west - ry > frame.top'],
  // Runs and groups of lines under a clip circle that is not half the globe (#11).
  ['chord-clearance', 'a run or a group goes as one only when its cap keeps 3e-6 rad clear of where d3 draws chords', caps, 'Math.sqrt(Math.max(0, 1 - d * d)) * cap[5] > 3e-6', 'Math.sqrt(Math.max(0, 1 - d * d)) * cap[5] > -2'],
  ['chord-runs', 'runs and groups ask capChordFree', view, 'return stretchUnseen(view, cap, longest) === 1 && capChordFree(view, cap)', 'return stretchUnseen(view, cap, longest) === 1'],
  // The scheduler of the preparation in a realm without requestIdleCallback (#35).
  ['idle-host', 'a scheduler set by the host is used', view, 'const idle = hostIdle ?? (globalThis', 'const idle = (globalThis'],
  ['idle-slice', 'a period of sliceIdle lasts its slice', view, 'const until = performance.now() + slice', 'const until = performance.now() + 1000'],
  // Maps that turn or clip otherwise than they say, with no frame registered (0.15.5, docs/frames-core-0155.md).
  ['unframed-roll', 'transverse Mercator without its frame is culled on the turn d3 applies', caps, 'if (fitsFormula(projection, rolled, transverseRaw)) turned = rolled', 'if (false) turned = rolled'],
  ['circle-holds', 'a map that clips to another circle than its rotation says is not culled', caps, "  if (circle && !frame && typeof projection.stream === 'function' && !circleHolds(projection, turned, angle)) return null\n", ''],
  ['circle-inside', 'a point near the circle is drawn exactly when it lies inside it', caps, '      return seen === inside\n', '      return true\n'],
  ['circle-where', 'a point d3 draws is drawn where the projection puts it', caps, 'if (seen && !(pixel && Math.abs(sx - pixel[0]) + Math.abs(sy - pixel[1]) < 1e-6)) return false', 'if (false) return false'],
  ['own-stream', 'a projection that makes a stream of its own each time is not culled', caps, 'projection.stream(sink) !== projection.stream(sink)', 'false'],
  // 0.15.9 (docs/view-0159.md, #46): the clip circle of a map without a frame is asked of d3 without the rectangle, a
  // hundred-millionth of a radian either side of it.
  ['circle-unclipped', 'the circle is asked of d3 with the clip rectangle taken off', caps, '    clips.postclip(unclipped)\n', ''],
  ['circle-probe-distance', 'the points asked lie 1e-8 rad either side of the circle', caps, 'const CIRCLE_PROBE = 1e-8', 'const CIRCLE_PROBE = 1e-4'],
  ['circle-restore', 'the clip rectangle is put back after the circle is asked', caps, '    if (extent) clips.clipExtent!(extent)\n    else clips.postclip(before)\n', '    clips.postclip(before)\n'],
  // 0.15.9 (#67): an azimuthal map has no seam, and an edge along a turned meridian holds back the start only where d3 asks.
  ['azimuthal-seam', 'an azimuthal map whose formula is known has no cut at the turned antimeridian', caps, ' && !(frame && !frame.cylindrical && !frame.monotone && !frame.reading)) {', ') {'],
  ['passage-asked', 'an edge along a turned meridian holds back the start only where d3 looks along it', caps, ' && passageAsked(t, x0, y0, z0, x, y, z)) {', ') {'],
  ['passage-box', 'd3 looks along an edge only when the codes of its ends share no bit', caps, ' || !(boxSide(x0, y0, z0, small, r) & boxSide(x, y, z, small, r))\n', ' || true\n'],
  // 0.15.9 (#9): ring points thinned against the formula under a clip circle, and a point beyond the view.
  ['circle-thinned', 'rings are thinned against the formula of a map under its clip circle', caps, '  if (!view.sides && !(polygon && frame)) return 1', '  if (!view.sides && !(polygon && frame && !view.outer)) return 1'],
  ['circle-tight', 'under a clip circle a run stays whole when its end lies as close to the point before it as d3 tells apart', caps, ' && !(circle && (near(points, gone, gone - 1) || near(points, gone, s)))', ''],
  ['point-state', 'a point is unseen where the caps of the view tell it of a cap of no width', 'src/overlays/pointInView.ts', '    return state !== 0 && ', '    return '],
  ['point-sides', 'a point beyond a side of the view is unseen', 'src/overlays/pointInView.ts', 'capBeyondSide(view.sides!, cap, 1)', 'capBeyondSide(view.sides!, cap, 0)'],
  // The frames the definitions carry, and the first sight of a line on a map whose frame reads its own bounds.
  ['conic-definition', 'the conformal conic definition carries its frame', byId('conic-conformal'), " frame: conicConformalFrame, latitudeRange", " latitudeRange"],
  ['transverse-definition', 'the transverse Mercator definition carries its frame', byId('transverse-mercator'), " frame: transverseMercatorFrame, bounds", " bounds"],
  ['reading-first', 'a frame that reads its own bounds says from what share a line goes whole before it is prepared', view, 'share >= (view.frame?.reading?.first ?? LINES_WHOLE_FIRST)', 'share >= LINES_WHOLE_FIRST'],
  ['conic-first', 'a line on a cone goes whole before it is prepared at any share', conic, '    first: 0,\n', '    first: 0.4,\n'],
  ['transverse-first', 'a line on transverse Mercator goes whole before it is prepared from a fifth of the sphere', transverse, '  first: 0.2,\n', '  first: 0.4,\n'],
  // 0.15.6 (docs/cull-dev-0156.md): the opposite point of the rectangle's cap, the circle of a framed map, the warning and
  // the Sphere of a plane frame.
  ['opposite-shown', 'the point opposite the cap, shown in the rectangle, tells no cap', caps, 'if (!at || at[0] < x0 - 1', 'if (true || at[0] < x0 - 1'],
  ['opposite-drawn', 'the point opposite the cap tells no cap when d3 draws it there, though it does not come back as itself', caps, '    if (!(circle && (px * circle[0] + py * circle[1] + pz * circle[2]) / pl < circle[4])) return null\n', ''],
  ['opposite-around', 'four points round the opposite one are looked at too', caps, 'for (let k = 0; k < 5; k++) {', 'for (let k = 0; k < 1; k++) {'],
  ['framed-circle', 'a map whose frame fits is not asked points of its clip circle', caps, 'if (circle && !frame && typeof projection.stream', 'if (circle && typeof projection.stream'],
  ['warn-view', 'viewGeometry warns in development when a view of a sphere is not culled', view, "process.env.NODE_ENV !== 'production') warnUnculled(projection)", "process.env.NODE_ENV === 'never') warnUnculled(projection)"],
  ['warn-regions', 'drawRegions warns in development when a view of a sphere is not culled', regions, '  if (!canvas && !sphereView(projection)) warnUnculled(projection)\n', ''],
  ['plane-sphere', 'a plane frame draws the Sphere as its outline', regionDraw, '    made.sphere = () => {', '    made.sphere ??= () => {'],
  // 0.15.8 (docs/view-labels-0158.md, #68): regions off the canvas of a map of a sphere without a clip rectangle.
  ['canvas-off', 'drawRegions leaves out only the regions that its view of the canvas does not show', regions, 'return given && canvas && !sphereSeen(sphereShapeOf(geometry, polar), canvas) ? undefined : given', 'return given && canvas ? undefined : given'],
  ['canvas-unseen', 'a region off the canvas is judged again by the next draw', regionDraw, 'if (given === undefined) return cache.paths[i] = unseen ??= new Path2D()', 'if (given === undefined) return cache.paths[i] = nothing ??= new Path2D()'],
  ['canvas-pen', 'the canvas of drawRegions is grown by the widest stroke', regions, 'seen && [seen.x0, seen.y0, seen.x1, seen.y1]', 'seen && [seen.lx0, seen.ly0, seen.lx1, seen.ly1]'],
  ['canvas-restore', 'the projection gets its own clipping back after the view of the canvas is made', culling, '  } finally {\n    settings.postclip(before)\n  }', '  } finally {\n  }'],
  ['canvas-own-clip', 'a projection with a clipping of its own gets no view of the canvas', culling, '(before as (stream: unknown) => unknown)(probe) !== probe', 'false'],
  ['painter-reach', 'the canvas of the painter is grown by half the pen and two pixels', regions, 'const room = width / 2 + soft,', 'const room = 0,'],
  ['painter-off', 'the painter leaves out only the regions that its view of the canvas does not show', regions, 'canvas.seen[i] = sphereSeen(sphereShapeOf(geometryAt(level, i), polar), canvas.view) ? 1 : -1', 'canvas.seen[i] = -1'],
  ['state-canvas', 'cullingState with a canvas tells the culling by the canvas that drawRegions makes', culling, "options.canvas && canvasView(projection, options.canvas) ? {mode: 'canvas', reason: null}", "false ? {mode: 'canvas', reason: null}"],
  ['painter-borders', 'the painter leaves out only the borders that its view of the canvas does not show', regions, '(!canvas || lineSeen(canvas, all, k))', '(!canvas)'],
]

const only = args.filter(arg => !arg.startsWith('--'))
const chosen: Weakening[] = [['none', 'nothing weakened', null, '', ''], ...WEAKENINGS.filter(([name]) => !only.length || only.includes(name))]
if (only.some(name => !WEAKENINGS.some(([known]) => known === name))) throw Error(`Unknown weakening: ${only.filter(name => !WEAKENINGS.some(([known]) => known === name)).join(', ')}`)

function prepare([name, , file, text, weakened]: Weakening) {
  const dir = join(root, '.local', 'weaken', name)
  rmSync(dir, {recursive: true, force: true})
  mkdirSync(dir, {recursive: true})
  for (const part of ['src', 'tests', 'bunfig.toml', 'package.json']) cpSync(join(root, part), join(dir, part), {recursive: true})
  if (file) {
    const path = join(dir, file), source = readFileSync(path, 'utf8').replace(/\r\n/g, '\n'), times = source.split(text).length - 1
    if (times !== 1) throw Error(`${name}: the text to weaken occurs ${times} times in ${file}`)
    writeFileSync(path, source.replace(text, weakened))
  }
  return dir
}

/** Bun itself under Bun, and `bun` from the PATH under Node, which has no test runner of the kind the specs are written for. */
const bun = typeof globalThis.Bun !== 'undefined' ? process.execPath : 'bun'
function bunTest(cwd: string, argv: readonly string[]) {
  return new Promise<{out: string; err: string; code: number | null}>((done, fail) => {
    const child = spawn(bun, argv, {cwd, stdio: ['ignore', 'pipe', 'pipe']})
    let out = '', err = ''
    child.stdout.setEncoding('utf8').on('data', chunk => {out += chunk})
    child.stderr.setEncoding('utf8').on('data', chunk => {err += chunk})
    child.on('error', error => fail('code' in error && error.code === 'ENOENT' ? Error('tools/weakenings.ts runs the specs with `bun test`: install Bun (bun.sh) and put it on the PATH, or run this script with bun') : error))
    child.on('close', code => done({out, err, code}))
  })
}

async function run(weakening: Weakening) {
  const dir = prepare(weakening), started = performance.now()
  const specs = allTests ? ['./tests/unit'] : SPECS.filter(spec => existsSync(join(dir, spec))).map(spec => './' + spec)
  const {out, err, code} = await bunTest(dir, ['test', '--timeout', '120000', ...specs])
  if (!keep) rmSync(dir, {recursive: true, force: true})
  const failed = [...new Set((out + err).split('\n').filter(line => line.startsWith('(fail)')).map(line => line.slice(7).replace(/ \[[\d.]+m?s\]$/, '')))]
  return {name: weakening[0], rule: weakening[1], failed: code !== 0, tests: failed, seconds: Math.round((performance.now() - started) / 1000)}
}

const results: Awaited<ReturnType<typeof run>>[] = [], queue = [...chosen]
await Promise.all(Array.from({length: Math.max(1, jobs)}, async () => {
  for (let next; (next = queue.shift());) {
    const result = await run(next)
    results.push(result)
    if (!json) console.log(`${result.name === 'none' ? (result.failed ? 'FAIL' : 'ok  ') : result.failed ? 'ok  ' : 'MISS'} ${result.name.padEnd(20)} ${result.seconds}s  ${result.tests.slice(0, 3).join(' | ')}${result.tests.length > 3 ? ` (+${result.tests.length - 3})` : ''}`)
  }
}))
results.sort((a, b) => chosen.findIndex(([name]) => name === a.name) - chosen.findIndex(([name]) => name === b.name))
if (json) console.log(JSON.stringify(results))
const control = results.find(result => result.name === 'none')!, missed = results.filter(result => result.name !== 'none' && !result.failed)
if (!json) console.log(`${results.length - 1} weakenings, ${results.length - 1 - missed.length} caught${missed.length ? `, missed: ${missed.map(result => result.name).join(', ')}` : ''}; without a weakening the tests ${control.failed ? 'FAIL' : 'pass'}`)
process.exitCode = control.failed || missed.length ? 1 : 0
