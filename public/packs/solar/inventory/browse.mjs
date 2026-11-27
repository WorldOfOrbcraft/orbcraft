import { solarInventory } from './client.mjs'
import { snapshotInventory } from './static.mjs'

const form = document.querySelector('form')
const { origin, query, status, records, previous, next } = Object.fromEntries(
  ['origin', 'query', 'status', 'records', 'previous', 'next'].map(id => [id, document.getElementById(id)]),
)
let client
let request
let q
let cursors
let pageIndex
const manifestFile = document.getElementById('manifest')
const provenance = document.getElementById('provenance')
let manifestHash

async function showProvenance() {
  const file = manifestFile.files[0]
  if (!file || !manifestHash) {
    provenance.textContent = ''
    return
  }
  const expected = manifestHash
  try {
    const bytes = await file.arrayBuffer()
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      byte => byte.toString(16).padStart(2, '0')).join('')
    if (expected !== manifestHash || file !== manifestFile.files[0]) return
    if (hash !== expected) throw new Error('This manifest does not match the current inventory.')
    const { snapshot, elementTableUpdated, kernels, counts } = JSON.parse(new TextDecoder().decode(bytes))
    provenance.textContent = JSON.stringify({ elementTableUpdated, snapshot, kernels, counts }, null, 2)
  } catch (error) {
    if (expected === manifestHash && file === manifestFile.files[0]) provenance.textContent = error.message
  }
}

manifestFile.addEventListener('change', showProvenance)

async function show(index) {
  request?.abort()
  const controller = new AbortController()
  request = controller
  const { signal } = controller
  previous.disabled = next.disabled = true
  records.replaceChildren()
  status.textContent = 'Reading Solar inventory…'
  try {
    const page = await client.page({ q, pageToken: cursors[index], signal })
    if (signal.aborted) return
    pageIndex = index
    cursors[index + 1] = page.nextPageToken
    previous.disabled = index === 0
    next.disabled = !page.nextPageToken
    manifestHash = page.inventoryManifestSha256
    void showProvenance()
    status.textContent = `Page ${index + 1} · ${page.records.length} records on this page · ${page.totalRecords.toLocaleString()} in the snapshot · SHA-256 ${page.inventoryManifestSha256}`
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
    if (!signal.aborted) status.textContent = error.message
  }
}

form.addEventListener('submit', event => {
  event.preventDefault()
  try {
    client = origin.value ? solarInventory(origin.value) : snapshotInventory
  } catch (error) {
    status.textContent = error.message
    return
  }
  manifestHash = undefined
  provenance.textContent = ''
  q = query.value.trim()
  cursors = ['']
  void show(0)
})
previous.addEventListener('click', () => void show(pageIndex - 1))
next.addEventListener('click', () => void show(pageIndex + 1))
form.requestSubmit()
