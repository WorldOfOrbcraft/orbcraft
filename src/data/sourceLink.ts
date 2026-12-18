/** Only compact exact canonical prefixes. Preserve fragments, case and percent encoding. */
const roots = {
  wd: 'https://www.wikidata.org/entity/',
  wdh: 'http://www.wikidata.org/entity/',
  doi: 'https://doi.org/',
  pmid: 'https://pubmed.ncbi.nlm.nih.gov/',
  pbdb: 'https://paleobiodb.org/classic/checkTaxonInfo?taxon_no=',
} as const
const prefixes = Object.entries(roots)

export function compactSourceLink(value: string): string {
  const wiki = /^https:\/\/([a-z0-9-]+)\.wikipedia\.org\/wiki\/(.+)$/.exec(value)
  if (wiki) return 'wp:' + wiki[1] + ':' + wiki[2]
  for (const [key, base] of prefixes) {
    if (value.startsWith(base) && value.length > base.length) return key + ':' + value.slice(base.length)
  }
  return value
}

/** Accept legacy absolute links unchanged. This codec is not a URL sanitizer. */
export function expandSourceLink(value: string): string {
  const wiki = /^wp:([a-z0-9-]+):(.+)$/.exec(value)
  if (wiki) return 'https://' + wiki[1] + '.wikipedia.org/wiki/' + wiki[2]
  const colon = value.indexOf(':')
  const key = value.slice(0, colon)
  return colon > 0 && Object.prototype.hasOwnProperty.call(roots, key)
    ? roots[key as keyof typeof roots] + value.slice(colon + 1) : value
}
