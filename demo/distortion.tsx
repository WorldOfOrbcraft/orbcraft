// The distortion of the chosen projection (0.50): Tissot's indicatrices drawn over the map with the projection the map
// itself uses, and an area-weighted summary of the unrotated projection. Measures from ../src/overlays/distortion.
import {useEffect, useMemo, useRef, useState} from 'react'
import type {Camera, ProjectionId} from '../src/index'
import {createProjection, visiblePointProjector} from '../src/core/projection'
import {distortionSummary, drawTissotIndicatrices, tissotIndicatrices} from '../src/overlays/distortion'

export type DistortionView = 'off' | 'tissot'

/** Canvas over the map: one indicatrix every 30°, coloured by area scale (shrunk blue, kept white, grown red). */
export function DistortionOverlay({projection, camera}: {projection: ProjectionId; camera: Camera}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({width: 1, height: 1})
  useEffect(() => {
    const element = canvas.current!
    const observer = new ResizeObserver(() => setSize({width: Math.max(1, element.clientWidth), height: Math.max(1, element.clientHeight)}))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const element = canvas.current!, ratio = Math.min(2, window.devicePixelRatio || 1)
    element.width = Math.round(size.width * ratio); element.height = Math.round(size.height * ratio)
    const context = element.getContext('2d')
    if (!context) return
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, size.width, size.height)
    const map = createProjection(projection, camera, size)
    // Only centres the map shows: the clip stream drops the far side of a globe and anything off the canvas.
    const visible = visiblePointProjector(map)
    const indicatrices = tissotIndicatrices(map, {spacing: 30}).filter(t => visible(t.position) !== null)
    for (const t of indicatrices) {
      const shift = Math.max(-1, Math.min(1, Math.log2(t.area) / 2))
      context.beginPath()
      drawTissotIndicatrices(context, map, [t], {radius: 5})
      context.fillStyle = shift >= 0 ? `rgba(215, 25, 28, ${0.18 + 0.3 * shift})` : `rgba(44, 123, 182, ${0.18 - 0.3 * shift})`
      context.strokeStyle = 'rgba(247, 247, 247, 0.85)'
      context.lineWidth = 1
      context.fill(); context.stroke()
    }
  }, [projection, camera, size])
  return <canvas ref={canvas} data-testid="distortion-overlay" aria-hidden="true" style={{position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none'}} />
}

/** Mean and greatest angular deformation and the area range of the projection over the globe, 5° cells. */
export function DistortionReadout({projection}: {projection: ProjectionId}) {
  const summary = useMemo(() => {
    try {
      const map = createProjection(projection, {longitude: 0, latitude: 0, zoom: 0}, {width: 1024, height: 1024})
      // A clipped (azimuthal) map shows a cap about its centre: measure the box around that cap, not the far side the
      // raw formula mirrors onto it.
      const clip = map.clipAngle?.()
      const cap = typeof clip === 'number' && clip > 0 && clip < 180 ? Math.min(clip, 179.9) : null
      return {...distortionSummary(map, {spacing: 5, bounds: cap ? [-cap, -Math.min(cap, 90), cap, Math.min(cap, 90)] : undefined}), cap}
    } catch {
      return null
    }
  }, [projection])
  if (!summary || summary.samples === 0) return <p className="note" data-testid="distortion-summary">畸变：无法测量</p>
  const area = summary.maxArea / summary.minArea
  return <p className="note" data-testid="distortion-summary">
    {summary.cap ? `中心 ${summary.cap.toFixed(0)}° 内 · ` : '全球 · '}角度畸变 平均 {summary.meanAngle.toFixed(1)}° · 最大 {summary.maxAngle.toFixed(1)}°<br />
    面积比 {Number.isFinite(area) && area < 1e4 ? area.toFixed(2) : '≥ 10⁴'} · Airy–Kavrayskiy {summary.airyKavrayskiy.toFixed(3)}
  </p>
}
