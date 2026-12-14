/** Recording contexts implement only the drawing operations used by the case. */
export function testContext<T extends {canvas: {width: number; height: number}}>(context: T) {
  return context as T & CanvasRenderingContext2D
}
