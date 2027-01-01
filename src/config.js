// -----------------------------------------------------------------------------
// The configuration the user fills (manifest `config_schema`), normalized so
// the rest of the code never deals with strings or `undefined`; and the
// stations known to the integration (src/stations.json, from SHMU).
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { MAX_POLL_MINUTES, MAX_STATIONS, MIN_POLL_MINUTES } from './constants.js';

// Defaults: they MUST match the `default` values of the manifest
// (test/manifest.test.js checks it).
export const DEFAULT_CONFIG = {
  stations: '',
  poll_interval: 10,
};

/** Every known station, by number: `{ id, name, latitude, longitude }`. */
export const CATALOGUE = new Map(
  JSON.parse(readFileSync(new URL('./stations.json', import.meta.url), 'utf8')).map(
    ([id, name, latitude, longitude]) => [id, { id, name, latitude, longitude }],
  ),
);

/**
 * A SHMU station number: 11 followed by three digits. A number absent from
 * the bundled list is accepted (a station may be added by SHMU).
 */
export const isStationId = (value) => typeof value === 'string' && /^11[0-9]{3}$/.test(value);

/** "Košice - letisko" -> "kosice letisko": lower case, no accents, words only. */
export function searchable(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The stations whose number or name hold every word of the query. */
export function searchStations(query, list = [...CATALOGUE.values()]) {
  const words = searchable(query).split(' ').filter(Boolean);
  if (words.length === 0) {
    return [];
  }
  return list.filter((s) => {
    const haystack = searchable(`${s.id} ${s.name}`);
    return words.every((w) => haystack.includes(w));
  });
}

/** The one station a name means: an exact name, else the only match, else null. */
export function stationNamed(name) {
  const exact = [...CATALOGUE.values()].filter((s) => searchable(s.name) === searchable(name));
  const matches = exact.length > 0 ? exact : searchStations(name);
  return matches.length === 1 ? matches[0].id : null;
}

/**
 * "11816, 11968; Poprad" -> the station numbers, and the entries that are
 * neither a SHMU number nor the name of one station. Separated by `,`, `;`
 * or a line break; an entry made only of numbers separated by spaces is
 * several numbers.
 */
export function parseStations(text) {
  const ids = [];
  const unresolved = [];
  for (const entry of String(text ?? '')
    .slice(0, 5_000)
    .split(/[,;\n]+/)
    .flatMap((part) => (/^[\s0-9]+$/.test(part) ? part.trim().split(/\s+/) : [part]))) {
    const value = entry.trim().slice(0, 60);
    if (!value) {
      continue;
    }
    const id = isStationId(value) ? value : /^[0-9]+$/.test(value) ? null : stationNamed(value);
    const [list, item] = id ? [ids, id] : [unresolved, value];
    if (!list.includes(item)) {
      list.push(item);
    }
  }
  return {
    ids: ids.slice(0, MAX_STATIONS),
    dropped: Math.max(0, ids.length - MAX_STATIONS),
    unresolved: unresolved.slice(0, MAX_STATIONS),
  };
}

export function normalizeConfig(raw = {}) {
  const value = raw?.poll_interval;
  const n = value === '' || value === null || value === undefined ? NaN : Number(value);
  const pollMinutes = Number.isFinite(n)
    ? Math.min(MAX_POLL_MINUTES, Math.max(MIN_POLL_MINUTES, Math.round(n)))
    : DEFAULT_CONFIG.poll_interval;
  return { ...parseStations(raw?.stations ?? DEFAULT_CONFIG.stations), pollMinutes };
}

/** The distance between two points, in kilometres (haversine). */
export function distanceKm(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The `count` stations of `list` nearest to a point: `{ station, km }`. */
export function nearestStations(point, count, list = [...CATALOGUE.values()]) {
  return list
    .map((station) => ({ station, km: distanceKm(point, station) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, count);
}
