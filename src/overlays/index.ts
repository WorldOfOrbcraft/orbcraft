import type {GeoProjection} from 'd3-geo'
import type {Pixel, LonLat} from '../core/types'
import {visiblePointProjector} from '../core/projection'
import {pointFill, pointStyleOf, type MapThemeSlice} from './theme'
export * from './layout'
export * from './dispersal'
export * from './theme'
export * from '../core/fieldScale'
export {drawScaleBar, scaleBarText, type ScaleBarDrawOptions} from './scaleBarDraw'
export * from './regions'
export * from './viewRaster'
export * from './viewGeometry'
export {planeGeometry} from './planeGeometry'
export {pointInView} from './pointInView'
export {drawPlaneRegions, warmPlaneRegionPaths} from './regionDraw'
export {featurePaths, warmFeaturePaths, type FeaturePathOptions, type WarmFeatureOptions} from './featurePaths'
export * from './pick'
export {borderClasses, borderKinds, type RegionBorderStyle} from './borderClasses'
export {auditCulling, cullingCases, type CullingAudit, type CullingAuditRow, type CullingCase, type CullingMatrix} from './cullingAudit'
export {auditRegionCoverage, type RegionCoverage, type RegionCoverageIssue, type RegionCoverageOptions} from './regionCoverage'
export {conicConformalFrame, conicEqualAreaFrame, conicEquidistantFrame} from '../core/framesConic'
export {transverseMercatorFrame} from '../core/framesTransverse'

interface XY {x:number; y:number}
export function projectMapPoints<T extends {position:LonLat}>(projection:GeoProjection, points:readonly T[]) {
  const project = visiblePointProjector(projection)
  return points.flatMap(point => {
    const pixel = project(point.position)
    return pixel ? [{...point,x:pixel[0],y:pixel[1]}] : []
  })
}
export function clusterMapPoints<T extends XY>(points:readonly T[], options:{cellSize:number;minPoints?:number;exclude?:(p:T)=>boolean;aggregate:(items:T[])=>T}):T[] {
  if (!(options.cellSize>0) || !Number.isFinite(options.cellSize) || points.length<(options.minPoints??1)) return [...points]
  const buckets = new Map<string,T[]>(), pinned:T[] = []
  for (const point of points) {
    if (options.exclude?.(point) || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {pinned.push(point); continue}
    const cx = Math.floor(point.x/options.cellSize), cy = Math.floor(point.y/options.cellSize)
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) {pinned.push(point); continue}
    const key = cx+','+cy
    const items = buckets.get(key)
    if (items) items.push(point)
    else buckets.set(key,[point])
  }
  return [...buckets.values()].map(items=>items.length===1?items[0]:options.aggregate(items)).concat(pinned)
}
/** A group of points: its first point (by id), how many it gathers, and (0.25.0, from `groupMapPoints`) all of them by id. */
export interface MapPointGroup<T> {point:T;count:number;members?:readonly T[]}
type Group<T> = MapPointGroup<T>
/** Points grouped by cells of `cellSize` pixels; each group carries its `members` (0.25.0), so `pickMapPoint` gives them too. */
export function groupMapPoints<T extends XY & {id:string}>(points:readonly T[], cellSize:number, selected?:string|null):(Group<T> & {members:readonly T[]})[] {
  const ordered = [...points].sort((a,b)=>a.id.localeCompare(b.id)).map(point=>({point,count:1,members:[point] as readonly T[],x:point.x,y:point.y}))
  if (!(cellSize>0) || !Number.isFinite(cellSize)) return ordered.filter(item=>item.point.id!==selected).concat(ordered.filter(item=>item.point.id===selected))
  return clusterMapPoints(ordered,{cellSize,exclude:item=>item.point.id===selected,aggregate:items=>({...items[0],count:items.length,members:items.map(item=>item.point)})})
}
type Painter = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
interface Circle extends XY {radius:number;color:string;opacity:number}
export function drawMapPoints<T extends Circle>(ctx:Painter, points:readonly T[], style:{text?:(p:T)=>string|undefined;strokeWidth?:(p:T)=>number;textColor?:string;font?:string;strokeOpacity?:number;strokeColor?:string} = {}) {
  ctx.save()
  for (const p of points) {
    ctx.beginPath(); ctx.arc(p.x,p.y,p.radius,0,2*Math.PI)
    ctx.fillStyle=p.color; ctx.globalAlpha=p.opacity; ctx.fill()
    ctx.strokeStyle=style.strokeColor??p.color; ctx.globalAlpha=style.strokeOpacity??1; ctx.lineWidth=style.strokeWidth?.(p)??1; ctx.stroke()
    const label=style.text?.(p)
    if (label) {
      ctx.globalAlpha=1; ctx.fillStyle=style.textColor??'#fff'; ctx.font=style.font??'11px system-ui'
      ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.fillText(label,p.x,p.y)
    }
  }
  ctx.restore()
}
export function drawPointBubbles<T extends XY & {id:string}>(ctx:Painter, groups:readonly Group<T>[], style:{selected?:string|null;radius?:number;selectedRadius?:number;clusterRadius?:number;fill?:string;stroke?:string;countColor?:string;font?:string;
  /** Select a theme category. Defaults to a string point.kind. Explicit fill takes precedence. */
  kind?:(point:T)=>string|undefined
  /** A map theme or a part of one (0.27.0): `point` of it gives what the fields above leave out. */
  theme?:MapThemeSlice} = {}) {
  const d=pointStyleOf(style.theme)
  const byKind = style.theme?.point?.kinds && pointFill(style.theme)
  const color = (point: T) => {
    if (style.fill !== undefined) return style.fill
    if (!byKind) return d.fill
    if (style.kind) return byKind(style.kind(point))
    return byKind('kind' in point && typeof point.kind === 'string' ? point.kind : undefined)
  }
  const points=groups.map(({point,count})=>({...point,count,color:color(point),opacity:1,
    radius:point.id===style.selected?(style.selectedRadius??d.selectedRadius):count>1?(style.clusterRadius??d.clusterRadius):(style.radius??d.radius)}))
  drawMapPoints(ctx,points,{text:p=>p.count>1?String(p.count):undefined,textColor:style.countColor??d.countColor,font:style.font??d.font,strokeColor:style.stroke??d.stroke})
}
export function pickScreenPoint<T extends XY & {radius:number}>(points:readonly T[], [x,y]:Pixel, minRadius=8):T|null {
  for(let i=points.length-1;i>=0;i--) {
    const p=points[i]
    if ((x-p.x)**2+(y-p.y)**2<=Math.max(p.radius,minRadius)**2) return p
  }
  return null
}
/** The topmost group within `radius` pixels; the group as given, so one of `groupMapPoints` carries its `members`. */
export function pickMapPoint<T extends XY, G extends Group<T> = Group<T>>(groups:readonly G[], [x,y]:Pixel, radius:number):G|null {
  if (!(radius>=0)) return null
  for(let i=groups.length-1;i>=0;i--) {
    const p=groups[i].point
    if ((x-p.x)**2+(y-p.y)**2<=radius**2) return groups[i]
  }
  return null
}
export function pickMapPath<T extends {path:Path2D;line:boolean;width?:number;fill?:boolean}>(ctx:Painter,paths:readonly T[],[x,y]:Pixel,lineWidth=10):T|null {
  ctx.save(); ctx.resetTransform(); ctx.lineWidth=lineWidth
  try {
    for(let i=paths.length-1;i>=0;i--) {
      const p=paths[i]
      ctx.lineWidth=Math.max(p.width??0,lineWidth)
      if (((p.fill??!p.line) && ctx.isPointInPath(p.path,x,y)) || (p.line && ctx.isPointInStroke(p.path,x,y))) return p
    }
    return null
  } finally {ctx.restore()}
}
