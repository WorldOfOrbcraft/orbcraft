type GeometryShape = {geometry: object}
type GeometrySlot = {sceneId: number; index: number}
type ShapeGeometry<Shape extends GeometryShape> = Shape['geometry']
type TransferredShape<Shape extends GeometryShape> = Omit<Shape, 'geometry'> & {
  geometry: {value: ShapeGeometry<Shape>} | GeometrySlot
}

export type WorkerSceneUpdate<Shape extends GeometryShape> =
  {id: number; evicted: number[]; retain: boolean; shapes: TransferredShape<Shape>[]; reset?: true}

/** Replacement styles for a subset of the immediately preceding frame, in draw order.
 * `base` counts nonempty messages from this encoder, including full updates. */
export type WorkerScenePatch<Shape extends GeometryShape> = {
  base: number
  /** Identifies the restart snapshot, so losing it cannot silently apply styles to an old frame. */
  epoch?: number
  changes: {index: number; style: Omit<Shape, 'geometry'>}[]
}

export const retainedWorkerSceneLimit = 3

export interface WorkerSceneCacheOptions<Geometry> {
  maxScenes?: number
  maxWeight?: number
  /** A negative or non-finite weight excludes the entire scene from retention. */
  weight?(geometry: Geometry): number
}

/** Encodes immutable geometry by identity, while transferring current styles in draw order. */
export class WorkerSceneEncoder<Shape extends GeometryShape> {
  private readonly scenes = new Map<number, {geometries: ShapeGeometry<Shape>[]; weight: number}>()
  private readonly maxScenes: number
  private readonly maxWeight: number
  private totalWeight = 0
  private sceneId = 0
  private active?: readonly Shape[]
  private revision = 0
  private epoch?: number
  private restarting = false

  constructor(private readonly options: WorkerSceneCacheOptions<ShapeGeometry<Shape>> = {}) {
    this.maxScenes = Math.floor(options.maxScenes ?? retainedWorkerSceneLimit)
    this.maxWeight = options.maxWeight ?? Infinity
  }

  /** Call after a lost message or worker restart (e.g. in WorkerRpc.terminated).
   * The next update carries every value and resets the receiver, even for an unchanged array. */
  reset(): void {
    this.scenes.clear()
    this.totalWeight = this.revision = 0
    this.active = undefined
    this.restarting = true
  }

  encode(shapes: readonly Shape[]): WorkerSceneUpdate<Shape> | undefined {
    if (this.active === shapes) return
    // A recolour or timeline revisit already has the right geometry in draw order.
    // Avoid building a reverse lookup over every retained scene in this common case.
    for (const [id, scene] of this.scenes) {
      if (scene.geometries.length !== shapes.length || !scene.geometries.every((g, i) => g === shapes[i].geometry)) continue
      const update = shapes.map(({geometry: _geometry, ...style}, index) => ({...style, geometry: {sceneId: id, index}}))
      this.scenes.delete(id)
      this.scenes.set(id, scene)
      this.active = shapes
      this.revision++
      return {id, evicted: [], retain: true, shapes: update}
    }
    const geometries = shapes.map(shape => shape.geometry as ShapeGeometry<Shape>)
    const slots = new Map<ShapeGeometry<Shape>, GeometrySlot>()
    for (const [sceneId, scene] of this.scenes) {
      scene.geometries.forEach((geometry, index) => slots.set(geometry, {sceneId, index}))
    }
    const id = ++this.sceneId
    const update = shapes.map(({geometry, ...style}) => ({
      ...style, geometry: slots.get(geometry as ShapeGeometry<Shape>) ?? {value: geometry as ShapeGeometry<Shape>},
    }))
    const evicted: number[] = []
    const weigh = this.options.weight
    const weight = weigh ? geometries.reduce((sum, geometry) => {
      const value = weigh(geometry)
      return value >= 0 ? sum + value : Infinity
    }, 0) : geometries.length
    const retain = geometries.length > 0 && this.maxScenes > 0 && weight <= this.maxWeight && Number.isFinite(this.totalWeight + weight)
    if (retain) {
      this.scenes.set(id, {geometries, weight})
      this.totalWeight += weight
      for (const oldest of this.scenes.keys()) {
        if (this.scenes.size <= this.maxScenes && this.totalWeight <= this.maxWeight) break
        this.drop(oldest)
        evicted.push(oldest)
      }
    }
    this.active = shapes
    this.revision++
    if (this.restarting) {
      this.restarting = false
      this.epoch = id
      return {id, evicted, retain, shapes: update, reset: true}
    }
    return {id, evicted, retain, shapes: update}
  }

  /** Opt in when unchanged shapes retain object identity. Send every returned message in order.
   * For cancellable RPC jobs, post the update separately via notify before the draw
   * request. A cancelled, queued handler may never run to consume an inline update.
   * A change in geometry, draw count or most styles automatically uses the full protocol. */
  encodeDelta(shapes: readonly Shape[]): WorkerSceneUpdate<Shape> | WorkerScenePatch<Shape> | undefined {
    const prior = this.active
    if (prior === shapes) return
    if (!prior || prior.length !== shapes.length) return this.encode(shapes)
    const changes: WorkerScenePatch<Shape>['changes'] = []
    for (let index = 0; index < shapes.length; index++) {
      if (prior[index] === shapes[index]) continue
      if (prior[index].geometry !== shapes[index].geometry || changes.length * 4 >= shapes.length) return this.encode(shapes)
      const {geometry: _geometry, ...style} = shapes[index]
      changes.push({index, style})
    }
    this.active = shapes
    if (changes.length) {
      const base = this.revision++
      return this.epoch === undefined ? {base, changes} : {base, changes, epoch: this.epoch}
    }
  }

  private drop(id: number) {
    const scene = this.scenes.get(id)
    if (scene) {
      this.totalWeight -= scene.weight
      this.scenes.delete(id)
    }
  }
}

/** Decode updates from one encoder in message order, with the same bounded history. */
export class WorkerSceneDecoder<Shape extends GeometryShape> {
  private readonly scenes = new Map<number, ShapeGeometry<Shape>[]>()
  private active: Shape[] = []
  private revision = 0
  private epoch?: number

  decode(update: WorkerSceneUpdate<Shape> | WorkerScenePatch<Shape> | undefined): Shape[] {
    if (!update) return this.active
    if ('changes' in update) {
      if (!this.revision || update.base !== this.revision || update.epoch !== this.epoch) throw new Error('Worker scene patch received out of order')
      const next = this.active.slice()
      let previous = -1
      for (const {index, style} of update.changes) {
        if (!Number.isInteger(index) || index <= previous || index >= next.length) throw new RangeError('Invalid worker scene patch index')
        next[index] = {...style, geometry: this.active[index].geometry} as Shape
        previous = index
      }
      this.active = next
      this.revision++
      return next
    }
    const geometries = update.shapes.map(({geometry}) => {
      if ('value' in geometry) return geometry.value
      const value = this.scenes.get(geometry.sceneId)?.[geometry.index]
      if (update.reset || value === undefined) throw new RangeError('Missing worker scene geometry. Reset the encoder and resend the scene.')
      return value
    })
    if (update.reset) {
      this.scenes.clear()
      this.revision = 0
      this.epoch = update.id
    }
    this.active = update.shapes.map((shape, index) => ({...shape, geometry: geometries[index]}) as Shape)
    for (const id of update.evicted) this.scenes.delete(id)
    if (update.retain) this.scenes.set(update.id, geometries)
    this.revision++
    return this.active
  }
}
