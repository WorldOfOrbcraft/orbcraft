# Smaller APIs asked for by the sites

Contracts of APIs that sites asked for one at a time and that do not fit a larger document. Coordinates are
body-fixed `[longitude, latitude]` in degrees, east and north positive; distances in metres. Sizes are gzip bytes
with dependencies external (`bun tools/perf/entry-sizes.mjs` and named-import probes built the same way).

## Point writers (`/data/points`)

The inverses of `readPointTable`, `readKml` and `readGpx`, plus GeoJSON text. A writer writes what the caller
passes and nothing else: it adds no notice, licence, attribution or source line. A site that wants one passes it
itself, as a document name or description (`writeKml`'s `name` and `description`, `writeGpx`'s `metadata`), as a
property, or as a row of its own. What a writer cannot write so that its reader gives it back is refused with an
error (`TypeError` for a wrong kind of value or geometry, `RangeError` for a value out of range), never dropped or
changed silently. Every writer takes a `FeatureCollection` or an array of features, and none changes its input.

```ts
writeDelimited(rows: readonly (readonly WrittenValue[])[], options?: DelimitedWriteOptions): string
writePointTable(features: FeatureCollection | readonly Feature[], options?: PointTableWriteOptions): string
writeKml(features: FeatureCollection | readonly Feature[], options?: {name?: string; description?: string}): string
writeGpx(features: FeatureCollection | readonly Feature[], options: GpxWriteOptions): string
writeGeoJSON(features: FeatureCollection | readonly Feature[], options?: {space?: string | number}): string

type WrittenValue = string | number | boolean | null | undefined
interface DelimitedWriteOptions {delimiter?: string; newline?: '\r\n' | '\n'; bom?: boolean; formulaGuard?: boolean}
interface PointTableWriteOptions extends DelimitedWriteOptions {longitude?: string; latitude?: string; id?: string; columns?: readonly string[]}
interface GpxWriteOptions {creator: string; metadata?: {name?: string; desc?: string; links?: readonly string[]; time?: string}; unwritable?: 'throw' | 'skip'}
```

Numbers are written as the shortest text that gives back the same double (`String(n)`, with `-0` kept as `-0`);
NaN and ±Infinity are refused, since no reader takes them. Longitudes must lie in −180…180 and latitudes in −90…90,
as the readers require.

**`writeDelimited`** writes RFC 4180 records, each ending with `newline` (default CRLF), the last one too. A field
is quoted when it holds the delimiter, a quote (doubled inside), a line break or a byte order mark, or when it is
the only field of its record and empty. `parseDelimited` with the same delimiter gives back the same strings.
`bom` starts the text with U+FEFF, which spreadsheet programs take as UTF-8 and the reader skips. `formulaGuard`
puts an apostrophe before text starting with `=`, `+`, `-` or `@` (numbers are not changed), as Evo's fossil
export does; the apostrophe is then part of the field when read back.

**`writePointTable`** writes a header row of `longitude`, `latitude` (names set by `longitude`, `latitude`), the id
column when `id` names one, and one column per property: `columns` in order, or every property name in the order
the features first give it. Only Point features without a height are taken. `readPointTable(text, {delimiter, id,
numeric})`, with the numeric columns named in `numeric`, gives back the same coordinates and numbers exactly and
the same strings. KML and CSV hold text, so types other than these do not come back as they went in: a missing
property and null read back as an empty string (null in a numeric column), booleans as `true`/`false` text, a
numeric id as its text. Objects and arrays are refused; headers must be distinct and have no space at either end.

**`writeKml`** writes KML 2.2: a Document (with the given `name` and `description`) and one Placemark per feature.
The properties `name`, `description` and `styleUrl` become those elements; `folders` (names, outermost first)
places the Placemark in nested Folders, opened and closed in feature order so that the order read back is the
order written; every other property becomes ExtendedData `Data`; `feature.id` becomes the Placemark's `id`.
Point, LineString and Polygon with holes are written as such, MultiPoint, MultiLineString, MultiPolygon and
GeometryCollection as MultiGeometry, a null geometry as a Placemark without one, and a third coordinate as the
altitude. `readKml` gives back the same features, with the differences KML makes: ExtendedData values and ids are
text; a Multi geometry reads back as a GeometryCollection of its parts; and the reader trims space at both ends of
text elements, so text with leading or trailing space comes back trimmed. Rings must be closed and have four
positions or more, lines two or more.

**`writeGpx`** writes GPX 1.1 (`creator` is required by the format). A Point becomes a waypoint, a LineString a
route when its `kind` is `route` and a one-segment track otherwise, a MultiLineString a track of one segment per
line; a `kind` that does not fit the geometry is refused. `name`, `cmt`, `desc`, `src`, `type` and `links` (hrefs)
become those elements, in the order of the GPX 1.1 schema; a waypoint also takes `sym` and `time`; a line's
`times` (one list per line, null where a point has none, as `readGpx` gives them) become its points' times; a
third coordinate becomes `ele`. GPX has no element for a feature id, for a Polygon or for other properties: by
default these are refused, and `unwritable: 'skip'` writes the feature without the property or id instead.
`readGpx` gives back the same features and properties, with `kind` set, and text trimmed at both ends.

**`writeGeoJSON`** is `JSON.stringify` of `{type: 'FeatureCollection', features}` that refuses non-finite numbers
rather than writing them as null.

XML text is escaped (`&`, `<`, `>`; in attributes also `"`, tab and line breaks), a carriage return is written as
`&#13;` so that a parser normalising line ends keeps it, and characters XML 1.0 does not allow (C0 controls other
than tab, line feed and carriage return; U+FFFE, U+FFFF) are refused.

What Homo and Evo write today and the call that replaces it:

| Site code | Replacement |
| --- | --- |
| Homo `shared/placeFiles.ts` `placesToCsv` (`csvField`) | `writeDelimited([columns, ...rows])`, or `writePointTable` with the places as Point features |
| Homo `placesToKml` (`xml`, `Data` list) | `writeKml(features, {name: title, description: exportNotice})`, the table fields as properties |
| Homo `placesToGpx` | `writeGpx(features, {creator: 'homo', metadata: {name: title, desc: exportNotice}})` with `name`, `cmt`, `desc`, `src`, `links`, `type` |
| Evo `services/fossilCsv.ts` `csvCell`, `components/extinctions/ledgerView.ts` `csvCell` | `writeDelimited([headers, ...rows], {formulaGuard: true})` (fossils) and `writeDelimited([header, ...rows], {newline: '\n'})` (ledger) |

Evo's fossil table has two coordinate pairs and rows without coordinates, so it is a table rather than a point
table: `writeDelimited` fits it, `writePointTable` does not. Homo's KML today writes the dating into
`description` as well as ExtendedData; the writer writes whichever the site passes.

Proof (`tests/unit/data-points-write.spec.mjs`): 500 random tables through `writeDelimited` and `parseDelimited`
(comma, tab and semicolon, both line ends, BOM; fields of quotes, delimiters, CR, LF, `]]>`, a BOM, emoji); 300
random point tables through `readPointTable`, compared field by field with `Object.is` (ids, ±0, ±1e-300, ±1e300,
0.30000000000000004, ±180, ±90, null); 300 random KML documents with every geometry type, nested GeometryCollections,
heights, holes, folders, ids and ExtendedData names that need escaping, equal after `readKml` to the input with
Multi types as GeometryCollections; 300 random GPX files of waypoints, routes, one- and many-segment tracks with
heights, times and links, equal after `readGpx`; exact expected text for a Homo-shaped KML and GPX; and the
refusals.

Sizes: `writePointTable` 1,183 B, `writeKml` 1,599 B, `writeGpx` 1,720 B, `writeDelimited` 561 B, `writeGeoJSON`
229 B. A page that imports only the readers loads the same bytes as before (`readPointTable` 1,353 B,
`readPointTable, readGpx, readKml` 3,768 B); the whole entry (`export *`) grows from 3,809 to 6,635 B.
