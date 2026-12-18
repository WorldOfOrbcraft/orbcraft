// Parsers for the JPL SSD satellite pages. Standard library only.
// Values are returned as the published decimal strings; conversion happens in
// build.mjs so the source precision stays inspectable.

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  times: '×',
  mdash: '—',
  ndash: '–',
  omega: 'ω',
  deg: '°',
};

export function decode(text) {
  return text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m);
}

export function text(html) {
  return decode(html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function section(html, startPattern, endTag) {
  const start = html.search(startPattern);
  if (start < 0) throw new Error(`missing section ${startPattern}`);
  const end = html.indexOf(endTag, start);
  if (end < 0) throw new Error(`unterminated section ${startPattern}`);
  return html.slice(start, end);
}

function bodyRows(table) {
  const body = table.slice(table.indexOf('<tbody>'));
  return body.split(/<tr\b[^>]*>/).slice(1).map((row) => row.split(/<\/tr>/)[0]);
}

// Cells may omit </td>; split on the opening tag instead.
function cells(row) {
  return row
    .split(/<td\b[^>]*>/)
    .slice(1)
    .map((cell) => text(cell.replace(/<\/td>[\s\S]*$/, '')));
}

function anchorTarget(row, index) {
  const raw = row.split(/<td\b[^>]*>/)[index + 1] ?? '';
  const href = raw.match(/href="#([^"]+)"/);
  return href ? href[1] : null;
}

function orderedReferences(html, startPattern) {
  const list = section(html, startPattern, '</ol>');
  return list
    .split(/<li\b[^>]*>/)
    .slice(1)
    .map((item) => text(item.replace(/<\/li>[\s\S]*$/, '')));
}

export const ELEMENT_COLUMNS = [
  'row',
  'planet',
  'satellite',
  'code',
  'ephemeris',
  'frame',
  'epoch',
  'a',
  'e',
  'w',
  'M',
  'i',
  'node',
  'P',
  'Papsis',
  'Pnode',
  'ra',
  'dec',
  'tilt',
  'ref',
];

export function parseElements(html) {
  const table = section(html, /<table id="sat_elem"/, '</table>');
  const headers = [...table.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((m) => text(m[1]));
  if (headers.length !== ELEMENT_COLUMNS.length) {
    throw new Error(`elements: expected ${ELEMENT_COLUMNS.length} columns, found ${headers.length}: ${headers.join(' | ')}`);
  }
  const rows = bodyRows(table).map((raw) => {
    const values = cells(raw);
    if (values.length !== ELEMENT_COLUMNS.length) {
      throw new Error(`elements: row has ${values.length} cells: ${values.join(' | ')}`);
    }
    const row = Object.fromEntries(ELEMENT_COLUMNS.map((key, index) => [key, values[index]]));
    row.frameAnchor = anchorTarget(raw, ELEMENT_COLUMNS.indexOf('frame'));
    row.ephemerisAnchor = anchorTarget(raw, ELEMENT_COLUMNS.indexOf('ephemeris'));
    return row;
  });

  const ephemerides = {};
  const frames = {};
  for (const chunk of html.split('<div class="modal" id="').slice(1)) {
    const id = chunk.slice(0, chunk.indexOf('"'));
    const heading = chunk.match(/<h3>([\s\S]*?)<button/);
    const body = chunk.match(/<div class="modal-body">([\s\S]*?)<\/div>/);
    if (!heading || !body) throw new Error(`elements: malformed modal ${id}`);
    const title = text(heading[1]);
    if (title.startsWith('Planetary Satellite Ephemeris:')) {
      const field = (label) => {
        const item = body[1].match(new RegExp(`<b>${label}:</b>([\\s\\S]*?)</li>`));
        return item ? text(item[1]) : null;
      };
      const file = body[1].match(/href="([^"]+\.bsp)"/);
      ephemerides[id] = {
        id,
        title: title.replace('Planetary Satellite Ephemeris:', '').trim(),
        start: field('Start'),
        stop: field('Stop'),
        dataFile: file ? file[1] : null,
        reference: field('Reference'),
      };
    } else if (title.startsWith('Orbital Reference Frame:')) {
      frames[id] = {
        id,
        name: title.replace('Orbital Reference Frame:', '').trim(),
        description: text(body[1]),
      };
    } else {
      throw new Error(`elements: unknown modal ${id}: ${title}`);
    }
  }

  const references = orderedReferences(html, /<ol class="sat-ephem-ref">/);
  const warning = text(section(html, /<div class="alert alert-warning"/, '</div>'));
  const definition = text(section(html, /<p>Mean elements, in this context/, '</p>'));
  return { headers, rows, ephemerides, frames, references, warning: `${warning} ${definition}` };
}

export const PHYSICAL_COLUMNS = [
  'planet',
  'satellite',
  'code',
  'gm',
  'gmSigma',
  'gmRef',
  'radius',
  'radiusSigma',
  'radiusRef',
  'density',
  'densitySigma',
  'densityRef',
];

export function parsePhysical(html) {
  const tableStart = html.indexOf('<thead>', html.search(/Mean Radius&nbsp; \(km\)/) - 2000);
  const table = section(html.slice(tableStart), /<thead>/, '</table>');
  const rows = bodyRows(table).map((raw) => {
    const values = cells(raw);
    if (values.length !== PHYSICAL_COLUMNS.length) {
      throw new Error(`physical: row has ${values.length} cells: ${values.join(' | ')}`);
    }
    return Object.fromEntries(PHYSICAL_COLUMNS.map((key, index) => [key, values[index]]));
  });
  const radiusReferences = orderedReferences(html, /<ol class="sat-ephem-ref">/);
  const notes = section(html, /<a id="notes"/, '</ul>')
    .split(/<li\b[^>]*>/)
    .slice(1)
    .map((item) => text(item.replace(/<\/li>[\s\S]*$/, '')));
  return { rows, radiusReferences, notes };
}
