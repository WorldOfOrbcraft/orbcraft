import { solarInventory } from './client.mjs'
import { snapshotDirectory, snapshotInventory } from './static.mjs'

const form = document.querySelector('form')!
const lang = document.documentElement.lang
type Messages = [string,string,(page:number,count:number,total:string)=>string]
const translations: Record<string, Messages> = {
  en: ['Reading Solar inventory…', 'This manifest does not match the current inventory.', (p, n, t) => `Page ${p} · ${n} records on this page · ${t} in the snapshot`],
  'zh-Hans': ['正在读取 Solar 目录…', '此清单与当前目录不匹配。', (p, n, t) => `第 ${p} 页 · 本页 ${n} 条 · 快照共 ${t} 条`],
  es: ['Leyendo el inventario de Solar…', 'El manifiesto no corresponde al inventario actual.', (p, n, t) => `Página ${p} · ${n} registros en esta página · ${t} en la captura`],
  ja: ['Solar の一覧を読み込み中…', 'マニフェストが現在の一覧と一致しません。', (p, n, t) => `${p} ページ · このページは ${n} 件 · 全 ${t} 件`],
}
const messages = translations[lang] ?? translations.en
const origin = document.querySelector<HTMLInputElement>('#origin')!
const query = document.querySelector<HTMLInputElement>('#query')!
const status = document.getElementById('status')!
const records = document.querySelector<HTMLOListElement>('#records')!
const previous = document.querySelector<HTMLButtonElement>('#previous')!
const next = document.querySelector<HTMLButtonElement>('#next')!
let client: ReturnType<typeof solarInventory> | typeof snapshotInventory
let request:AbortController | undefined
let q:string
let cursors:(string|undefined)[]
let pageIndex:number
const manifestFile = document.querySelector<HTMLInputElement>('#manifest')!
const provenance = document.getElementById('provenance')!
let manifestHash:string|undefined

async function showProvenance() {
  const file = manifestFile.files![0]
  if (!file || !manifestHash) {
    provenance.textContent = ''
    return
  }
  const expected = manifestHash
  try {
    const bytes = await file.arrayBuffer()
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      byte => byte.toString(16).padStart(2, '0')).join('')
    if (expected !== manifestHash || file !== manifestFile.files![0]) return
    if (hash !== expected) throw new Error(messages[1])
    const { snapshot, elementTableUpdated, kernels, counts } = JSON.parse(new TextDecoder().decode(bytes))
    provenance.textContent = JSON.stringify({ elementTableUpdated, snapshot, kernels, counts }, null, 2)
  } catch (error) {
    if (expected === manifestHash && file === manifestFile.files![0]) provenance.textContent = (error instanceof Error ? error.message : String(error))
  }
}

manifestFile.addEventListener('change', showProvenance)

async function show(index:number) {
  request?.abort()
  const controller = new AbortController()
  request = controller
  const { signal } = controller
  previous.disabled = next.disabled = true
  records.replaceChildren()
  status.textContent = messages[0]
  try {
    const page = await client.page({ q, pageToken: cursors[index], signal })
    if (signal.aborted) return
    pageIndex = index
    cursors[index + 1] = page.nextPageToken
    previous.disabled = index === 0
    next.disabled = !page.nextPageToken
    if (client === snapshotInventory) {
      const link = document.querySelector<HTMLAnchorElement>('[data-snapshot-manifest]')!
      link.href = new URL('manifest.json', await snapshotDirectory()).href
    }
    manifestHash = page.inventoryManifestSha256
    void showProvenance()
    status.textContent = messages[2](index + 1, page.records.length, page.totalRecords.toLocaleString(lang)) + ' · SHA-256 ' + page.inventoryManifestSha256
    records.start = index * page.limit + 1
    for (const record of page.records) {
      const item = document.createElement('li')
      const details = document.createElement('details')
      const summary = document.createElement('summary')
      const json = document.createElement('pre')
      summary.textContent = [record.name || record.designation, record.category, record.id].filter(Boolean).join(' · ')
      details.append(summary, json)
      details.addEventListener('toggle', () => {
        if (details.open) json.textContent = JSON.stringify(record, null, 2)
      }, { once: true })
      item.append(details)
      records.append(item)
    }
  } catch (error) {
    if (!signal.aborted) status.textContent = (error instanceof Error ? error.message : String(error))
  }
}

form.addEventListener('submit', event => {
  event.preventDefault()
  try {
    client = origin.value ? solarInventory(origin.value) : snapshotInventory
  } catch (error) {
    status.textContent = (error instanceof Error ? error.message : String(error))
    return
  }
  manifestHash = undefined
  provenance.textContent = ''
  q = query.value.trim()
  for (const link of document.querySelectorAll<HTMLAnchorElement>('#languages a')) {
    const url = new URL(link.href)
    if (q) url.searchParams.set('q', q)
    else url.searchParams.delete('q')
    link.href = url.href
  }
  cursors = ['']
  void show(0)
})
previous.addEventListener('click', () => void show(pageIndex - 1))
next.addEventListener('click', () => void show(pageIndex + 1))
query.value = new URL(location.href).searchParams.get('q') ?? ''
form.requestSubmit()
