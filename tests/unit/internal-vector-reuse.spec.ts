import {expect, test} from 'bun:test'
import {geoDistance, geoGraticule10, geoInterpolate} from 'd3-geo'
import type {LonLat} from '../../src/core/types'
import {worldGrid} from '../../src/render/worldGrid'
import {unitPosition} from '../../src/three/PlanetObject'
import {sampleVectorLine, sampleVectorTriangles} from '../../src/three/vectorGeometry'

test('renderers share the same ten degree grid with identical ordering and pole offsets', () => {
  expect(worldGrid()).toEqual(geoGraticule10())
  expect(worldGrid()).toBe(worldGrid())
})

const project = (p: number[]) => unitPosition([p[0], p[1]])
test('short and long arcs retain line samples through the dateline and poles', () => {
  const points: LonLat[] = [[179,1],[-179,1],[-179,1],[30,90],[30,89.9],[34,-89]]
  const actual = sampleVectorLine(points, project)
  let index = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i-1], b = points[i], at = geoInterpolate(a,b)
    const n = Math.max(1, Math.ceil(geoDistance(a,b) / .025))
    for (let j = 0; j < n; j++) expect(actual[index++].distanceTo(project(at(j/n)))).toBeLessThan(1e-10)
  }
  expect(actual.length).toBe(index+1)
  expect(actual[index]).toEqual(project(points.at(-1)!))
  expect(sampleVectorLine([], project)).toEqual([])
})

test('ambiguous half turns stay on a finite great circle', () => {
  for (const ends of [[[0,0],[180,0]], [[0,90],[0,-90]]]) {
    const line = sampleVectorLine(ends, project)
    expect(line).toHaveLength(127)
    for (let j = 1; j < line.length; j++) expect(line[j].angleTo(line[j-1])).toBeCloseTo(Math.PI/126, 11)
  }
  expect(sampleVectorTriangles([0,0,180,0,10,30],[0,1,2],project).every(Number.isFinite)).toBe(true)
})

test('triangle subdivision preserves face order with only 15 terrain lookups', () => {
  const reference: number[] = []
  function append(a: LonLat,b: LonLat,c: LonLat,level: number) {
    if (!level) {for (const p of [a,b,c]) reference.push(...project(p).toArray()); return}
    const u = geoInterpolate(a,b)(.5), v = geoInterpolate(b,c)(.5), w = geoInterpolate(c,a)(.5)
    append(a,u,w,level-1); append(u,b,v,level-1); append(w,v,c,level-1); append(u,v,w,level-1)
  }
  const a: LonLat = [175,-40], b: LonLat = [188,27], c: LonLat = [179,51]
  append(a,b,c,2)
  let calls = 0
  const out = sampleVectorTriangles([...a,...b,...c],[0,1,2],p => {calls++; return project(p)})
  expect(calls).toBe(15)
  expect(out).toEqual(new Float32Array(reference))
})
