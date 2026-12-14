import {mountViewport} from '../../dist/view.js'

const host = document.createElement('div')
host.style.cssText = 'position:absolute;left:0;top:0;width:400px;height:300px'
document.body.append(host)

// Every reading of the size of the host is counted: it is what makes the browser lay the page out there and then.
let reads = 0
const read = host.getBoundingClientRect.bind(host)
host.getBoundingClientRect = () => {
  reads++
  return read()
}

interface Size {width: number; height: number}
const frames: Size[] = [], resizes: Size[] = []
const view = mountViewport(host, {
  render: frame => {frames.push({width: frame.viewport.width, height: frame.viewport.height})},
  onResize: frame => {resizes.push({width: frame.viewport.width, height: frame.viewport.height})},
})

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
/** Long enough for a ResizeObserver to tell and for the frame it asks for to be drawn. */
async function settle() {
  for (let i = 0; i < 4; i++) await nextFrame()
  await new Promise(resolve => setTimeout(resolve, 30))
  await nextFrame()
}
const state = () => ({reads, frames: frames.length, resizes: resizes.length, last: frames[frames.length - 1]})

async function run() {
  await settle()
  const mounted = state()

  // Twenty frames asked for one after another: each is drawn, none reads the size.
  for (let i = 0; i < 20; i++) {
    view.invalidate()
    await nextFrame()
  }
  await nextFrame()
  const still = state()

  // Asked for several times before it is drawn, a frame is drawn once.
  view.invalidate()
  view.invalidate()
  view.invalidate()
  await settle()
  const asked = state()

  // frame() gives the size as it was last read; measure() reads it.
  const kept = view.frame().viewport
  const afterFrame = state()
  const measured = view.measure().viewport
  view.measure()
  const afterMeasure = state()

  // flush() draws at once, from a fresh reading.
  view.flush()
  const flushed = state()

  // The host is resized: the next frame reads the size once, and the frames after it do not.
  host.style.width = '520px'
  host.style.height = '340px'
  await settle()
  const resized = state()
  for (let i = 0; i < 10; i++) {
    view.invalidate()
    await nextFrame()
  }
  await nextFrame()
  const afterResize = state()

  // A transform changes the box of the host without resizing it: nothing tells of that, so the frames asked for keep
  // the size, and flush() or measure() reads the new one.
  host.style.transform = 'scale(0.5)'
  await settle()
  view.invalidate()
  await settle()
  const transformed = state()
  view.flush()
  const reread = state()
  host.style.transform = ''
  view.flush()
  const restored = state()

  // Disposed, it draws no more.
  view.dispose()
  view.invalidate()
  view.flush()
  host.style.width = '300px'
  await settle()
  const disposed = state()

  return {mounted, still, asked, kept, afterFrame, measured, afterMeasure, flushed, resized, afterResize, transformed, reread, restored, disposed,
    resizes: resizes.slice()}
}

declare global {interface Window {viewportFixture: {run: typeof run}}}
window.viewportFixture = {run}
document.body.dataset.ready = 'true'
