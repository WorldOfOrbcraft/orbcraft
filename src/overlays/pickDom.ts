import type {Pixel} from '../core/types'
import type {PickHit, PickKind, Picker} from './pick'

// Picking by the browser's own hit test (0.19.0, #126): for maps drawn as SVG or HTML, the element under a pixel is
// what `document.elementsFromPoint` says, with the page's CSS (pointer-events, z-order, transforms, strokes) applied.
// No geometry is kept and nothing is projected again.

export interface DomPickerOptions {
  /** The elements under a point in client coordinates, topmost first. Default: the host's document's `elementsFromPoint`. */
  elementsFromPoint?(x: number, y: number): readonly Element[]
  /**
   * How many points on a circle of radius `tolerance` are asked when nothing is right under the pixel. Default 8; 0
   * asks the pixel only.
   */
  samples?: number
  /** The kind a found element is (default 'area'). */
  kind?(element: Element): PickKind
}

/**
 * A picker that asks the browser what lies under the pixel within `host`: `resolve` turns an element (the topmost
 * first, then those beneath it) into the item it shows, or null to look further down (`element.closest('[data-id]')`
 * and a lookup are typical). The pixel itself is asked first (distance 0); when nothing is there, `samples` points on
 * a circle of radius `tolerance` (distance: the tolerance). Elements outside `host` are not resolved.
 */
export function domPicker<T>(host: Element, resolve: (element: Element) => T | null | undefined, options: DomPickerOptions = {}): Picker<T> {
  const samples = options.samples ?? 8
  const under = options.elementsFromPoint ?? ((x: number, y: number) => host.ownerDocument.elementsFromPoint(x, y))
  function at(x: number, y: number): {item: T; element: Element} | null {
    for (const element of under(x, y)) {
      if (element !== host && !host.contains(element)) continue
      const item = resolve(element)
      if (item !== null && item !== undefined) return {item, element}
    }
    return null
  }
  return ([x, y], tolerance) => {
    const box = host.getBoundingClientRect(), cx = box.left + x, cy = box.top + y
    let found = at(cx, cy), distance = 0
    if (!found && tolerance > 0) {
      for (let i = 0; i < samples && !found; i++) {
        const angle = 2 * Math.PI * i / samples
        found = at(cx + tolerance * Math.cos(angle), cy + tolerance * Math.sin(angle))
      }
      distance = tolerance
    }
    return found ? {item: found.item, kind: options.kind?.(found.element) ?? 'area', distance} satisfies PickHit<T> : null
  }
}
