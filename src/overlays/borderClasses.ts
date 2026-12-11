import type {RegionInfo, TopologyRegion} from '../content/topology'
import type {RegionBorderClasses, RegionBorderGroup} from './regions'

// Borders by class (0.17.0, #109): which pen strokes each border of a region painter, from the two regions it parts.
// A separate module, so that a painter that strokes every border alike carries none of it.

/** The stroke of a class of borders. Unset fields are the style's `stroke` and `strokeWidth`; null leaves the class out. */
export interface RegionBorderStyle {stroke?: string; strokeWidth?: number}

/**
 * A `borderClass` by the kinds of the two regions (`kind`, 'land' when unset), sorted and joined by '|': 'land|land',
 * 'land|water', 'water|water'; an outer edge of the layer is the kind and '|' ('water|').
 */
export function borderKinds(a: RegionInfo, b: RegionInfo | null): string {
  const p = a.kind ?? 'land'
  if (!b) return p + '|'
  const q = b.kind ?? 'land'
  return p < q ? p + '|' + q : q + '|' + p
}

let serial = 0
/**
 * Classes of borders for `RegionPaintStyle.borderClasses`: `classify` names the class of each border, called once per
 * edge of the topology with the two regions it parts at the depth drawn (the first in the layer's order first; `b` is
 * null on the outer edge of the layer); `styles` gives each class its pen. A class without an entry, and an edge given
 * null or undefined, are stroked as the style's `stroke` and `strokeWidth`; a class given null is left out. The
 * classes are worked out once per layer and depth: make this once, not for every draw.
 *
 * ```ts
 * const seas = borderClasses(borderKinds, {'water|water': {stroke: 'rgba(40,80,110,.35)', strokeWidth: 0.5}})
 * painter.draw(ctx, projection, {borderClasses: seas})
 * ```
 */
export function borderClasses(classify: (a: RegionInfo, b: RegionInfo | null) => string | null | undefined, styles: Readonly<Record<string, RegionBorderStyle | null>> = {}): RegionBorderClasses {
  const id = ++serial
  const kept = new WeakMap<readonly TopologyRegion[], Map<number | undefined, RegionBorderGroup[]>>()
  return {
    groups(regions, arcCount, depths, depth) {
      let byDepth = kept.get(regions)
      if (!byDepth) kept.set(regions, byDepth = new Map())
      let groups = byDepth.get(depth)
      if (groups) return groups
      // The two regions at the depth on either side of each arc.
      const one = new Int32Array(arcCount).fill(-1), two = new Int32Array(arcCount).fill(-1)
      for (let i = 0; i < regions.length; i++) if (depth === undefined || depths[i] === depth) {
        for (const polygon of regions[i].arcs) for (const refs of polygon) for (const ref of refs) {
          const a = ref < 0 ? ~ref : ref
          if (one[a] < 0) one[a] = i
          else if (one[a] !== i && two[a] < 0) two[a] = i
        }
      }
      const names: string[] = [], index = new Map<string, number>(), of = new Int32Array(arcCount).fill(-1)
      for (let a = 0; a < arcCount; a++) {
        if (one[a] < 0) continue
        const name = classify(regions[one[a]], two[a] < 0 ? null : regions[two[a]])
        if (name === null || name === undefined) continue
        let k = index.get(name)
        if (k === undefined) {index.set(name, k = names.length); names.push(name)}
        of[a] = k
      }
      groups = []
      const key = `b${id}/${depth ?? '*'}:`
      groups.push({key: key + '-', of, index: -1})
      names.forEach((name, k) => {
        const style = styles[name]
        if (style !== null) groups!.push({key: key + k, of, index: k, stroke: style?.stroke, strokeWidth: style?.strokeWidth})
      })
      byDepth.set(depth, groups)
      return groups
    },
  }
}
