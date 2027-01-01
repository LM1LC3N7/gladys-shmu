// -----------------------------------------------------------------------------
// The manifest is the contract with Gladys and the store: these tests tie it
// to the code. They also guard the texts (UTF-8 without BOM, mojibake or
// control bytes, no claim of an encryption), the versions (agreeing, never
// written in the code or a test), the attribution of SHMU (CC BY 4.0) and
// the notices.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { DEFAULT_CONFIG } from '../src/config.js';
import {
  ACTIONS,
  FRESH_FAST,
  MAX_POLL_MINUTES,
  MAX_STATIONS,
  MIN_POLL_MINUTES,
  USER_AGENT,
} from '../src/constants.js';
import { ATTRIBUTION } from '../src/i18n.js';
import { FEATURE_DEFS, deviceOf } from '../src/model.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const manifest = JSON.parse(read('gladys-assistant-integration.json'));
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
const index = read('index.js');

const SKIP = new Set(['node_modules', '.git']);
const TEXT = /\.(js|mjs|json|md|yml|yaml)$|^(Dockerfile|LICENSE|\.\w+ignore)$/;
function textFiles(dir = ROOT) {
  const files = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...textFiles(path));
    else if (TEXT.test(name)) files.push(path);
  }
  return files;
}

function* texts(node, path = '') {
  if (Array.isArray(node)) {
    for (const [i, item] of node.entries()) yield* texts(item, `${path}[${i}]`);
  } else if (node && typeof node === 'object') {
    if ('en' in node || 'fr' in node) {
      yield [path, node];
      return;
    }
    for (const [key, value] of Object.entries(node)) yield* texts(value, `${path}.${key}`);
  }
}

// Built from strings: the characters stay out of the source.
const c = (...codes) => String.fromCharCode(...codes);
const MOJIBAKE = new RegExp(
  `${c(0xc3)}[${c(0x80)}-${c(0xbf)}]|${c(0xe2, 0x20ac)}|${c(0xc2)}[${c(0xa0)}-${c(0xbf)}]|${c(0xfffd)}`,
);
const CONTROL = [...Array(32).keys(), 127].filter((code) => ![9, 10, 13].includes(code));

test('every text file is UTF-8 without BOM, mojibake nor control bytes', () => {
  const files = textFiles();
  assert.ok(files.length > 20);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const file of files) {
    const name = relative(ROOT, file);
    const bytes = readFileSync(file);
    const text = decoder.decode(bytes);
    assert.ok(!(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf), `${name}: BOM`);
    assert.doesNotMatch(text, MOJIBAKE, `${name}: mojibake`);
    assert.ok(![...text].some((c) => CONTROL.includes(c.charCodeAt(0))), `${name}: control byte`);
  }
  assert.match(read('docs/fr.md'), /é/);
  assert.match(manifest.config_schema[0].description.fr, /température/);
});

test('no text claims an encryption', () => {
  for (const file of textFiles()) {
    const name = relative(ROOT, file);
    if (name === 'LICENSE' || name.startsWith('test/')) continue;
    assert.doesNotMatch(read(name), /\bchiffr(é|e(ment|r)\b)|\bencrypt|\bcrypté/i, name);
  }
});

test('the four versions agree, as semver, and are read rather than written', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.version, pkg.version);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(manifest.docker_image, `ghcr.io/lm1lc3n7/${pkg.name}:${pkg.version}`);
  assert.equal(USER_AGENT, `${pkg.name}/${pkg.version} (+https://github.com/LM1LC3N7/${pkg.name})`);
  for (const file of textFiles(join(ROOT, 'src'))) {
    assert.ok(!readFileSync(file, 'utf8').includes(`'${pkg.version}'`), relative(ROOT, file));
  }
  assert.match(pkg.scripts.test, /--test-timeout=/);
});

test('the store basics', () => {
  assert.equal(manifest.manifest_version, 1);
  assert.equal(manifest.type, 'device');
  assert.match(manifest.gladys_version, /^>=5\.3\.\d+$/);
  assert.deepEqual(manifest.categories, ['environment']);
  assert.deepEqual(manifest.countries, ['SK']);
  assert.equal(manifest.keywords, undefined);
  assert.ok(manifest.name.length <= 30, manifest.name);
  for (const lang of ['en', 'fr']) {
    const length = manifest.description[lang].length;
    assert.ok(length >= 10 && length <= 100, `description.${lang}: ${length} characters`);
    assert.ok(read(`docs/${lang}.md`).length >= 300);
  }
  assert.equal(manifest.location, true, 'getHouses() needs it');
  assert.match(manifest.description.en, /Unofficial/);
  assert.match(manifest.description.fr, /non officiel/i);
  assert.match(read('docs/en.md'), /never been tested/i);
  assert.match(read('docs/fr.md'), /jamais\sété\stesté/i);
  for (const section of manifest.config_schema.filter((f) => f.type === 'section')) {
    assert.ok(!(section.key in DEFAULT_CONFIG));
    for (const lang of ['en', 'fr']) {
      assert.ok(section.description[lang].length <= 1000, `${section.key}.${lang} too long`);
    }
    for (const link of section.links ?? []) assert.match(link.url, /^https:\/\//);
  }
});

test('the attribution (CC BY 4.0) and what the user must know, everywhere the data is', () => {
  const intro = manifest.config_schema[0].description;
  const sources = [
    [intro.en, intro.fr],
    [ATTRIBUTION.en, ATTRIBUTION.fr],
    [read('docs/en.md'), read('docs/fr.md')],
    [read('README.md'), undefined],
    [read('THIRD_PARTY_NOTICES.md'), undefined],
  ];
  for (const [en, fr] of sources) {
    assert.match(en, /Slovak\s+Hydrometeorological\s+Institute/);
    assert.match(en, /quality\s+control/);
    for (const text of [en, fr ?? en]) {
      assert.match(text, /SHMÚ/);
      assert.match(text, /opendata\.shmu\.sk/);
      assert.match(text, /CC BY 4\.0/);
    }
    assert.match(fr ?? 'hydrométéorologique slovaque', /hydrométéorologique\s+slovaque/);
  }
  // Not a warning system: said first. The IP address kept 30 days: said too.
  assert.match(intro.en, /^Not a warning system/);
  assert.match(intro.fr, /^Pas un système d'alerte/);
  for (const text of [intro.en, intro.fr, read('docs/en.md'), read('docs/fr.md')]) {
    assert.match(text, /30\s+(days|jours)/);
  }
  // The mark notice, in the four documents.
  for (const doc of ['README.md', 'docs/en.md', 'THIRD_PARTY_NOTICES.md']) {
    assert.match(read(doc), /mark\s+of\s+its\s+holder/, doc);
    assert.match(read(doc), /neither\s+affiliated\s+with\s+nor\s+endorsed/, doc);
  }
  assert.match(read('docs/fr.md'), /marque\s+de\s+son\s+titulaire/);
});

test('the docs: every feature, every limit as the code has it', () => {
  for (const lang of ['en', 'fr']) {
    const doc = read(`docs/${lang}.md`);
    for (const { name } of FEATURE_DEFS.values()) {
      assert.ok(doc.includes(`| ${name} `), `docs/${lang}.md: ${name}`);
    }
    assert.ok(doc.includes(`${FRESH_FAST / 60_000} min`));
    assert.match(doc, new RegExp(`\\b${MAX_STATIONS}\\b`));
  }
});

test('the license and the notices ship with the image, without any name in LICENSE', () => {
  const license = read('LICENSE');
  assert.match(license, /Apache License/);
  assert.match(license, /Copyright \[yyyy\] \[name of copyright owner\]/);
  assert.doesNotMatch(license, /Louis|lmilcent|LM1LC3N7/i);
  assert.equal(pkg.license, 'Apache-2.0');
  const notices = read('THIRD_PARTY_NOTICES.md');
  assert.match(notices, /CC BY 4\.0/);
  assert.match(notices, /gladys-testkit/);
  const dockerfile = read('Dockerfile');
  assert.match(dockerfile, /COPY .*LICENSE/);
  assert.match(dockerfile, /COPY .*THIRD_PARTY_NOTICES\.md/);
});

test('every text is bilingual', () => {
  for (const [path, text] of texts(manifest)) {
    assert.ok(text.en?.trim() && text.fr?.trim(), `${path} needs en and fr`);
  }
});

test('the configuration matches the code; no secret, no gladys_ key', () => {
  const fields = Object.fromEntries(manifest.config_schema.map((f) => [f.key, f]));
  for (const [key, value] of Object.entries(DEFAULT_CONFIG)) {
    assert.equal(fields[key]?.default, value, key);
  }
  for (const field of manifest.config_schema) {
    assert.ok(!field.key.startsWith('gladys_'), field.key);
    assert.notEqual(field.type, 'secret');
    if (field.default !== undefined) assert.equal(DEFAULT_CONFIG[field.key], field.default);
  }
  assert.equal(fields.poll_interval.min, MIN_POLL_MINUTES);
  assert.equal(fields.poll_interval.max, MAX_POLL_MINUTES);
});

test('the keys of the manifest are the keys of the code', () => {
  assert.deepEqual(manifest.actions.map((a) => a.key).sort(), Object.values(ACTIONS).sort());
  assert.ok(index.includes('onAction(ACTIONS.TEST'));
  assert.ok(index.includes('onAction(ACTIONS.SEARCH'));
  for (const action of manifest.actions) assert.ok(action.timeout_seconds <= 120);
  assert.equal(manifest.scene_triggers, undefined);
  assert.equal(manifest.scene_actions, undefined);
  assert.equal(manifest.widgets, undefined);
});

// DEVICE_FEATURE_UNITS_BY_CATEGORY of server/utils/constants.js (Gladys core),
// for the categories this integration uses; `text` and `rain-sensor` have no unit.
const CORE_UNITS = {
  'temperature-sensor': ['celsius', 'fahrenheit', 'kelvin'],
  'humidity-sensor': ['percent'],
  'soil-moisture-sensor': ['percent'],
  'pressure-sensor': ['pascal', 'hPa', 'kPa', 'bar', 'psi', 'milli-bar'],
  'speed-sensor': ['meter-per-second', 'kilometer-per-hour'],
  'precipitation-sensor': ['millimeter-per-hour', 'millimeter-per-day', 'millivolt'],
  'distance-sensor': ['mm', 'cm', 'm', 'km', 'inch', 'feet', 'mile'],
  // Not listed by the core: `degree`, as the other published wind sensors.
  'angle-sensor': ['degree'],
  'rain-sensor': [],
  text: [],
};

test('every feature: a unit the core lists, read-only, never a switch, every NOT NULL field', () => {
  const gladys = createFakeGladys({ selector: 'shmu' });
  const device = deviceOf(gladys, '11816', new Set(FEATURE_DEFS.keys()));
  assert.equal(device.features.length, FEATURE_DEFS.size);
  for (const feature of device.features) {
    const allowed = CORE_UNITS[feature.category];
    assert.ok(allowed, `${feature.category} is not checked`);
    if (allowed.length === 0) assert.equal(feature.unit, undefined);
    else assert.ok(allowed.includes(feature.unit), `${feature.external_id}: ${feature.unit}`);
    assert.notEqual(feature.category, 'switch');
    assert.equal(feature.read_only, true);
    for (const key of ['name', 'min', 'max', 'read_only', 'has_feedback']) {
      assert.notEqual(feature[key], undefined, `${feature.external_id}.${key}`);
    }
    assert.equal(feature.supported_options, undefined);
  }
});

test('the core rules on supported_options (none published here)', () => {
  const require = createRequire(import.meta.url);
  let normalize = null;
  try {
    normalize = require(
      join(process.env.HOME ?? '', 'code/Gladys/server/utils/normalizeSupportedOptions.js'),
    );
  } catch {
    // The core clone is not there (CI).
  }
  const gladys = createFakeGladys({ selector: 'shmu' });
  const device = deviceOf(gladys, '11816', new Set(FEATURE_DEFS.keys()));
  for (const feature of device.features) {
    const options = feature.supported_options;
    if (options === undefined) continue;
    for (const option of options) {
      assert.deepEqual(Object.keys(option).sort(), ['label', 'value']);
      assert.equal(typeof option.label, 'string');
      assert.equal(option.label, option.label.trim());
    }
    normalize?.normalizeSupportedOptions?.(options, feature);
  }
});
