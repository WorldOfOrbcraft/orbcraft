// Run from the repository root with bun tools/perf/gpu.ts [--chrome].
// Compare image hashes only on the same driver, browser and device.
import {chromium} from 'playwright'
import {createHash} from 'node:crypto'

const bundle = await Bun.build({entrypoints:['tools/perf/gpu-frame.ts'], target:'browser', format:'iife'})
if (!bundle.success) throw new AggregateError(bundle.logs, 'GPU benchmark build failed')
const browser = await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome', args:['--enable-gpu']} : {})
try {
  const page = await browser.newPage()
  const errors: string[] = []
  page.on('console', msg => {if (msg.type() === 'error') errors.push(msg.text())})
  await page.addScriptTag({content:await bundle.outputs[0].text()})
  const report = await page.evaluate(() => window.measureGlobe())
  if (errors.length) throw Error(errors.join('\n'))
  const frames = Object.fromEntries(Object.entries(report.frames).map(([name, {png, ...sample}]) => {
    const sha256 = createHash('sha256').update(Buffer.from(png.split(',')[1], 'base64')).digest('hex')
    return [name, {...sample, sha256}]
  }))
  console.log(JSON.stringify({browser:browser.version(), ...report, frames}, null, 2))
} finally {
  await browser.close()
}
