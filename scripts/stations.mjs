// -----------------------------------------------------------------------------
// Regenerates src/stations.json (number, name, latitude, longitude) from the
// INSPIRE dataset "climatological station network" of SHMU (CC BY 4.0, see
// THIRD_PARTY_NOTICES.md). By hand only, when SHMU adds a station; nothing
// else of the dataset (contacts...) is kept. Run: node scripts/stations.mjs
// -----------------------------------------------------------------------------

import { writeFileSync } from 'node:fs';

const LAYER = 'ef-swn-cs';
const URL_WFS = `https://geo.shmu.sk/geoserver/${LAYER}/ows?service=wfs&version=2.0.0&request=GetFeature&typeNames=${LAYER}:EnvironmentalMonitoringFacility&outputFormat=application/json&srsName=EPSG:4326`;

const response = await fetch(URL_WFS, { signal: AbortSignal.timeout(60_000), redirect: 'error' });
if (!response.ok) {
  throw new Error(`HTTP ${response.status}`);
}
const round = (v) => Math.round(v * 1e4) / 1e4;
const stations = [];
for (const { geometry, properties } of (await response.json()).features) {
  const id = /\/SK(11[0-9]{3})\b/.exec(properties.inspireId.localId)?.[1];
  const [lon, lat] = geometry.coordinates;
  if (!id || !(lat > 47 && lat < 50 && lon > 16 && lon < 23)) {
    throw new Error(`Unexpected station: ${properties.name}`);
  }
  stations.push([id, properties.name.replace(/\s+/g, ' ').trim(), round(lat), round(lon)]);
}
stations.sort((a, b) => (a[0] < b[0] ? -1 : 1));
if (stations.length < 90 || new Set(stations.map(([id]) => id)).size !== stations.length) {
  throw new Error(`Unexpected list: ${stations.length} stations`);
}
const lines = stations.map((s) => `  ${JSON.stringify(s).replaceAll(',', ', ')}`);
writeFileSync(new URL('../src/stations.json', import.meta.url), `[\n${lines.join(',\n')}\n]\n`);
console.log(`${stations.length} stations`);
