import {test, expect} from '@playwright/test'
import {gzipSync} from 'node:zlib'
import {preview} from 'vite'

test('an open inventory pins its generation across a publication', async ({page}) => {
  const server = await preview({configFile:false,build:{outDir:'public'},preview:{host:'127.0.0.1',port:0}})
  let current = 'old'
  const rows = (version,i) => gzipSync(Array.from({length:30},(_,n)=>JSON.stringify({id:version+'-'+(30*i+n)})).join('\n')+'\n')
  try {
    await page.route('**/inventory/snapshot/**', async route => {
      const path = new URL(route.request().url()).pathname.split('/snapshot/')[1]
      if (path === 'current.json') return route.fulfill({json:{directory:'versions/'+current}})
      const [,version,file] = path.split('/')
      if (file === 'manifest.json') return route.fulfill({json:{totalRecords:90,shards:[0,1,2].map(i=>({
        file:i+'.bgz',blocks:[{offset:0,bytes:rows(version,i).length}],
      }))}})
      return route.fulfill({body:rows(version,Number(file.split('.')[0]))})
    })
    await page.goto(new URL('packs/index.html',server.resolvedUrls.local[0]).href)
    const read = (fresh=false) => page.evaluate(async fresh => {
      const {snapshotInventory} = await import('/packs/solar/inventory/static.mjs'+(fresh?'?new':''))
      const result = await snapshotInventory.page({q:'',pageToken:fresh?undefined:window.cursor,signal:new AbortController().signal})
      window.cursor = result.nextPageToken
      return result.records.map(row=>row.id)
    },fresh)
    expect(await read()).toHaveLength(50)
    current = 'new'
    expect((await read()).at(-1)).toBe('old-89')
    expect((await read(true))[0]).toBe('new-0')
  } finally {await server.close()}
})
