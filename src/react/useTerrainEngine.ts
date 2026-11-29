import {useEffect, useRef, useState, type RefObject} from 'react'
import {TerrainEngine} from '../render/terrainEngine'
import type {PlanetCanvasProps} from './PlanetCanvas'

type TerrainInput = Pick<PlanetCanvasProps, 'terrain' | 'surfaceLayers' | 'onTerrainStatus'>

export function useTerrainEngine(canvas: RefObject<HTMLCanvasElement | null>, latest: RefObject<TerrainInput>,
  {terrain, surfaceLayers}: TerrainInput) {
  const engine = useRef<TerrainEngine | null>(null)
  const [error, setError] = useState<string | null>(null)
  const hasSurface = !!terrain || !!surfaceLayers?.length
  useEffect(() => {
    setError(null)
    const target = canvas.current!
    const context = target.getContext('2d')!
    context.clearRect(0, 0, target.width, target.height)
    if (!hasSurface) {
      engine.current?.dispose()
      engine.current = null
      return
    }
    latest.current.onTerrainStatus?.('loading')
    if (engine.current) {
      engine.current.setGrid(terrain)
      return
    }
    engine.current = new TerrainEngine(terrain, result => {
      target.width = result.width
      target.height = result.height
      context.putImageData(new ImageData(result.rgba as Uint8ClampedArray<ArrayBuffer>, result.width, result.height), 0, 0)
      target.dataset.frame = String(result.id)
      latest.current.onTerrainStatus?.('ready')
    }, message => {
      setError(message)
      latest.current.onTerrainStatus?.('error', message)
    })
  }, [terrain, hasSurface, canvas, latest])
  useEffect(() => engine.current?.setLayers(surfaceLayers), [hasSurface, surfaceLayers])
  useEffect(() => () => {
    engine.current?.dispose()
    engine.current = null
  }, [])
  return {engine, error, hasSurface}
}
