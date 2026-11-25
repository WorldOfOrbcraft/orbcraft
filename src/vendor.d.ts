declare module '@mapbox/martini' {
  export default class Martini {
    constructor(gridSize: number)
    createTile(values: Float32Array): {getMesh(error: number): {vertices: Uint16Array; triangles: Uint32Array}}
  }
}
