// One implementation of each planar ring concept (0.23.0, docs/planar-0230.md): signed areas, even-odd point tests,
// point-to-segment distances, poles of inaccessibility, scanline inner points and Douglas–Peucker live in
// src/geometry/planar.ts and src/geometry/simplify.ts; ring assembly in src/geometry/nestRings.ts (0.35.0; src/content/nestRings.ts re-exports it). This check fails
// when another module of src defines one again. Run by `bun run check`.
import {readdirSync, readFileSync, statSync} from 'node:fs'
import {join, relative} from 'node:path'

const root = join(import.meta.dir, '..', '..'), src = join(root, 'src')
const HOME = new Set(['src/geometry/planar.ts', 'src/geometry/simplify.ts', 'src/geometry/nestRings.ts'])
/** Definitions that are something else under the same name, or that another line still owns, with the reason. */
const ALLOWED: Record<string, string> = {
  'src/geodesy/ellipsoid.ts:ringArea': 'geodesic area on the ellipsoid, not planar',
  'src/geodesy/triaxialMeasure.ts:ringArea': 'area on a triaxial body, not planar',
  'src/data/mvt.ts:ringArea': 'y-down tile area; data/mvt.ts belongs to lib-runtime-0230 this round',
  'src/content/placing.ts:even-odd': 'content/placing.ts belongs to lib-sphere-0230 this round',
  'src/content/spatial.ts:even-odd': 'banded crossing test of the region index (edges by y bucket), not a plain ring walk',
}
const NAMES = ['ringArea', 'ringArea2', 'area2', 'signedArea', 'openRingArea', 'pointInRing', 'pointInRings', 'inRing', 'innerPoint', 'scanPoint',
  'signedDistance', 'segmentDistance2', 'polylabel', 'piecePoleSearch', 'douglasPeucker', 'thin', 'simplifyRing', 'insideRings', 'boxOf', 'loopsOf', 'linkEdgesWalk']
const DEFINITION = new RegExp(`(?:function\\s+(${NAMES.join('|')})\\s*[(<])|(?:const\\s+(${NAMES.join('|')})\\s*=\\s*(?:\\(|function))`, 'g')
// The crossing test of the even-odd rule: (a > y) !== (b > y) followed by a comparison with the crossing's x.
const EVEN_ODD = /\(([\w.[\]]+) > ([\w.[\]]+)\) !== \(([\w.[\]]+) > \2\) && /g

const problems: string[] = []
const walk = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const path = join(dir, name)
  return statSync(path).isDirectory() ? walk(path) : name.endsWith('.ts') ? [path] : []
})
for (const path of walk(src)) {
  const file = relative(root, path).replaceAll('\\', '/')
  if (HOME.has(file)) continue
  const text = readFileSync(path, 'utf8')
  for (const m of text.matchAll(DEFINITION)) {
    const name = m[1] ?? m[2]
    if (ALLOWED[`${file}:${name}`]) continue
    problems.push(`${file}:${text.slice(0, m.index).split('\n').length}: defines ${name}; use src/geometry/planar.ts, simplify.ts or nestRings.ts`)
  }
  for (const m of text.matchAll(EVEN_ODD)) {
    if (ALLOWED[`${file}:even-odd`]) continue
    problems.push(`${file}:${text.slice(0, m.index).split('\n').length}: even-odd crossing test; use pointInRing / pointInFlatRing of src/geometry/planar.ts`)
  }
}
if (problems.length) {
  console.error(`planar lint: ${problems.length} definition(s) outside their module\n${problems.join('\n')}`)
  process.exit(1)
}
