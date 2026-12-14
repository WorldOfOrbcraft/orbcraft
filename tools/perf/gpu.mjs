// Run from the repository root with bun tools/perf/gpu.mjs [--chrome].
// Compare image hashes only on the same driver, browser and device.
import {chromium} from 'playwright'
import {createHash} from 'node:crypto'

const bundle = await Bun.build({entrypoints:['tools/perf/gpu-frame.mjs'], target:'browser', format:'iife'})
if (!bundle.success) throw new AggregateError(bundle.logs, 'GPU benchmark build failed')
const browser = await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome', args:['--enable-gpu']} : {})
try {
  const page = await browser.newPage()
  const errors = []
  page.on('console', msg => {if (msg.type() === 'error') errors.push(msg.text())})
  await page.addScriptTag({content:await bundle.outputs[0].text()})
  const report = await page.evaluate(() => window.measureGlobe())
  if (errors.length) throw Error(errors.join('\n'))
  for (const sample of Object.values(report.frames)) {
    sample.sha256 = createHash('sha256').update(Buffer.from(sample.png.split(',')[1], 'base64')).digest('hex')
    delete sample.png
  }
  console.log(JSON.stringify({browser:browser.version(), ...report}, null, 2))
} finally {
  await browser.close()
}
