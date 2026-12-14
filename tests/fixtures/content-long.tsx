import React, {useEffect, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {TimeAxis, EventLedger} from '../../dist/react-content.js'
import {fictionalTimeSystem, fromMa} from '../../dist/content.js'

const scope = {en: 'Marine genera'}
const events = Array.from({length: 240}, (_, i) => ({id: `e${i}`, ref: `x:event:e${i}`, kind: 'extinction', title: {en: `Event ${i}`}, time: fromMa(500 - i, 499.5 - i), claims: [],
  measures: [{metric: 'genus-loss', scope, value: (i * 37) % 90 + 1, unit: '%', claimId: 'c'}]}))

/** Records the number of cards after every change of the list. */
function Counted({name, children}: {name: 'plain' | 'linked'; children: React.ReactNode}) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const cards = () => host.current!.querySelectorAll('.oc-ledger-card').length
    const counts = window[name] = [cards()]
    const observer = new MutationObserver(() => {if (cards() !== counts.at(-1)) counts.push(cards())})
    observer.observe(host.current!, {childList: true, subtree: true})
    return () => observer.disconnect()
  }, [name])
  return <div ref={host} data-testid={name}>{children}</div>
}

function Hosted() {
  const [state, setState] = useState<LedgerState>({sort: 'severity', comparison: null, view: 'cards'})
  return <div data-testid="hosted" data-state={JSON.stringify(state)}>
    <EventLedger events={events.slice(0, 6)} sort={state.sort} comparison={state.comparison} view={state.view}
      onStateChange={next => {(window.hostedCalls ??= []).push(next); setState(next)}} />
  </div>
}

const era = (text: string) => ({kind: 'system' as const, system: fictionalTimeSystem('era', {en: 'Era'}, {id: 'r', label: {en: 'Reckoning'}, era: {en: text}, epochOffset: 0})})

function Fixture() {
  return <>
    <Counted name="plain"><EventLedger events={events} progressive={20} /></Counted>
    <Counted name="linked"><EventLedger events={events} progressive={20} selected="e150" /></Counted>
    <Hosted />
    <div data-testid="pinned"><EventLedger events={events.slice(0, 6)} view="cards" onStateChange={next => {(window.pinnedCalls ??= []).push(next)}} /></div>
    <div data-testid="long-axis" style={{font: '10px sans-serif'}}><TimeAxis width={360} window={{older: 9000, younger: 1000}} axis={era('of the Continuous Solar Reckoning')} /></div>
    <div data-testid="short-axis" style={{font: '10px sans-serif'}}><TimeAxis width={360} window={{older: 9000, younger: 1000}} axis={era('SY eq.')} /></div>
  </>
}
createRoot(document.getElementById('host')!).render(<Fixture />)

type LedgerState = import('../../src/react/content/EventLedger').EventLedgerState
declare global {
  interface Window {
    hostedCalls: LedgerState[]
    pinnedCalls: LedgerState[]
    plain: number[]
    linked: number[]
  }
}
