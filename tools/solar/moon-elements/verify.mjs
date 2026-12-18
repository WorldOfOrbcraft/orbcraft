#!/usr/bin/env node
// Verify public/packs/solar/moon-elements/catalog.json.
//
// Usage (repository root):
//   rtk proxy node tools/solar/moon-elements/verify.mjs [--offline] [--catalog FILE]
//                                                      [--solar PATH] [--physical FILE]
//
// Always: structural and provenance invariants, SI conversions recomputed from
// the published strings, and Solar frame coverage/parent matching (when the
// Solar pack is readable). Without --offline it also rebuilds from the pinned
// raw pages in .local and requires a byte-identical catalog.
// Exit 1 on any failure; differences with the older physical-parameters
// catalog are printed as information.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULTS, ROOT, buildCatalog, epochJd, scaled, serialize } from './build.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 ? resolve(process.cwd(), args[at + 1]) : fallback;
};
const offline = args.includes('--offline');
const catalogPath = option('--catalog', DEFAULTS.out);
const solarPath = option('--solar', DEFAULTS.solar);
const physicalPath = option('--physical', resolve(ROOT, 'public/packs/solar/physical-parameters/catalog.json'));

const failures = [];
const info = [];
const fail = (message) => failures.push(message);
const check = (condition, message) => {
  if (!condition) fail(message);
};

const text = readFileSync(catalogPath, 'utf8');
const catalog = JSON.parse(text);
const records = catalog.records;
const ELEMENT_URL = 'https://ssd.jpl.nasa.gov/sats/elem/';
const PHYSICAL_URL = 'https://ssd.jpl.nasa.gov/sats/phys_par/';

check(catalog.format === 'orbcraft.solar.moon-elements/v1', 'format');
check(catalog.sourceUrl === ELEMENT_URL, 'top-level sourceUrl');
check(/^\d{4}-\d{2}-\d{2}$/.test(catalog.retrieved), 'retrieved date');
check(catalog.sources.every((source) => /^[0-9a-f]{64}$/.test(source.sha256)), 'source hashes');
check(/not SPK ephemerides/.test(catalog.contract), 'contract must separate mean elements from SPK');
check(/not intended for ephemeris computation/.test(catalog.jplWarning), 'JPL warning retained');

const pinned = JSON.parse(readFileSync(resolve(ROOT, 'tools/solar/moon-elements/sources.json'), 'utf8'));
for (const page of pinned.pages) {
  const source = catalog.sources.find((entry) => entry.key === page.key);
  check(source && source.sha256 === page.sha256, `${page.key}: catalog hash differs from pinned sources.json`);
}
if (catalog.solarInput.identityDiscoveryPageSha256) {
  const discovery = catalog.sources.find((source) => source.key === 'discovery');
  if (discovery.sha256 === catalog.solarInput.identityDiscoveryPageSha256) {
    info.push('discovery page bytes match the snapshot Solar used for satellite identities');
  } else {
    info.push('discovery page bytes differ from the snapshot Solar used for satellite identities');
  }
}

const ids = new Set();
const ALLOWED_RECORD_KEYS = new Set([
  'id',
  'naif',
  'parentId',
  'name',
  'sourceUrl',
  'checkedSources',
  'solarIdentity',
  'solarFrame',
  'meanElements',
  'meanElementsCandidates',
  'meanRadiusM',
  'radiusSigmaM',
  'gmM3S2',
  'gmSigmaM3S2',
  'physical',
  'gaps',
]);
const close = (a, b) => a === b || (a !== null && b !== null && Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b)));

function checkElements(record, elements) {
  const at = `${record.id} meanElements row ${elements.sourceRow}`;
  const p = elements.published;
  check(elements.kind === 'jpl-ssd-mean-elements', `${at}: kind`);
  check(['ecliptic', 'equatorial', 'Laplace'].includes(elements.referenceFrame), `${at}: reference frame`);
  check(catalog.referenceFrames[elements.referenceFrameKey]?.name === elements.referenceFrame, `${at}: frame legend`);
  check(close(elements.semiMajorAxisM, scaled(p.a_km, 3)), `${at}: a`);
  check(close(elements.eccentricity, scaled(p.e)), `${at}: e`);
  check(elements.eccentricity >= 0 && elements.eccentricity < 1, `${at}: e range`);
  check(close(elements.argumentOfPeriapsisDeg, scaled(p.w_deg)), `${at}: w`);
  check(close(elements.meanAnomalyDeg, scaled(p.M_deg)), `${at}: M`);
  check(close(elements.inclinationDeg, scaled(p.i_deg)), `${at}: i`);
  check(elements.inclinationDeg >= 0 && elements.inclinationDeg <= 180, `${at}: i range`);
  check(close(elements.ascendingNodeDeg, scaled(p.node_deg)), `${at}: node`);
  check(close(elements.siderealPeriodDays, scaled(p.P_days)), `${at}: P`);
  check(elements.siderealPeriodDays > 0, `${at}: P > 0`);
  check(elements.semiMajorAxisM > 0, `${at}: a > 0`);
  check(close(elements.apsidalPrecessionPeriodYears, p.Papsis_yr === '-' ? null : scaled(p.Papsis_yr)), `${at}: Papsis`);
  check(close(elements.nodalPrecessionPeriodYears, p.Pnode_yr === '-' ? null : scaled(p.Pnode_yr)), `${at}: Pnode`);
  check(elements.epochJdTdb === epochJd(elements.epochTdb), `${at}: epoch JD`);
  if (elements.laplacePole) {
    check(close(elements.laplacePole.rightAscensionDeg, scaled(p.ra_deg)), `${at}: pole RA`);
    check(close(elements.laplacePole.declinationDeg, scaled(p.dec_deg)), `${at}: pole Dec`);
    check(close(elements.laplacePole.tiltDeg, scaled(p.tilt_deg)), `${at}: tilt`);
  } else {
    check(!p.ra_deg && !p.dec_deg && !p.tilt_deg, `${at}: pole dropped`);
  }
  if (elements.fittedToEphemeris !== 'DE405/LE405') {
    check(catalog.ephemerides[elements.fittedToEphemeris], `${at}: unknown ephemeris ${elements.fittedToEphemeris}`);
  }
  if (elements.referenceIndex) {
    check(elements.reference === catalog.elementReferences[elements.referenceIndex - 1], `${at}: reference text`);
  }
  // Kepler's third law against parent GM is a sanity bound, not a fit: mean
  // elements are fitted periods and perturbed systems deviate.
  return elements;
}

for (const record of records) {
  check(!ids.has(record.id), `duplicate id ${record.id}`);
  ids.add(record.id);
  for (const key of Object.keys(record)) check(ALLOWED_RECORD_KEYS.has(key), `${record.id}: unexpected key ${key}`);
  check(record.naif === null || Number.isInteger(record.naif), `${record.id}: naif`);
  if (record.naif !== null && record.id.startsWith('naif:')) check(record.id === `naif:${record.naif}`, `${record.id}: naif/id mismatch`);
  check(typeof record.parentId === 'string', `${record.id}: parentId`);

  const hasElements = Boolean(record.meanElements || record.meanElementsCandidates);
  if (record.meanElements) checkElements(record, record.meanElements);
  for (const candidate of record.meanElementsCandidates ?? []) checkElements(record, candidate);
  if (record.meanElementsCandidates) check(record.meanElementsCandidates.length > 1, `${record.id}: candidates need >1 row`);
  check(!(record.meanElements && record.meanElementsCandidates), `${record.id}: both elements and candidates`);
  if (hasElements) check(record.sourceUrl === ELEMENT_URL, `${record.id}: sourceUrl should be the elements table`);
  else if (record.physical) check(record.sourceUrl === PHYSICAL_URL, `${record.id}: sourceUrl should be the physical table`);
  else check(record.sourceUrl === null, `${record.id}: sourceUrl without data`);

  const gapFields = new Set((record.gaps ?? []).map((gap) => gap.field));
  check((record.gaps ?? []).every((gap) => gap.reason && gap.reason.length > 20), `${record.id}: gap without reason`);
  check(record.meanElements || gapFields.has('meanElements'), `${record.id}: missing meanElements without gap`);
  check(record.meanRadiusM !== undefined || gapFields.has('meanRadiusM'), `${record.id}: missing radius without gap`);
  check(record.gmM3S2 !== undefined || gapFields.has('gmM3S2'), `${record.id}: missing GM without gap`);

  // Radius and GM only ever come from the physical table.
  if (record.meanRadiusM !== undefined || record.gmM3S2 !== undefined) {
    check(record.physical?.sourceUrl === PHYSICAL_URL, `${record.id}: radius/GM without the JPL physical table`);
  }
  if (record.physical) {
    const p = record.physical.published;
    if (record.meanRadiusM !== undefined) {
      check(close(record.meanRadiusM, scaled(p.radius, 3)), `${record.id}: radius conversion`);
      check(close(record.radiusSigmaM, scaled(p.radiusSigma, 3)), `${record.id}: radius sigma conversion`);
      check(record.meanRadiusM > 0, `${record.id}: radius > 0`);
      check(record.physical.radiusReference === catalog.radiusReferences[record.physical.radiusReferenceIndex - 1], `${record.id}: radius reference`);
    } else {
      check(scaled(p.radius) === null, `${record.id}: published radius dropped`);
    }
    if (record.gmM3S2 !== undefined) {
      check(close(record.gmM3S2, scaled(p.gm, 9)), `${record.id}: GM conversion`);
      check(close(record.gmSigmaM3S2, scaled(p.gmSigma, 9)), `${record.id}: GM sigma conversion`);
      check(record.gmM3S2 > 0, `${record.id}: GM > 0`);
    }
    if (record.physical.gmUpperLimitM3S2 !== undefined) {
      check(p.gm.startsWith('<') && close(record.physical.gmUpperLimitM3S2, scaled(p.gm.slice(1), 9)), `${record.id}: GM upper limit`);
      check(record.gmM3S2 === undefined, `${record.id}: upper limit reported as GM`);
    }
  } else {
    check(record.meanRadiusM === undefined && record.gmM3S2 === undefined, `${record.id}: values without physical row`);
  }
  if (record.solarFrame) {
    check(record.meanRadiusM === undefined || record.meanRadiusM !== record.solarFrame.radiusM || record.physical, `${record.id}: Solar radius leaked into JPL field`);
  }
}

// Coverage arithmetic.
const coverage = catalog.coverage;
check(coverage.solarSatelliteFrames === records.length, 'coverage count');
check(coverage.withMeanElements === records.filter((r) => r.meanElements).length, 'coverage elements');
check(coverage.withMeanRadius === records.filter((r) => r.meanRadiusM !== undefined).length, 'coverage radius');
check(coverage.withGm === records.filter((r) => r.gmM3S2 !== undefined).length, 'coverage GM');
check(coverage.parentConflicts === catalog.parentConflicts.length && catalog.parentConflicts.length === 0, 'parent conflicts present');

// Solar frame matching.
if (existsSync(solarPath)) {
  const pack = JSON.parse(readFileSync(solarPath, 'utf8'));
  const entities = new Map(pack.entities.map((entity) => [entity.id, entity]));
  const byRef = new Map(pack.entities.map((entity) => [entity.ref, entity]));
  const parentOf = new Map(pack.relations.filter((r) => r.type === 'orbits').map((r) => [r.from, r.to]));
  const nonInertial = pack.frames.filter((frame) => !frame.axes);
  const moons = nonInertial.filter((frame) => entities.get(frame.id)?.type === 'moon');
  check(nonInertial.length === coverage.solarNonInertialFrames, 'Solar non-inertial frame count changed');
  check(moons.length === records.length, `Solar has ${moons.length} satellite frames, catalog ${records.length}`);
  for (const frame of moons) {
    const record = records.find((r) => r.id === frame.id);
    if (!record) {
      fail(`Solar frame ${frame.id} missing`);
      continue;
    }
    const entity = entities.get(frame.id);
    check((entity.sameAs?.naif ?? null) === record.naif, `${frame.id}: NAIF differs from Solar`);
    check(byRef.get(parentOf.get(entity.ref))?.id === record.parentId, `${frame.id}: parent differs from Solar`);
  }
  const planetOf = { earth: 3, mars: 4, jupiter: 5, saturn: 6, uranus: 7, neptune: 8, pluto: 9 };
  for (const record of records) {
    const digit = planetOf[record.parentId];
    if (digit && record.naif !== null && record.naif < 1000) {
      check(Math.floor(record.naif / 100) === digit, `${record.id}: NAIF system digit does not match parent ${record.parentId}`);
    }
  }
} else {
  info.push(`Solar pack not found at ${solarPath}; frame matching skipped`);
}

// Cross-check against the earlier physical-parameters snapshot.
if (existsSync(physicalPath)) {
  const older = JSON.parse(readFileSync(physicalPath, 'utf8'));
  const sats = older.bodies.filter((body) => body.kind === 'satellite');
  let same = 0;
  for (const body of sats) {
    const record = records.find((r) => r.physical?.jplName === body.name);
    if (!record) {
      info.push(`physical-parameters satellite ${body.name} has no counterpart`);
      continue;
    }
    const p = record.physical.published;
    const m = body.measurements;
    const pairs = [
      ['radius', m.meanRadius?.value, p.radius],
      ['GM', m.gm?.value ?? m.GM?.value, p.gm],
    ].filter(([, a]) => a !== undefined);
    const diff = pairs.filter(([, a, b]) => scaled(a) !== scaled(b));
    if (diff.length) info.push(`${body.name}: differs from physical-parameters snapshot: ${diff.map(([k, a, b]) => `${k} ${a} → ${b}`).join(', ')}`);
    else same += 1;
  }
  info.push(`physical-parameters snapshot: ${same}/${sats.length} satellites agree on the compared values`);

  // Kepler's third law with the JPL parent GM is a parent-matching sanity
  // bound, not a fit. Mean periods are fitted and perturbed; Pluto's small
  // moons orbit the Pluto–Charon barycentre, so the planet-only GM is short by
  // about 12 %. A wrong parent fails by orders of magnitude.
  const names = { earth: 'Earth', mars: 'Mars', jupiter: 'Jupiter', saturn: 'Saturn', uranus: 'Uranus', neptune: 'Neptune', pluto: 'Pluto' };
  let worst = { id: null, deviation: 0 };
  for (const record of records) {
    const parent = older.parentGM?.[names[record.parentId]];
    if (!parent) continue;
    for (const elements of [record.meanElements, ...(record.meanElementsCandidates ?? [])].filter(Boolean)) {
      const gm = scaled(parent.value, 9) + (record.gmM3S2 ?? 0);
      const period = elements.siderealPeriodDays * 86400;
      const keplerA = Math.cbrt((gm * period * period) / (4 * Math.PI * Math.PI));
      const deviation = keplerA / elements.semiMajorAxisM - 1;
      const limit = record.parentId === 'pluto' ? 0.07 : 0.01;
      check(Math.abs(deviation) <= limit, `${record.id}: Kepler a from P and parent GM deviates ${(deviation * 100).toFixed(2)} %`);
      if (record.parentId !== 'pluto' && Math.abs(deviation) > Math.abs(worst.deviation)) worst = { id: record.id, deviation };
    }
  }
  info.push(`Kepler sanity: largest non-Pluto deviation ${(worst.deviation * 100).toFixed(2)} % (${worst.id})`);
}

// Rebuild from pinned raw pages.
if (!offline) {
  if (!existsSync(DEFAULTS.raw)) {
    fail(`raw pages not found in ${DEFAULTS.raw}; run fetch.mjs or pass --offline`);
  } else {
    const { catalog: rebuilt } = buildCatalog({ out: catalogPath, solar: solarPath });
    check(serialize(rebuilt) === text, 'rebuild from pinned raw pages is not byte-identical');
  }
}

for (const line of info) console.log(`info: ${line}`);
if (failures.length) {
  for (const line of failures.slice(0, 50)) console.error(`FAIL: ${line}`);
  console.error(`${failures.length} failure(s)`);
  process.exit(1);
}
console.log(`ok: ${records.length} records; ${JSON.stringify(coverage)}`);
