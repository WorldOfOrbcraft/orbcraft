import {cx} from '../model/shared'

/** The bar of `scaleBar` (`./guides`) or `planeScaleBar` (`./view`): a round distance in metres and its length in pixels. */
export interface ScaleBarValue {
  metres: number
  pixels: number
}
export interface ScaleBarProps {
  /** The bar for the map as it is drawn now; nothing is shown for null (the position is not on the map). */
  bar: ScaleBarValue | null | undefined
  /** The text of a distance in metres. Default 'km' above 1000 m and 'm' below ('公里' and '米' for `language: 'zh'`); give it for the units of a world of its own. */
  format?(metres: number): string
  language?: 'en' | 'zh'
  /** The word before the distance for a reader ('Scale'). Default 'Scale'. */
  label?: string
  className?: string
}
const distance = (metres: number, language: 'en' | 'zh') => {
  const km = metres >= 1000, value = +(km ? metres / 1000 : metres).toPrecision(6)
  return language === 'zh' ? `${value} ${km ? '公里' : '米'}` : `${value} ${km ? 'km' : 'm'}`
}
/**
 * A scale bar: a line `bar.pixels` long and the distance it stands for. The distance is computed by the library
 * (`scaleBar`, `planeScaleBar`, which choose the round number); this draws it. homo `tools/guides.ts`, evo `MapGuides`, solar.
 */
export function ScaleBar({bar, format, language = 'en', label = 'Scale', className}: ScaleBarProps) {
  if (!bar || !(bar.pixels > 0)) return null
  const text = format ? format(bar.metres) : distance(bar.metres, language)
  return <div className={cx('oc-scale', className)} role="group" aria-label={`${label}: ${text}`}>
    <span className="oc-scale-bar" style={{width: Math.round(bar.pixels)}} aria-hidden="true" />
    <span className="oc-scale-text" aria-hidden="true">{text}</span>
  </div>
}
