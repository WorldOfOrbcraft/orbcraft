import React, {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {EraList, NestingDiagram} from '../../dist/react-model.js'
import {frameTree} from '../../dist/content-frames.js'

// 0.18.0 lib-ui: the nesting diagram and the era list driven by keyboard (tests/browser/model.spec.mjs).
const frames = [
  {id: 'space', label: {en: 'Realmspace'}, shape: 'inertial', nature: 'illustrative'},
  {id: 'toril', label: {en: 'Toril'}, shape: 'sphere', radiusM: 6e6, nature: 'illustrative', parent: {frame: 'space', position: [0, 0]}},
  {id: 'faerun', label: {en: 'Faerûn'}, shape: 'plane', nature: 'illustrative', parent: {frame: 'toril', position: [0, 0]}},
  {id: 'maztica', label: {en: 'Maztica'}, shape: 'plane', nature: 'illustrative', parent: {frame: 'toril', position: [0, 0]}},
  {id: 'moon', label: {en: 'Selûne'}, shape: 'sphere', radiusM: 1e6, nature: 'illustrative', parent: {frame: 'space', position: [0, 0]}},
  {id: 'astral', label: {en: 'Astral Sea'}, shape: 'schematic', nature: 'illustrative'},
]
const roots = frameTree(frames)
const ages = {id: 'ages', kind: 'ordinal', label: {en: 'Ages'}, eras: [{id: 'dawn', name: {en: 'Dawn'}, older: 3, younger: 2}, {id: 'storm', name: {en: 'Storm'}, older: 2, younger: 1}]}
declare global {interface Window {selected: string[]; eras: string[]}}
window.selected = []
window.eras = []

function Board() {
  const [selected, setSelected] = useState('toril')
  return <>
    <button id="before">before</button>
    <NestingDiagram roots={roots} title="Frames" selected={selected} onSelect={node => {window.selected.push(node.id); setSelected(node.id)}} />
    <NestingDiagram roots={roots} layout="rings" title="Rings" width={300} height={300} />
    <EraList calendar={ages} onSelect={era => window.eras.push(era.id)} />
  </>
}
createRoot(document.getElementById('host')!).render(<Board />)
