import {useEffect, useId, useRef, useState, type ReactNode} from 'react'
import {cx} from '../cx'

export interface TimeSliderLabels {
  /** Step back and forward. Default 'Earlier' and 'Later'. */
  back: string
  forward: string
  /** The play button while stopped and while playing. Default 'Play' and 'Pause'. */
  play: string
  pause: string
}
const DEFAULT_LABELS: TimeSliderLabels = {back: 'Earlier', forward: 'Later', play: 'Play', pause: 'Pause'}

export interface TimeMark {
  value: number
  label: ReactNode
}

export interface TimeSliderProps {
  /** The name of the slider, shown above it ('Year', 'Ma'). */
  label: ReactNode
  value: number
  min: number
  max: number
  /** Default 1. */
  step?: number
  onChange(value: number): void
  /** The value as words, shown and read out (`aria-valuetext`): '1420 TA', '66 Ma'. Default the number. */
  format?(value: number): string
  /** Buttons that move by one step. Default true. */
  stepButtons?: boolean
  /**
   * A play button that moves one step every `intervalMs` (default 700) until the end, and stops there (or starts again
   * with `loop`). It never starts by itself; dragging the slider stops it.
   */
  play?: boolean | {intervalMs?: number; loop?: boolean}
  /** Points of the range named below the slider (eras, events): a click moves there. */
  marks?: readonly TimeMark[]
  disabled?: boolean
  labels?: Partial<TimeSliderLabels>
  className?: string
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/**
 * A slider through time: a labelled range with the value as words (`aria-valuetext`, an `output`), step buttons, an
 * optional play button and named marks. The native range keeps its keys (arrows, Page Up/Down, Home, End). arda
 * `ui.tsx` and `MapPage` (the year and the progress of a journey), stellaris `GalaxyExplorer` (a territory year with
 * playback), solar `CometUncertaintyEvidence`.
 */
export function TimeSlider({label, value, min, max, step = 1, onChange, format, stepButtons = true, play, marks, disabled, labels, className}: TimeSliderProps) {
  const words = {...DEFAULT_LABELS, ...labels}, id = useId()
  const [playing, setPlaying] = useState(false)
  const text = format ? format(value) : String(value)
  const latest = useRef({value, onChange})
  latest.current = {value, onChange}
  const options = typeof play === 'object' ? play : {}
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      const {value: now, onChange: change} = latest.current
      const next = now + step
      if (next > max + 1e-9) {
        if (options.loop) change(min)
        else setPlaying(false)
        return
      }
      change(clamp(next, min, max))
    }, options.intervalMs ?? 700)
    return () => clearInterval(timer)
  }, [playing, step, min, max, options.intervalMs, options.loop])
  useEffect(() => {if (disabled) setPlaying(false)}, [disabled])
  const move = (delta: number) => {setPlaying(false); onChange(clamp(value + delta, min, max))}
  const togglePlay = () => {
    if (!playing && value >= max) onChange(min)
    setPlaying(!playing)
  }
  return <div className={cx('oc-time-slider', className)} data-playing={playing ? '' : undefined}>
    <div className="oc-time-head">
      <label htmlFor={`${id}-range`}>{label}</label>
      <output htmlFor={`${id}-range`} className="oc-time-value" aria-live="off">{text}</output>
    </div>
    <div className="oc-time-row">
      {stepButtons && <button type="button" className="oc-time-step" aria-label={words.back} title={words.back} disabled={disabled || value <= min} onClick={() => move(-step)}><span aria-hidden="true">‹</span></button>}
      <input id={`${id}-range`} type="range" min={min} max={max} step={step} value={value} disabled={disabled} aria-valuetext={text}
        onChange={event => {setPlaying(false); onChange(Number(event.currentTarget.value))}} />
      {stepButtons && <button type="button" className="oc-time-step" aria-label={words.forward} title={words.forward} disabled={disabled || value >= max} onClick={() => move(step)}><span aria-hidden="true">›</span></button>}
      {play && <button type="button" className="oc-time-play" aria-pressed={playing} disabled={disabled} onClick={togglePlay}>
        <span aria-hidden="true">{playing ? '❚❚' : '▶'}</span> {playing ? words.pause : words.play}</button>}
    </div>
    {marks && marks.length > 0 && <ul className="oc-time-marks" aria-label={typeof label === 'string' ? label : undefined}>
      {marks.map(mark => <li key={mark.value}>
        <button type="button" disabled={disabled} aria-current={mark.value === value ? 'true' : undefined} onClick={() => {setPlaying(false); onChange(clamp(mark.value, min, max))}}>{mark.label}</button>
      </li>)}
    </ul>}
  </div>
}
