export function solarInventory(origin:string | URL) {
  const endpoint = new URL('/v1/inventory', origin)
  if (!['http:', 'https:'].includes(endpoint.protocol)) throw new Error('Enter an HTTP or HTTPS Solar service URL')
  let snapshot:string | undefined

  async function read(url:URL, signal?:AbortSignal) {
    const response = await fetch(url, { signal, credentials: 'omit' })
    if (!response.ok) throw new Error(`Solar inventory HTTP ${response.status}`)
    const data = await response.json()
    const hash = data.inventoryManifestSha256
    if (data.sourceRecords !== true || !/^[a-f0-9]{64}$/.test(hash ?? '')) {
      throw new Error('Solar inventory provenance is missing')
    }
    if (snapshot && snapshot !== hash) {
      throw new Error('The Solar snapshot changed. Load the inventory again.')
    }
    snapshot = hash
    return data
  }

  return {
    async page({ q = '', pageToken = '', limit = 50, signal }: {q?:string;pageToken?:string;limit?:number;signal?:AbortSignal} = {}) {
      const url = new URL(endpoint)
      url.search = new URLSearchParams({ q, pageToken, limit:String(limit) }).toString()
      const data = await read(url, signal)
      if (data.uniqueBodySemantics !== 'not-deduplicated' ||
          !Number.isSafeInteger(data.totalRecords) || data.totalRecords < 0 ||
          !Array.isArray(data.records) || typeof data.nextPageToken !== 'string') {
        throw new Error('Unexpected Solar inventory page')
      }
      return data
    },
    async detail(id:string, { signal }: {signal?:AbortSignal} = {}) {
      const url = new URL(endpoint)
      url.pathname += '/' + encodeURIComponent(id)
      const data = await read(url, signal)
      if (data.record?.id !== id) throw new Error('Solar returned a different source ID')
      return data.record
    },
  }
}
