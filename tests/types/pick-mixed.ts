// Type test of mixed pickers (0.19.0, #114): pickFirst / pickNearest / pickAll of pickers of different items answer
// with the union, with no type argument; an explicit item type is still taken; mapPicker maps to one shape.
// tests/unit/interact-0190.spec.mjs compiles it with tsc.
import {linePicker, mapPicker, pickAll, pickFirst, pickNearest, pointPicker, regionPicker, shapePicker, type PickHit, type Picker} from '../../src/overlays/pick'
import type {Region} from '../../src/content/types'
import type {GeoProjection} from 'd3-geo'

interface Place {x: number; y: number; name: string}
interface Road {lines: Float64Array[]; width: number; road: true}
declare const places: Place[], roads: Road[], projection: GeoProjection
declare const painter: {pick(projection: GeoProjection, pixel: [number, number]): Region | null}

const mixed = pickFirst([pointPicker(places), linePicker(roads), regionPicker(painter, projection)], [0, 0])
export const union: PickHit<Place | Road | Region> | null = mixed
// Narrowing by a property works on the union.
if (mixed && 'name' in mixed.item && 'x' in mixed.item) {const place: Place = mixed.item; void place}
export const nearest: PickHit<Place | Road> | null = pickNearest([pointPicker(places), linePicker(roads)], [0, 0], 4)
export const all: PickHit<Place | Road>[] = pickAll([pointPicker(places), linePicker(roads)], [0, 0])
// A union is not widened to anything: assigning to one of its members alone is an error.
// @ts-expect-error Place | Road is not Place
export const wrong: PickHit<Place> | null = pickNearest([pointPicker(places), linePicker(roads)], [0, 0])

// An explicit type argument, as sites wrote it before 0.19.0, still checks.
export const explicit = pickFirst<{name: unknown}>([pointPicker(places), regionPicker(painter, projection)], [0, 0])
export const explicitItem: {name: unknown} | undefined = explicit?.item

// mapPicker gives one item type for every kind.
type Hit = {id: string; kind: 'place' | 'region'}
const toHit: Picker<Hit>[] = [
  mapPicker(pointPicker(places), place => ({id: place.name, kind: 'place' as const})),
  mapPicker(regionPicker(painter, projection), region => region.id ? {id: region.id, kind: 'region' as const} : null),
]
export const one: PickHit<Hit> | null = pickFirst(toHit, [0, 0])

// shapePicker's item is the item given.
export const shaped: PickHit<Place> | null = shapePicker(places, projection, {geometry: p => ({type: 'Point', coordinates: [p.x, p.y]})})([0, 0], 4)
