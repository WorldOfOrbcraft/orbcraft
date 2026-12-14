const assets = new URL('./', import.meta.url)

function checksumByte(text:string) {
  let crc = -1
  for (const char of text) {
    crc ^= char.charCodeAt(0)
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  return ((~crc) & 255).toString(16).padStart(2, '0')
}

async function asset(path:string) {
  const response = await fetch(new URL(path, assets))
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`)
  return response
}

export async function lookup(input:string, packed = false) {
  const query = input.trim()
  const normalized = query.toUpperCase().replace(/\s+/g, '')
  let key
  if (packed && /^[a-z0-9~]{5,7}$/i.test(query)) key = 'packed:' + query
  if (!packed && /^[0-9]+$/.test(normalized)) key = 'number:' + BigInt(normalized)
  if (!packed && /^(?:[0-9]{4}(?:[A-Z]{2}[0-9]*|P-L|T-[123])|A\/[0-9]{4}[A-Z]{1,2}[0-9]+)$/.test(normalized)) {
    key = 'provisional:' + normalized
  }
  if (!key) throw new Error('Enter a number, provisional designation or case-sensitive packed designation. / 请输入编号、临时编号或区分大小写的压缩编号。')

  const response = await asset(`index/${checksumByte(key)}.gz`)
  const raw = await response.arrayBuffer()
  const bytes = new Uint8Array(raw)
  const text = bytes[0] === 31 && bytes[1] === 139
    ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
    : new TextDecoder().decode(raw)
  const matches = text.split('\n').filter(line => line.startsWith(key + '\t'))
  return Promise.all(matches.map(async line => {
    const [, chunk, index] = line.split('\t')
    const [rows, binary] = await Promise.all([
      asset(`meta/${chunk}.json`).then(r => r.json()),
      asset(`binary/${chunk}.bin`).then(r => r.arrayBuffer()),
    ])
    const view = new DataView(binary, Number(index) * 64, 64)
    const fields = ['Epoch (JD TT)', 'Semi-major axis (au)', 'Eccentricity (dimensionless)',
      'Inclination (°)', 'Longitude of ascending node (°)', 'Argument of perihelion (°)',
      'Mean anomaly (°)', 'Mean daily motion (°/day)']
    return {
      ...rows[Number(index)],
      orbit: Object.fromEntries(fields.map((field, i) => [field, view.getFloat64(i * 8, true)])),
    }
  }))
}
