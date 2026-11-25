type GeometryShape = {geometry: object}
type GeometrySlot = {sceneId: number; index: number}
type ShapeGeometry<Shape extends GeometryShape> = Shape['geometry']
type TransferredShape<Shape extends GeometryShape> = Omit<Shape, 'geometry'> & {
  geometry: {value: ShapeGeometry<Shape>} | GeometrySlot
}

export type WorkerSceneUpdate<Shape extends GeometryShape> =
  {id: number; evicted: number[]; retain: boolean; shapes: TransferredShape<Shape>[]}

export const retainedWorkerSceneLimit = 3

export interface WorkerSceneCacheOptions<Geometry> {
  maxScenes?: number
  maxWeight?: number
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

  constructor(private readonly options: WorkerSceneCacheOptions<ShapeGeometry<Shape>> = {}) {
    this.maxScenes = options.maxScenes ?? retainedWorkerSceneLimit
    this.maxWeight = options.maxWeight ?? Infinity
  }

  encode(shapes: readonly Shape[]): WorkerSceneUpdate<Shape> | undefined {
    if (this.active === shapes) return
    const geometries = shapes.map(shape => shape.geometry as ShapeGeometry<Shape>)
    const slots = new Map<ShapeGeometry<Shape>, GeometrySlot>()
    let id: number | undefined
    for (const [sceneId, {geometries: prior}] of this.scenes) {
      if (prior.length === geometries.length && prior.every((geometry, index) => geometry === geometries[index])) id = sceneId
      prior.forEach((geometry, index) => slots.set(geometry, {sceneId, index}))
    }
    id ??= ++this.sceneId
    const update = shapes.map(({geometry, ...style}) => ({
      ...style, geometry: slots.get(geometry as ShapeGeometry<Shape>) ?? {value: geometry as ShapeGeometry<Shape>},
    }))
    const evicted: number[] = []
    const prior = this.scenes.get(id)
    const weight = prior?.weight ?? geometries.reduce((sum, geometry) => sum + (this.options.weight?.(geometry) ?? 1), 0)
    const retain = this.maxScenes > 0 && weight <= this.maxWeight
    if (retain) {
      this.drop(id)
      this.scenes.set(id, {geometries, weight})
      this.totalWeight += weight
      for (const oldest of this.scenes.keys()) {
        if (this.scenes.size <= this.maxScenes && this.totalWeight <= this.maxWeight) break
        this.drop(oldest)
        evicted.push(oldest)
      }
    }
    this.active = shapes
    return {id, evicted, retain, shapes: update}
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

  decode(update: WorkerSceneUpdate<Shape> | undefined): Shape[] {
    if (!update) return this.active
    const geometries = update.shapes.map(({geometry}) => 'value' in geometry
      ? geometry.value
      : this.scenes.get(geometry.sceneId)![geometry.index])
    this.active = update.shapes.map((shape, index) => ({...shape, geometry: geometries[index]}) as Shape)
    for (const id of update.evicted) this.scenes.delete(id)
    if (update.retain) this.scenes.set(update.id, geometries)
    return this.active
  }
}
