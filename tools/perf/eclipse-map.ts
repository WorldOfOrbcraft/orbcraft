import {mkdirSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {projectionDefinition} from '../../src/core/projection'
import {register as registerMollweide} from '../../src/projections/by-id/mollweide'
import {register as registerStereographic} from '../../src/projections/by-id/stereographic'
import {register as registerAzimuthalEquidistant} from '../../src/projections/by-id/azimuthal-equidistant'
import {triaxialEllipsoid} from '../../src/guides/triaxial'
import {createEclipseField, eclipseVisibility} from '../../src/gpu/eclipse'
import {eclipseCones, eclipseMapPass, mapGridFromInvert, mapPixelGrid, type EclipseMapShape} from '../../src/gpu/eclipseMap'
import {median} from '../../src/perf/stats'

// The eclipse map grid (docs/eclipse-map.md) against a 2D eclipse layer drawn by `projection.invert` and
// `triaxialEllipsoid().surfacePoint` per pixel, on the same inputs (CPU, this process): the grid's build, a pass over
// a held grid (a new instant on a still map) and the per-pixel reference, with the largest visibility difference and
// any disagreement on which pixels are shaded. A Moon-like caster over a WGS 84 Earth, the Sun at 1 au.
//
//   bun tools/perf/eclipse-map.ts [--out dir] [--runs n]
//
// Writes report.json to --out (default .local/eclipse-map). Times are medians of --runs (default 9) after one warm-up.
const args = process.argv.slice(2)
const option = (name: string, fallback: string) => {const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback}
const root = fileURLToPath(new URL('../../', import.meta.url))
const out = resolve(root, option('--out', '.local/eclipse-map'))
const runs = Math.max(3, Number(option('--runs', '9')))
registerMollweide(); registerStereographic(); registerAzimuthalEquidistant()

const R = 6371
const earth: EclipseMapShape = {a: 6378137, b: 6378137, c: 6356752.314245179, latitude: 'planetographic'}
const body = triaxialEllipsoid(earth)
// Sun along −x at 1 au; the Moon 60 R sunward, a little off the axis: its penumbra crosses ~40° of the near side.
const light = {x: -1.496e8, y: 0, z: 0, radius: 695700}
const casters = [{x: -60 * R, y: 0.15 * R, z: 0.3 * R, radius: 1737.4}]
const field = createEclipseField(R, light, casters)!
const geometry = {receiverRadius: R, light, cones: eclipseCones(light, casters), unitMetres: 1000}

/** The reference: what a layer did before the grid, per pixel (projection.invert, surfacePoint, normal, cone, field). */
function reference(invert: (p: [number, number]) => [number, number] | null, w: number, h: number) {
  const vis = new Float32Array(w * h).fill(-1), pixel: [number, number] = [0, 0], sunSine = light.radius / Math.hypot(light.x, light.y, light.z)
  for (let y = 0; y < h; y++) {
    pixel[1] = y + 0.5
    for (let x = 0; x < w; x++) {
      pixel[0] = x + 0.5
      const q = invert(pixel)
      if (!q || !Number.isFinite(q[0]) || !Number.isFinite(q[1]) || Math.abs(q[1]) > 90) continue
      const i = y * w + x, p = body.surfacePoint(q), px = p[0] / 1000, py = p[1] / 1000, pz = p[2] / 1000
      vis[i] = 1
      let inside = false
      for (const cone of geometry.cones) {
        const wx = px - cone.c[0], wy = py - cone.c[1], wz = pz - cone.c[2], t = wx * cone.u[0] + wy * cone.u[1] + wz * cone.u[2]
        if (!(t > 0)) continue
        const lx = wx - t * cone.u[0], ly = wy - t * cone.u[1], lz = wz - t * cone.u[2]
        if (Math.sqrt(lx * lx + ly * ly + lz * lz) <= cone.radius * 1.02 + t * cone.penumbraSlope + 1e-6 * R) inside = true
      }
      if (!inside) continue
      const n = body.normal(q), sx = light.x - px, sy = light.y - py, sz = light.z - pz
      if ((n[0] * sx + n[1] * sy + n[2] * sz) / Math.hypot(sx, sy, sz) < -sunSine) { vis[i] = -2; continue }
      vis[i] = eclipseVisibility(field, px / R, py / R, pz / R)
    }
  }
  return vis
}

const time = (f: () => void) => {f(); const t: number[] = []; for (let k = 0; k < runs; k++) {const s = performance.now(); f(); t.push(performance.now() - s)} return +(median(t) ?? NaN).toFixed(2)}
const views = [['equirectangular', 'equirectangular', 444, 222, undefined], ['mollweide', 'mollweide', 444, 222, undefined],
  ['orthographic', 'orthographic', 432, 432, [180, -10, 0]], ['polar stereographic', 'stereographic', 432, 432, [0, -90, 0]],
  ['azimuthal equidistant', 'azimuthal-equidistant', 432, 432, [175, -10, 0]]] as const
const rows = []
for (const [name, id, w, h, rotate] of views) {
  const p = projectionDefinition(id as never)!.create()
  if (rotate) p.rotate(rotate as unknown as [number, number, number])
  p.precision(0.3).fitExtent([[6, 6], [w - 6, h - 6]], {type: 'Sphere'})
  const invert = (q: [number, number]) => p.invert!(q)
  const size = {width: w, height: h, ratio: 1}
  const grid = mapPixelGrid(p, id, size)
  const referenceMs = time(() => reference(invert, w, h))
  const gridMs = time(() => mapPixelGrid(p, id, size))
  const invertGridMs = time(() => mapGridFromInvert(invert, size))
  let pass = eclipseMapPass(field, grid, earth, geometry)
  const passMs = time(() => {pass = eclipseMapPass(field, grid, earth, geometry, pass.scratch)})
  const ref = reference(invert, w, h), vis = pass.scratch.visibility
  let worst = 0, shadedDiffer = 0
  for (let i = 0; i < w * h; i++) {
    if ((ref[i] >= 0 && ref[i] < 1 - 1e-6) !== (vis[i] >= 0 && vis[i] < 1 - 1e-6)) shadedDiffer++
    if (ref[i] >= 0 && vis[i] >= 0) worst = Math.max(worst, Math.abs(ref[i] - vis[i]))
  }
  const row = {view: name, size: `${w}x${h}`, method: grid.method, checkDegrees: grid.checkDegrees, pixels: pass.pixels, shaded: pass.shaded,
    referenceMs, gridMs, invertGridMs, passMs, newMapMs: +(gridMs + passMs).toFixed(2), visibilityMaxDifference: worst, shadedDiffer}
  rows.push(row)
  console.log(`${name.padEnd(22)} ${row.size} ${grid.method}: reference ${referenceMs} ms | grid ${gridMs} (by invert ${invertGridMs}) + pass ${passMs} | shaded ${pass.shaded} | max |Δv| ${worst} | shaded differ ${shadedDiffer}`)
}
mkdirSync(out, {recursive: true})
writeFileSync(resolve(out, 'report.json'), JSON.stringify({runtime: `bun ${Bun.version}`, platform: process.platform, runs, rows}, null, 2))
console.log(`report ${resolve(out, 'report.json')}`)
