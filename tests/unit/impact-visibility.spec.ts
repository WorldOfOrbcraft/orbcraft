import {test, expect} from 'bun:test'
import {createOcclusionScene, projectOcclusionPoint, shellTransmittance, traceVisibility, type FragmentVisibility,
  type OccludedFragment, type OccludingSphere, type OcclusionProjection} from '../../src/simulation/impactRock'
import {orbitalCamera} from '../../src/simulation/impactCamera'
import {FRACTURE_FRONT} from '../../src/simulation/impactMotion'

// Independent reference: one ray per pixel, no grid, written from the definitions in docs/impact-visibility.md.
function referenceVisible(p: OcclusionProjection, spheres: readonly OccludingSphere[], f: OccludedFragment, px: number, py: number, open = .55) {
  let o: number[], u: number[]
  if (p.kind === 'orthographic') {o = [(px - p.x) / p.scale, (py - p.y) / p.scale, -1e6]; u = [0, 0, 1]}
  else {const d = [(px - p.x) / p.focal, (py - p.y) / p.focal, 1], n = Math.hypot(...d); o = [0, 0, 0]; u = d.map(v => v / n)}
  const hit = (c: number[], r: number, closest: boolean) => {
    const w = c.map((v, i) => v - o[i]), tc = w[0] * u[0] + w[1] * u[1] + w[2] * u[2]
    const d2 = w[0] ** 2 + w[1] ** 2 + w[2] ** 2 - tc * tc
    if (d2 > r * r) return closest ? tc : undefined
    return tc - Math.sqrt(r * r - d2)
  }
  const tf = hit([f.x, f.y, f.depth], f.radius, true)!
  for (const s of spheres) {
    if (p.kind === 'perspective' && Math.hypot(s.x, s.y, s.depth) <= s.radius) continue
    const t = hit([s.x, s.y, s.depth], s.radius, false)
    if (t === undefined || t <= 0 || t >= tf) continue
    if (s.fracture) {
      const [a, b, c] = s.fracture.direction, m = Math.hypot(a, b, c), n = [a / m, -b / m, -c / m]
      const h = [o[0] + u[0] * t - s.x, o[1] + u[1] * t - s.y, o[2] + u[2] * t - s.depth].map(v => v / s.radius)
      if (FRACTURE_FRONT * s.fracture.progress - Math.hypot(h[0] - n[0], h[1] - n[1], h[2] - n[2]) >= open) continue
    }
    return false
  }
  return true
}
const area = (v: FragmentVisibility) => v.polygons.reduce((sum, q) => {
  let a = 0
  for (let i = 0; i < q.length; i += 2) {const j = (i + 2) % q.length; a += q[i] * q[j + 1] - q[j] * q[i + 1]}
  return sum + a / 2
}, 0)
/** Visible fraction of the footprint: from the polygons, and from the per-pixel reference on a fine lattice. */
function fractions(p: OcclusionProjection, spheres: OccludingSphere[], f: OccludedFragment, v: FragmentVisibility) {
  const {left, top, right, bottom} = v.rect, total = (right - left) * (bottom - top)
  const traced = v.state === 'visible' ? 1 : v.state === 'hidden' ? 0 : area(v) / total
  let shown = 0, n = 0
  const step = (right - left) / 120
  for (let y = top + step / 2; y < bottom; y += step) for (let x = left + step / 2; x < right; x += step) {n++; if (referenceVisible(p, spheres, f, x, y)) shown++}
  return {traced, reference: shown / n}
}

const ortho: OcclusionProjection = {kind: 'orthographic', x: 400, y: 300, scale: 4}
const planet: OccludingSphere = {x: 0, y: 0, depth: 0, radius: 40}

test('a sphere hides a fragment behind it and never one in front of it (orthographic)', () => {
  const scene = createOcclusionScene(ortho, [planet])
  expect(scene.visibility({x: 5, y: -3, depth: 60, radius: 2}).state).toBe('hidden')
  expect(scene.visibility({x: 5, y: -3, depth: -60, radius: 2}).state).toBe('visible')
  // Just above the front surface at the disc centre, the fragment is in front.
  expect(scene.visibility({x: 0, y: 0, depth: -43, radius: 2}).state).toBe('visible')
  // Outside the silhouette entirely: no grid at all.
  const away = scene.visibility({x: 70, y: 0, depth: 80, radius: 2})
  expect(away.state).toBe('visible')
  expect(away.polygons).toHaveLength(0)
})

test('a fragment behind the limb is cut along the silhouette, matching the per-pixel reference', () => {
  const spheres = [planet], f = {x: 40, y: 8, depth: 30, radius: 6}
  const v = createOcclusionScene(ortho, spheres).visibility(f)
  expect(v.state).toBe('partial')
  const {traced, reference} = fractions(ortho, spheres, f, v)
  expect(reference).toBeGreaterThan(.3)
  expect(reference).toBeLessThan(.7)
  expect(Math.abs(traced - reference)).toBeLessThan(.02)
  // Clip path: one closed subpath per polygon, in screen pixels.
  const calls: string[] = []
  traceVisibility({moveTo: () => calls.push('m'), lineTo: () => calls.push('l'), closePath: () => calls.push('z')}, v)
  expect(calls.filter(c => c === 'z')).toHaveLength(v.polygons.length)
})

test('a fragment embedded in the front surface is cut along the intersection, not the limb', () => {
  const spheres = [planet], f = {x: 0, y: 0, depth: -38, radius: 8}
  const v = createOcclusionScene(ortho, spheres).visibility(f)
  expect(v.state).toBe('partial')
  const {traced, reference} = fractions(ortho, spheres, f, v)
  expect(reference).toBeGreaterThan(.2)
  expect(Math.abs(traced - reference)).toBeLessThan(.02)
})

const camera = orbitalCamera({eye: {x: 0, y: 0, z: 0}, direction: {x: 0, y: 0, z: -1}, up: {x: 0, y: 1, z: 0}, fov: 60, width: 960, height: 540})
const lens = (factor = 1, dx = 0, dy = 0): OcclusionProjection => ({kind: 'perspective', x: camera.x * factor + dx, y: camera.y * factor + dy, focal: camera.focal * factor})
const local = (q: {x: number, y: number, z: number}) => camera.local(q)

test('perspective rays follow the orbital camera, including a transient zoom and shake', () => {
  const q = {x: 13, y: -7, z: -90}
  const p = camera.project(q)!, mine = projectOcclusionPoint(lens(), local(q))!
  expect(mine.x).toBeCloseTo(p.x, 9)
  expect(mine.y).toBeCloseTo(p.y, 9)
  const shaken = projectOcclusionPoint(lens(1.3, 5, -4), local(q))!
  expect(shaken.x).toBeCloseTo(p.x * 1.3 + 5, 9)
  expect(projectOcclusionPoint(lens(), {x: 0, y: 0, depth: -1})).toBeUndefined()
})

test('a close lens hides rock behind a foreground planet and cuts it at the true off-axis limb', () => {
  // An off-axis foreground planet projects to an ellipse; the cut must follow the ray-cast limb, not a circle.
  const world = {x: 30, y: 10, z: -80}, near: OccludingSphere = {...local(world), radius: 25}
  const behind = {x: 30 * 3, y: 10 * 3, z: -80 * 3}
  const scene = createOcclusionScene(lens(), [near])
  expect(scene.visibility({...local(behind), radius: 4}).state).toBe('hidden')
  // Same direction, in front of the planet.
  expect(scene.visibility({...local({x: 30 * .5, y: 10 * .5, z: -40}), radius: 2}).state).toBe('visible')
  // Straddling the limb on the far side of the planet.
  const centre = Math.hypot(30, 10, 80), a = Math.asin(25 / centre)
  const dir = [30 / centre, 10 / centre, -80 / centre], side = [1, 0, 0]
  const off = [side[0] - dir[0] * dir[0], -dir[1] * dir[0], -dir[2] * dir[0]], m = Math.hypot(...off)
  const limb = dir.map((d, i) => (d * Math.cos(a) + off[i] / m * Math.sin(a)) * 220)
  const f = {...local({x: limb[0], y: limb[1], z: limb[2]}), radius: 6}
  const v = scene.visibility(f)
  expect(v.state).toBe('partial')
  const {traced, reference} = fractions(lens(), [near], f, v)
  expect(reference).toBeGreaterThan(.25)
  expect(reference).toBeLessThan(.75)
  expect(Math.abs(traced - reference)).toBeLessThan(.02)
})

test('spheres behind the eye, around the eye or behind the fragment never hide it', () => {
  const f = {...local({x: 0, y: 0, z: -50}), radius: 3}
  expect(createOcclusionScene(lens(), [{...local({x: 0, y: 0, z: 60}), radius: 30}]).visibility(f).state).toBe('visible')
  expect(createOcclusionScene(lens(), [{...local({x: 0, y: 0, z: -2}), radius: 10}]).visibility(f).state).toBe('visible')
  expect(createOcclusionScene(lens(), [{...local({x: 0, y: 0, z: -200}), radius: 60}]).visibility(f).state).toBe('visible')
})

test('a breaking shell hides rock until its front opens, then shows it through the hole only', () => {
  // Contact facing the viewer: the hole opens at the disc centre first, leaving an intact ring at the limb.
  const shell = (progress: number): OccludingSphere => ({...planet, fracture: {direction: [0, 0, 1], progress}})
  const behind = {x: 0, y: 0, depth: 60, radius: 4}
  expect(createOcclusionScene(ortho, [shell(.001)]).visibility(behind).state).toBe('hidden')
  // Lead at the centre = FRACTURE_FRONT·t; below `open` the shell still hides.
  expect(createOcclusionScene(ortho, [shell(.5 / FRACTURE_FRONT)]).visibility(behind).state).toBe('hidden')
  const opening = createOcclusionScene(ortho, [shell(.9 / FRACTURE_FRONT)]).visibility(behind)
  expect(opening.state).toBe('visible')
  expect(opening.alpha).toBeGreaterThan(0)
  expect(opening.alpha).toBeLessThan(1)
  expect(createOcclusionScene(ortho, [shell(1.5 / FRACTURE_FRONT)]).visibility(behind).alpha).toBeGreaterThan(.99)
  // A wide fragment behind a half-open shell: visible through the hole, hidden behind the remaining ring. The hole
  // must not be filled as a whole disc.
  const wide = {x: 0, y: 0, depth: 80, radius: 45}, spheres = [shell(1.2 / FRACTURE_FRONT)]
  const v = createOcclusionScene(ortho, spheres).visibility(wide)
  expect(v.state).toBe('partial')
  const {traced, reference} = fractions(ortho, spheres, wide, v)
  expect(Math.abs(traced - reference)).toBeLessThan(.02)
  expect(referenceVisible(ortho, spheres, wide, ortho.x, ortho.y)).toBe(true)
  expect(referenceVisible(ortho, spheres, wide, ortho.x + 38 * ortho.scale, ortho.y)).toBe(false)
  // A whole sphere in the same place hides the centre: negative control for the hole.
  expect(createOcclusionScene(ortho, [planet]).visibility({...behind}).state).toBe('hidden')
})

test('only the part seen through an opened shell is faded; the part beside its limb stays opaque', () => {
  // Contact on the viewer-facing pole and a front lead of 2.3 radii: clear at the centre, veiled near the limb.
  const spheres: OccludingSphere[] = [{...planet, fracture: {direction: [0, 0, 1], progress: 2.3 / FRACTURE_FRONT}}]
  const v = createOcclusionScene(ortho, spheres).visibility({x: 40, y: 0, depth: 30, radius: 6})
  expect(v.state).toBe('visible')
  expect(v.layers).toHaveLength(2)
  const [clearPart, veiledPart] = v.layers
  expect(clearPart.alpha).toBe(1)
  expect(veiledPart.alpha).toBeGreaterThan(0)
  expect(veiledPart.alpha).toBeLessThan(.9)
  // The two clips tile the footprint: their areas add up to the whole rectangle.
  const total = (v.rect.right - v.rect.left) * (v.rect.bottom - v.rect.top)
  const sum = [clearPart, veiledPart].reduce((a, l) => a + area({polygons: l.polygons!} as FragmentVisibility), 0)
  expect(Math.abs(sum / total - 1)).toBeLessThan(.01)
  // Behind a whole sphere there is no veil: one hidden result, no layers.
  const hidden = createOcclusionScene(ortho, [planet]).visibility({x: 0, y: 0, depth: 60, radius: 4})
  expect(hidden.layers).toHaveLength(0)
  // Nothing in the way: one unclipped opaque layer.
  expect(createOcclusionScene(ortho, [planet]).visibility({x: 0, y: 0, depth: -60, radius: 4}).layers).toEqual([{alpha: 1, polygons: null}])
})

test('the shell veil fades smoothly between open and clear', () => {
  expect(shellTransmittance(.55)).toBe(0)
  expect(shellTransmittance(1.35)).toBe(1)
  let last = 0
  for (let x = .55; x <= 1.35; x += .05) {const t = shellTransmittance(x); expect(t).toBeGreaterThanOrEqual(last); last = t}
})

test('inputs are left untouched and invalid spheres are skipped', () => {
  const spheres: OccludingSphere[] = [{...planet, fracture: {direction: [0, 0, 2], progress: .2}}, {x: NaN, y: 0, depth: 0, radius: 3}, {x: 0, y: 0, depth: 0, radius: 0}]
  const copy = JSON.stringify(spheres)
  const scene = createOcclusionScene(ortho, spheres)
  expect(scene.count).toBe(1)
  scene.visibility({x: 0, y: 0, depth: 50, radius: 3})
  expect(JSON.stringify(spheres)).toBe(copy)
  expect(() => createOcclusionScene({kind: 'perspective', x: 0, y: 0, focal: 0}, [])).toThrow(RangeError)
})

test('cost stays bounded: only straddling fragments are gridded, and far fewer rays than a per-pixel pass', () => {
  const spheres: OccludingSphere[] = Array.from({length: 12}, (_, i) => ({x: (i % 4) * 60 - 90, y: Math.floor(i / 4) * 60 - 60, depth: 0, radius: 22}))
  const fragments: OccludedFragment[] = Array.from({length: 256}, (_, i) => ({x: Math.sin(i * 1.7) * 130, y: Math.cos(i * 2.3) * 90, depth: (i % 3 - 1) * 40, radius: 1.5 + (i % 5)}))
  const t0 = performance.now()
  const scene = createOcclusionScene(ortho, spheres)
  const results = fragments.map(f => scene.visibility(f))
  const grid = performance.now() - t0
  let pixels = 0, refRays = 0
  const t1 = performance.now()
  for (const v of results) {
    const {left, top, right, bottom} = v.rect
    for (let y = Math.floor(top); y < bottom; y++) for (let x = Math.floor(left); x < right; x++) {pixels++; refRays += spheres.length; referenceVisible(ortho, spheres, fragments[results.indexOf(v)], x + .5, y + .5)}
  }
  const brute = performance.now() - t1
  const {partial, hidden, rays} = scene.stats
  expect(partial).toBeGreaterThan(0)
  expect(hidden).toBeGreaterThan(0)
  expect(partial).toBeLessThan(fragments.length)
  expect(rays).toBeLessThan(refRays / 4)
  console.log(`occlusion: 256 fragments, 12 spheres, ${partial} partial, ${hidden} hidden, ${rays} rays in ${grid.toFixed(2)} ms; per-pixel reference ${refRays} rays over ${pixels} px in ${brute.toFixed(2)} ms`)
})
