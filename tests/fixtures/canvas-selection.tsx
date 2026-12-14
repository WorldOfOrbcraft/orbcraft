import React, {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {PlanetCanvas} from '../../dist/react.js'

const props = {
  planet: {id:'p',name:'P',radiusM:10000,coordinates:'body-fixed-east-north-degrees' as const},
  camera: {longitude:0,latitude:0,zoom:1}, projection:'orthographic' as const, onCameraChange() {},
  terrain: {width:2,height:2,bounds:[-180,-90,180,90] as [number, number, number, number],values:Float32Array.of(0,0,0,0)},
  layers: [{id:'places',visible:true,features:[{id:'a',geometry:{type:'Point' as const,coordinates:[0,0]}}]}],
  quality: {refineDelayMs:0},
}

function Fixture() {
  const [selected, setSelected] = useState(false)
  return <><PlanetCanvas {...props} selection={selected ? {layerId:'places', featureId:'a', position:[0,0] as [number, number]} : undefined} />
    <button onClick={()=>setSelected(true)}>Select point</button></>
}
createRoot(document.getElementById('host')!).render(<Fixture />)
