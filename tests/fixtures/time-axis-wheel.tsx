import React, {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {TimeAxis} from '../../dist/react-content.js'

const limits = {older: 1000, younger: 0}
window.calls = {zoom: 0, still: 0, full: 0}
window.wheels = []
// Records, after the axis has had the event, whether it kept the page from scrolling.
addEventListener('wheel', event => window.wheels.push(event.defaultPrevented))

function Hosted({id, start, follow = true}: {id: keyof Window["calls"]; start: {older: number; younger: number}; follow?: boolean}) {
  const [axisWindow, setWindow] = useState(start)
  return <div data-testid={id} data-window={JSON.stringify(axisWindow)}>
    <TimeAxis width={400} window={axisWindow} limits={limits}
      onWindowChange={follow ? next => {window.calls[id]++; setWindow(next)} : undefined} ariaLabel={id} />
  </div>
}

createRoot(document.getElementById('host')!).render(<>
  <Hosted id="zoom" start={{older: 800, younger: 200}} />
  <Hosted id="still" start={{older: 800, younger: 200}} follow={false} />
  <Hosted id="full" start={limits} />
  <div style={{height: '4000px'}} />
</>)

declare global {interface Window {calls: Record<'zoom' | 'still' | 'full', number>; wheels: boolean[]}}
