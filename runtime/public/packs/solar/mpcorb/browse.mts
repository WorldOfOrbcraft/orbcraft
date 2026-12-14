import { lookup } from './lookup.js'
const form = document.querySelector('form')!
const status = document.querySelector('[role=status]')!
const results = document.querySelector('section')!
const button = form.querySelector('button')!
form.addEventListener('submit', async event => {
  event.preventDefault()
  button.disabled = true
  results.replaceChildren()
  status.textContent = 'Searching… / 查询中…'
  try {
    const rows = await lookup(document.querySelector<HTMLInputElement>('#query')!.value, form.querySelector('select')!.value === 'packed')
    status.textContent = rows.length ? `${rows.length} matching records / 条匹配记录` : 'No exact match / 未找到完全匹配项'
    for (const row of rows) {
      const heading = document.createElement('h2')
      heading.textContent = row.label
      const details = document.createElement('pre')
      details.textContent = JSON.stringify({
        designation: row.packedDesignation, number: row.permanentNumber ?? null,
        orbitClass: row.orbitClassName, absoluteMagnitude: row.absoluteMagnitude ?? null,
        nearEarth: row.isNeo, potentiallyHazardous: row.isPha, orbit: row.orbit,
      }, null, 2)
      results.append(heading, details)
    }
  } catch (error) {
    status.textContent = (error instanceof Error ? error.message : String(error))
  } finally {
    button.disabled = false
  }
})
button.disabled = false
