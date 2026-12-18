#!/usr/bin/env node
// Build public/packs/solar/moon-elements/catalog.json: an external evidence
// index for every Solar satellite frame, matched to the JPL SSD satellite mean
// elements and physical parameter tables by NAIF code and parent body.
//
// Usage (repository root, after fetch.mjs):
//   rtk proxy node tools/solar/moon-elements/build.mjs [--solar PATH] [--identities PATH]
//                                                      [--raw DIR] [--out FILE] [--report FILE]
//
// Defaults read Solar from ../solar-clean (read only). Values keep the
// published decimal strings next to SI conversions. Nothing is inferred from
// magnitudes, albedos, SPK kernels or names.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseElements, parsePhysical } from './parse.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '../../..');

export const DEFAULTS = {
  solar: resolve(ROOT, '../solar-clean/public/packs/solar.json'),
  identities: resolve(ROOT, '../solar-clean/src/data/satelliteCatalog.json'),
  raw: resolve(ROOT, '.local/solar-source/moon-elements/raw'),
  out: resolve(ROOT, 'public/packs/solar/moon-elements/catalog.json'),
  report: resolve(ROOT, '.local/solar-source/moon-elements/build-report.json'),
};

const PLANET_PARENTS = {
  Earth: 'earth',
  Mars: 'mars',
  Jupiter: 'jupiter',
  Saturn: 'saturn',
  Uranus: 'uranus',
  Neptune: 'neptune',
  Pluto: 'pluto',
};

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Scale a published decimal string by 10^power with a single rounding.
export function scaled(value, power = 0) {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(trimmed)) return null;
  const number = Number(`${trimmed}e${power}`);
  return Object.is(number, -0) ? 0 : number;
}

export function epochJd(epoch) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(\.\d+)?$/.exec(epoch);
  if (!match) return null;
  const [, y, m, d, fraction] = match;
  const days = Date.UTC(Number(y), Number(m) - 1, Number(d)) / 86400000;
  return Math.round((days + 2440587.5 + Number(fraction ?? 0)) * 1e6) / 1e6;
}

const normalizeName = (name) =>
  String(name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

function solarMoons(pack) {
  const entities = new Map(pack.entities.map((entity) => [entity.id, entity]));
  const byRef = new Map(pack.entities.map((entity) => [entity.ref, entity]));
  const parentOf = new Map(
    pack.relations.filter((relation) => relation.type === 'orbits').map((relation) => [relation.from, relation.to]),
  );
  const nonInertial = pack.frames.filter((frame) => !frame.axes);
  const moons = nonInertial
    .map((frame) => ({ frame, entity: entities.get(frame.id) }))
    .filter(({ entity }) => entity?.type === 'moon')
    .map(({ frame, entity }) => {
      const parent = byRef.get(parentOf.get(entity.ref));
      return {
        id: frame.id,
        naif: Number.isInteger(entity.sameAs?.naif) ? entity.sameAs.naif : null,
        name: entity.name?.en ?? frame.label?.en ?? frame.id,
        aliases: (entity.aliases ?? []).map((alias) => alias.en).filter(Boolean),
        parentId: parent?.id ?? null,
        parentType: parent?.type ?? null,
        parentNaif: parent?.sameAs?.naif ?? null,
        frame,
      };
    });
  return { nonInertialCount: nonInertial.length, moons };
}

function meanElements(row, source) {
  const ephemeris = row.ephemerisAnchor ? source.ephemerides[row.ephemerisAnchor] : null;
  const referenceIndex = /^\d+$/.test(row.ref) ? Number(row.ref) : null;
  const pole = row.ra || row.dec || row.tilt;
  const period = (value) => (value === '-' ? null : scaled(value));
  return {
    kind: 'jpl-ssd-mean-elements',
    sourceRow: Number(row.row),
    jplName: row.satellite,
    fittedToEphemeris: row.ephemeris,
    fittedToEphemerisReference: ephemeris?.reference ?? null,
    referenceFrame: row.frame,
    referenceFrameKey: row.frameAnchor,
    epochTdb: row.epoch,
    epochJdTdb: epochJd(row.epoch),
    semiMajorAxisM: scaled(row.a, 3),
    eccentricity: scaled(row.e),
    argumentOfPeriapsisDeg: scaled(row.w),
    meanAnomalyDeg: scaled(row.M),
    inclinationDeg: scaled(row.i),
    ascendingNodeDeg: scaled(row.node),
    siderealPeriodDays: scaled(row.P),
    apsidalPrecessionPeriodYears: period(row.Papsis),
    nodalPrecessionPeriodYears: period(row.Pnode),
    laplacePole: pole
      ? { rightAscensionDeg: scaled(row.ra), declinationDeg: scaled(row.dec), tiltDeg: scaled(row.tilt) }
      : null,
    referenceIndex,
    reference: referenceIndex ? source.references[referenceIndex - 1] : null,
    published: {
      a_km: row.a,
      e: row.e,
      w_deg: row.w,
      M_deg: row.M,
      i_deg: row.i,
      node_deg: row.node,
      P_days: row.P,
      Papsis_yr: row.Papsis,
      Pnode_yr: row.Pnode,
      ra_deg: row.ra || null,
      dec_deg: row.dec || null,
      tilt_deg: row.tilt || null,
      ref: row.ref,
    },
  };
}

function physical(row, source) {
  const result = { jplName: row.satellite, published: { ...row } };
  delete result.published.planet;
  delete result.published.satellite;
  delete result.published.code;
  const gaps = [];

  if (row.gm.startsWith('<')) {
    result.gmUpperLimitM3S2 = scaled(row.gm.slice(1), 9);
    gaps.push({ field: 'gmM3S2', reason: `JPL tabulates only an upper limit (${row.gm} km³/s², ${row.gmRef}).` });
  } else if (scaled(row.gm) === 0 && scaled(row.gmSigma) === 0) {
    gaps.push({
      field: 'gmM3S2',
      reason: `JPL tabulates ${row.gm} ± ${row.gmSigma} km³/s² (${row.gmRef}); the value rounds to zero at the displayed precision and is not a measured zero.`,
    });
  } else if (scaled(row.gm) !== null) {
    result.gmM3S2 = scaled(row.gm, 9);
    result.gmSigmaM3S2 = scaled(row.gmSigma, 9);
  } else {
    gaps.push({ field: 'gmM3S2', reason: `JPL GM cell is "${row.gm}".` });
  }
  result.gmEphemeris = row.gmRef || null;

  if (scaled(row.radius) !== null) {
    result.meanRadiusM = scaled(row.radius, 3);
    result.radiusSigmaM = scaled(row.radiusSigma, 3);
    const index = /^\d+$/.test(row.radiusRef) ? Number(row.radiusRef) : null;
    result.radiusReferenceIndex = index;
    result.radiusReference = index ? source.radiusReferences[index - 1] : null;
  } else {
    gaps.push({ field: 'meanRadiusM', reason: `JPL mean radius cell is "${row.radius}".` });
  }

  if (scaled(row.density) !== null) {
    result.meanDensityKgM3 = scaled(row.density, 3);
    result.densitySigmaKgM3 = scaled(row.densitySigma, 3);
    result.densityDerivedFromGmAndRadius = row.densityRef === '*';
  }
  return { result, gaps };
}

export function buildCatalog(options = {}) {
  const paths = { ...DEFAULTS, ...options };
  const sources = JSON.parse(readFileSync(join(HERE, 'sources.json'), 'utf8'));
  const pages = Object.fromEntries(
    sources.pages.map((page) => {
      const bytes = readFileSync(join(paths.raw, page.file));
      const hash = sha256(bytes);
      if (page.sha256 && hash !== page.sha256) {
        throw new Error(`${page.file}: sha256 ${hash} does not match pinned ${page.sha256}; refetch and re-pin together`);
      }
      return [page.key, { ...page, bytes: bytes.length, sha256: hash, html: bytes.toString('utf8') }];
    }),
  );
  const elements = parseElements(pages.elements.html);
  const phys = parsePhysical(pages.physical.html);

  const solarBytes = readFileSync(paths.solar);
  const pack = JSON.parse(solarBytes.toString('utf8'));
  const { nonInertialCount, moons } = solarMoons(pack);

  let identities = null;
  let identitiesBytes = null;
  try {
    identitiesBytes = readFileSync(paths.identities);
    identities = JSON.parse(identitiesBytes.toString('utf8'));
  } catch {
    identities = null;
  }
  const identityById = new Map((identities?.bodies ?? []).map((body) => [body.id, body]));

  const elementRows = new Map();
  for (const row of elements.rows) {
    const list = elementRows.get(row.code) ?? [];
    list.push(row);
    elementRows.set(row.code, list);
  }
  const physicalRows = new Map();
  for (const row of phys.rows) {
    const list = physicalRows.get(row.code) ?? [];
    list.push(row);
    physicalRows.set(row.code, list);
  }

  const usedElementRows = new Set();
  const usedPhysicalRows = new Set();
  const conflicts = [];
  const nameDisagreements = [];

  const records = moons.map((moon) => {
    const record = {
      id: moon.id,
      naif: moon.naif,
      parentId: moon.parentId,
      name: moon.name,
      sourceUrl: null,
    };
    const gaps = [];
    const identity = identityById.get(moon.id);
    if (identity) {
      record.solarIdentity = {
        discoveryId: identity.discoveryId ?? null,
        identityStatus: identity.identityStatus ?? null,
        spkSolutions: identity.sourceEphemerides ?? [],
      };
    }
    if (moon.frame.radiusM !== undefined) {
      record.solarFrame = {
        radiusM: moon.frame.radiusM,
        radiusStatus: moon.frame.radiusStatus,
        radiusClaims: (moon.frame.claims ?? []).filter((claim) => claim.startsWith('radius-')),
      };
    }

    const planet = Object.entries(PLANET_PARENTS).find(([, id]) => id === moon.parentId)?.[0] ?? null;
    if (moon.naif === null) {
      gaps.push({
        field: 'meanElements',
        reason: 'Solar gives no NAIF ID; JPL satellite tables are keyed by NAIF code, so no match is attempted by name.',
      });
      gaps.push({ field: 'meanRadiusM', reason: 'No NAIF ID to match the JPL physical parameter table.' });
      gaps.push({ field: 'gmM3S2', reason: 'No NAIF ID to match the JPL physical parameter table.' });
    } else if (!planet) {
      const scope = `JPL SSD satellite mean-element and physical-parameter tables cover satellites of the planets and Pluto only; parent "${moon.parentId}" (${moon.parentType}) is outside that scope.`;
      gaps.push({ field: 'meanElements', reason: scope });
      gaps.push({ field: 'meanRadiusM', reason: scope });
      gaps.push({ field: 'gmM3S2', reason: scope });
    } else {
      record.checkedSources = [pages.elements.url, pages.physical.url];
      const code = String(moon.naif);
      const candidates = elementRows.get(code) ?? [];
      const matched = candidates.filter((row) => row.planet === planet);
      for (const row of candidates.filter((row) => row.planet !== planet)) {
        conflicts.push({ table: 'elements', id: moon.id, naif: moon.naif, solarParent: moon.parentId, jplPlanet: row.planet, jplRow: Number(row.row) });
      }
      if (matched.length === 1) {
        record.meanElements = meanElements(matched[0], elements);
        record.sourceUrl = pages.elements.url;
        usedElementRows.add(matched[0].row);
      } else if (matched.length > 1) {
        record.meanElementsCandidates = matched.map((row) => meanElements(row, elements));
        record.sourceUrl = pages.elements.url;
        matched.forEach((row) => usedElementRows.add(row.row));
        gaps.push({
          field: 'meanElements',
          reason: `JPL lists ${matched.length} rows for code ${code} (${matched.map((row) => `${row.ephemeris} ${row.frame} ${row.epoch}`).join('; ')}); both are kept as candidates and not adjudicated.`,
        });
      } else {
        gaps.push({
          field: 'meanElements',
          reason: `JPL mean-element table (retrieved ${sources.retrieved}) has no ${planet} row with code ${code}.`,
        });
      }
      for (const row of matched) {
        if (normalizeName(row.satellite) !== normalizeName(moon.name) && !moon.aliases.some((alias) => normalizeName(alias) === normalizeName(row.satellite))) {
          nameDisagreements.push({ id: moon.id, naif: moon.naif, solarName: moon.name, jplName: row.satellite, table: 'elements' });
        }
      }

      const physicalCandidates = (physicalRows.get(code) ?? []).filter((row) => row.planet === planet);
      for (const row of (physicalRows.get(code) ?? []).filter((row) => row.planet !== planet)) {
        conflicts.push({ table: 'physical', id: moon.id, naif: moon.naif, solarParent: moon.parentId, jplPlanet: row.planet });
      }
      if (physicalCandidates.length === 1) {
        const row = physicalCandidates[0];
        usedPhysicalRows.add(row.code);
        const { result, gaps: physicalGaps } = physical(row, phys);
        gaps.push(...physicalGaps);
        if (result.meanRadiusM !== undefined) {
          record.meanRadiusM = result.meanRadiusM;
          record.radiusSigmaM = result.radiusSigmaM;
        }
        if (result.gmM3S2 !== undefined) {
          record.gmM3S2 = result.gmM3S2;
          record.gmSigmaM3S2 = result.gmSigmaM3S2;
        }
        record.physical = { sourceUrl: pages.physical.url, ...result };
        record.sourceUrl ??= pages.physical.url;
        if (normalizeName(row.satellite) !== normalizeName(moon.name) && !moon.aliases.some((alias) => normalizeName(alias) === normalizeName(row.satellite))) {
          nameDisagreements.push({ id: moon.id, naif: moon.naif, solarName: moon.name, jplName: row.satellite, table: 'physical' });
        }
      } else if (physicalCandidates.length > 1) {
        throw new Error(`physical: ${physicalCandidates.length} rows for ${planet} ${code}`);
      } else {
        const reason = `JPL satellite physical parameter table (retrieved ${sources.retrieved}) lists no GM or mean radius for ${planet} code ${code}; no size is inferred from magnitude, albedo or SPK.`;
        gaps.push({ field: 'meanRadiusM', reason });
        gaps.push({ field: 'gmM3S2', reason });
      }
    }
    if (gaps.length) record.gaps = gaps;
    return record;
  });

  const sourceRowsWithoutSolarFrame = elements.rows
    .filter((row) => !usedElementRows.has(row.row))
    .map((row) => ({ table: 'elements', jplRow: Number(row.row), planet: row.planet, satellite: row.satellite, code: Number(row.code) }));
  const physicalRowsWithoutSolarFrame = phys.rows
    .filter((row) => !usedPhysicalRows.has(row.code))
    .map((row) => ({ table: 'physical', planet: row.planet, satellite: row.satellite, code: Number(row.code) }));

  const count = (predicate) => records.filter(predicate).length;
  const coverage = {
    solarNonInertialFrames: nonInertialCount,
    solarSatelliteFrames: records.length,
    withMeanElements: count((record) => record.meanElements),
    withAmbiguousMeanElements: count((record) => record.meanElementsCandidates),
    withMeanRadius: count((record) => record.meanRadiusM !== undefined),
    withGm: count((record) => record.gmM3S2 !== undefined),
    withGmUpperLimitOnly: count((record) => record.physical?.gmUpperLimitM3S2 !== undefined),
    withoutAnyJplValue: count((record) => !record.meanElements && !record.meanElementsCandidates && !record.physical),
    outsideJplTableScope: count((record) => record.gaps?.some((gap) => gap.reason.includes('outside that scope'))),
    withoutNaif: count((record) => record.naif === null),
    jplElementRows: elements.rows.length,
    jplElementRowsWithoutSolarFrame: sourceRowsWithoutSolarFrame.length,
    jplPhysicalRows: phys.rows.length,
    jplPhysicalRowsWithoutSolarFrame: physicalRowsWithoutSolarFrame.length,
    parentConflicts: conflicts.length,
    nameDisagreements: nameDisagreements.length,
  };

  const catalog = {
    format: 'orbcraft.solar.moon-elements/v1',
    sourceUrl: pages.elements.url,
    retrieved: sources.retrieved,
    contract:
      'External evidence index for Solar satellite frames. meanElements are JPL SSD mean orbital elements: a precessing ellipse fitted by least squares to a numerically integrated orbit, at the stated epoch and reference plane. They are not SPK ephemerides, not osculating states and not for ephemeris computation; fittedToEphemeris names the integration they summarise. meanRadiusM and gmM3S2 come only from the JPL satellite physical parameter table. Matching is by NAIF code and parent body; names are compared only as a cross-check. Missing values stay absent and are explained in gaps. sourceUrl names the table a record\'s values came from (mean elements first); checkedSources lists every JPL table consulted for the record, matched or not.',
    sources: sources.pages.map((page) => ({
      key: page.key,
      url: page.url,
      role: page.role,
      bytes: pages[page.key].bytes,
      sha256: pages[page.key].sha256,
    })),
    solarInput: {
      file: 'solar-clean/public/packs/solar.json',
      id: pack.id,
      version: pack.version,
      generatedAt: pack.generatedAt,
      sha256: sha256(solarBytes),
      identityFile: identities ? 'solar-clean/src/data/satelliteCatalog.json' : null,
      identitySha256: identitiesBytes ? sha256(identitiesBytes) : null,
      identityDiscoveryPageSha256: identities?.source?.discovery?.sha256 ?? null,
    },
    units: {
      semiMajorAxisM: 'm (published km × 1000)',
      angles: 'degrees',
      siderealPeriodDays: 'days',
      precessionPeriods: 'years as published; null where JPL shows "-"; negative values are as published',
      gmM3S2: 'm³/s² (published km³/s² × 1e9)',
      meanRadiusM: 'm (published km × 1000)',
      meanDensityKgM3: 'kg/m³ (published g/cm³ × 1000)',
      sigma: 'as published, converted to the same unit; confidence level is not stated by JPL',
      epochTdb: 'calendar date with fractional day in TDB, as published; epochJdTdb is the derived Julian date',
    },
    fieldDefinitions: {
      ascendingNodeDeg: 'Longitude of the ascending node measured from the node of the reference plane on the ICRF equator (JPL definition).',
      inclinationDeg: 'Inclination with respect to the reference plane.',
      laplacePole: 'Right ascension and declination of the Laplace-plane pole w.r.t. ICRF, and the angle between the planet equator and the Laplace plane; null when not tabulated.',
      fittedToEphemeris: 'Planetary satellite ephemeris ID used by JPL to derive the mean elements.',
    },
    jplWarning: elements.warning,
    referenceFrames: elements.frames,
    ephemerides: elements.ephemerides,
    elementReferences: elements.references,
    physicalNotes: phys.notes,
    radiusReferences: phys.radiusReferences,
    coverage,
    limitations: [
      'JPL SSD mean elements cover satellites of the planets and Pluto. Satellites of other dwarf planets and of asteroids/TNOs have no entry here even where Solar carries an SPK-backed identity.',
      'JPL physical parameters list GM and mean radius for a small set of satellites. Every other satellite keeps meanRadiusM and gmM3S2 absent; no radius is derived from magnitude, albedo or assumed density.',
      'solarFrame.radiusM is Solar’s own value (for example a PCK volume-equivalent sphere) and is reported for comparison only; it is not JPL evidence.',
      'Mean elements are not adjudicated when JPL lists more than one row for a code; see meanElementsCandidates.',
      'Snapshots are pinned by SHA-256; JPL pages change without versioning, so a rebuild against new bytes is a new snapshot.',
      'Numbers are JPL facts with their cited references. Papers and NASA media keep their own rights; this index reproduces numeric values and citations only.',
    ],
    parentConflicts: conflicts,
    nameDisagreements,
    sourceRowsWithoutSolarFrame: [...sourceRowsWithoutSolarFrame, ...physicalRowsWithoutSolarFrame],
    records,
  };
  return { catalog, paths };
}

export function serialize(catalog) {
  return `${JSON.stringify(catalog, null, 2)}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => {
    const at = args.indexOf(name);
    return at >= 0 ? resolve(process.cwd(), args[at + 1]) : undefined;
  };
  const overrides = Object.fromEntries(
    ['solar', 'identities', 'raw', 'out', 'report'].map((key) => [key, option(`--${key}`)]).filter(([, value]) => value),
  );
  const { catalog, paths } = buildCatalog(overrides);
  mkdirSync(dirname(paths.out), { recursive: true });
  writeFileSync(paths.out, serialize(catalog));
  mkdirSync(dirname(paths.report), { recursive: true });
  writeFileSync(
    paths.report,
    `${JSON.stringify(
      {
        builtAt: new Date().toISOString(),
        out: relative(ROOT, paths.out),
        coverage: catalog.coverage,
        parentConflicts: catalog.parentConflicts,
        nameDisagreements: catalog.nameDisagreements,
        sourceRowsWithoutSolarFrame: catalog.sourceRowsWithoutSolarFrame,
      },
      null,
      2,
    )}\n`,
  );
  console.log(JSON.stringify(catalog.coverage, null, 2));
}
