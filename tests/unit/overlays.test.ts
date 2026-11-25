import {describe, expect, it} from 'vitest'
import {clusterMapPoints, groupMapPoints, pickMapPoint, pickScreenPoint, placeMapLabels, placeMapOverlay} from '../../src/overlays'

describe('map annotations', () => {
  it('keeps selected records on top and chooses the first stable cluster representative', () => {
    const points = ['c','b','a'].map(id => ({id,x:25,y:25}))
    const groups = groupMapPoints(points,40,'b')
    expect(groups.map(g => [g.point.id,g.count])).toEqual([['a',2],['b',1]])
    expect(pickMapPoint(groups,[24,25],8)?.point.id).toBe('b')
    expect(pickMapPoint(groups,[45,25],8)).toBeNull()
  })
  it('supports centroid aggregation and hit testing against the displayed marker radius', () => {
    const points = [10,20].map(x => ({x,y:5,radius:2}))
    const result = clusterMapPoints(points,{cellSize:40,aggregate:items=>({
      x:items.reduce((sum,p)=>sum+p.x,0)/items.length,y:5,radius:12,
    })})
    expect(pickScreenPoint(result,[26,5])).toEqual({x:15,y:5,radius:12})
  })
  it('places a popup below a top-edge anchor and confines it horizontally', () => {
    expect(placeMapOverlay([99,2],{width:30,height:20},{width:100,height:90})).toEqual({x:66,y:10,placement:'bottom'})
  })
  it('respects input priority when no second collision-free location fits', () => {
    const first = {id:'a',x:1,y:16,width:40}
    expect(placeMapLabels([first,{...first,id:'b'}],52,32)).toEqual([{id:'a',x:8,y:8,width:40}])
  })
})
