import {expect, test} from '@playwright/test'
import type * as View from '../../src/view'
import type * as Overlays from '../../src/overlays'

test('camera navigation, cluster picking and edge tooltip placement in a standalone host', async ({page}) => {
  await page.goto('/')
  await page.evaluate(async () => {
    const viewURL = '/src/view/index.ts', overlayURL = '/src/overlays/index.ts'
    const {mountMapView,prepareMapCanvas}: typeof View = await import(viewURL)
    const {groupMapPoints,drawPointBubbles,pickMapPoint,applyMapOverlay}: typeof Overlays = await import(overlayURL)
    const host = document.createElement('div')
    host.id = 'map-host'
    host.tabIndex = 0
    Object.assign(host.style,{position:'fixed',left:'0',top:'0',width:'240px',height:'160px',zIndex:9999})
    document.body.append(host)
    const canvas = document.createElement('canvas'), tooltip = document.createElement('div')
    Object.assign(canvas.style,{width:'100%',height:'100%'})
    tooltip.hidden = true
    tooltip.setAttribute('role','tooltip')
    host.append(canvas,tooltip)
    const points = [{id:'b',x:232,y:20},{id:'a',x:230,y:21}]
    const groups = groupMapPoints(points,40)
    const view = mountMapView(host,{
      getState:()=>({projection:'mercator',camera:{latitude:0,longitude:0,zoom:2},keyboardRefineDelayMs:0}),
      render:frame=>drawPointBubbles(prepareMapCanvas(canvas,frame),groups),
      onPick(pixel) {
        const hit = pickMapPoint(groups,pixel,10)
        if (!hit) return
        tooltip.hidden = false
        tooltip.textContent = hit.count+' locations'
        applyMapOverlay(tooltip,pixel,view.measure().viewport)
      },
      onCameraCommit(camera) {host.dataset.longitude = String(camera.longitude)},
    })
    view.flush()
  })
  const host = page.locator('#map-host')
  await host.click({position:{x:230,y:21}})
  const tooltip = host.getByRole('tooltip')
  await expect(tooltip).toHaveText('2 locations')
  const box = await tooltip.boundingBox()
  expect(box!.x+box!.width).toBeLessThanOrEqual(240)
  await host.press('ArrowRight')
  await expect.poll(async()=>Number(await host.getAttribute('data-longitude'))).toBeGreaterThan(0)
})
