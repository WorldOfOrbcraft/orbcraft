import React, {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {TimeAxis} from '../../dist/react-content.js'

interface TimeAxisTransform {forward(value: number): number; inverse(position: number): number}

const limits = {older: 1000, younger: 0}
window.axes = {}
// A log scale of years before present plus one, so 0 stays on the axis.
const logYears: TimeAxisTransform = {forward: (value: number) => Math.log10(value + 1), inverse: (position: number) => 10 ** position - 1}

function Hosted({id, mode, transform}: {id: string; mode?: 'pan' | 'scrub'; transform?: TimeAxisTransform}) {
  const [axisWindow, setWindow] = useState({older: 800, younger: 200})
  const [cursor, setCursor] = useState(500)
  window.axes[id] = {window: axisWindow, cursor}
  return <div style={{margin: '20px 0'}}>
    <TimeAxis width={400} window={axisWindow} limits={limits} cursor={cursor} dragMode={mode} transform={transform}
      onWindowChange={setWindow} onCursorChange={setCursor} ariaLabel={id} />
  </div>
}

createRoot(document.getElementById('host')!).render(<>
  <Hosted id="scrub" mode="scrub" />
  <Hosted id="pan" />
  <Hosted id="log" transform={logYears} />
</>)

declare global {interface Window {axes: Record<string, {window: {older: number; younger: number}; cursor: number}>}}
