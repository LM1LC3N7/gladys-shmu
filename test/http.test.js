// -----------------------------------------------------------------------------
// The two requests against a real local HTTP server (gladys-testkit): the day
// folders and the newest file (midnight, summer time), headers, statuses,
// Retry-After, bounded bodies, a server that never answers.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SourceError,
  dayFolders,
  fetchNewest,
  getText,
  newestFile,
  retryAfterMs,
} from '../src/http.js';
import { MAX_BODY, MAX_LISTING, PAUSE_MAX, USER_AGENT } from '../src/constants.js';
import { blackhole, httpServer, reply } from './kit/index.mjs';
import { T0, defaultFile, html, listing } from './helpers/fixtures.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const page = (files) => reply(200, listing(files), { 'content-type': 'text/html' });
const NAME = 'aws1min - 2027-01-15 11-00-00.json';

async function server(t, routes) {
  const srv = await httpServer({ routes });
  t.after(() => srv.close());
  return srv;
}
const newest = (srv, options = {}) =>
  fetchNewest({ baseUrl: `${srv.url}/`, wallNow: () => T0, ...options });
const fails = (promise, kind) =>
  assert.rejects(promise, (err) => err instanceof SourceError && err.kind === kind);
/** A fake fetch answering from `routes(path)`; the paths asked in `asked`. */
const scripted = (routes, asked = []) => ({
  baseUrl: 'https://opendata.shmu.sk/d/',
  fetchImpl: async (url) => {
    const path = url.slice('https://opendata.shmu.sk/d/'.length);
    asked.push(path);
    return routes(path) ?? html('not found', 404);
  },
});

test('the listing, then the newest file; the same version is not downloaded again', async (t) => {
  const srv = await server(t, {
    '/20270115/': page([
      ['aws1min - 2027-01-15 10-55-00.json', '2027-01-15 09:55'],
      [NAME, '2027-01-15 09:59'],
    ]),
    [`/20270115/${encodeURIComponent(NAME)}`]: defaultFile(),
  });
  const { key, body } = await newest(srv);
  assert.equal(key, `${NAME}|2027-01-15 09:59`);
  assert.equal(body.data.length, 15);
  assert.equal(srv.requests.length, 2);
  for (const request of srv.requests) {
    assert.equal(request.headers['user-agent'], USER_AGENT);
  }
  assert.equal(USER_AGENT, `${pkg.name}/${pkg.version} (+https://github.com/LM1LC3N7/${pkg.name})`);
  assert.deepEqual(await newest(srv, { lastKey: key }), { key, body: undefined });
  assert.equal(srv.requests.length, 3, 'the listing only');
});

test('the day folders follow the day in Slovakia, winter and summer, across the changes', () => {
  const at = (iso) => dayFolders(Date.parse(iso));
  assert.deepEqual(at('2027-01-15T22:59:00Z'), ['20270115', '20270114']);
  assert.deepEqual(at('2027-01-15T23:00:00Z'), ['20270116', '20270115']);
  assert.deepEqual(at('2027-07-15T21:59:00Z'), ['20270715', '20270714']);
  assert.deepEqual(at('2027-07-15T22:00:00Z'), ['20270716', '20270715']);
  assert.deepEqual(at('2026-12-31T23:30:00Z'), ['20270101', '20261231']);
  // The days of 23 and 25 hours, and the day after each.
  assert.deepEqual(at('2027-03-28T00:30:00Z'), ['20270328', '20270327']);
  assert.deepEqual(at('2027-03-28T22:30:00Z'), ['20270329', '20270328']);
  assert.deepEqual(at('2027-10-31T22:30:00Z'), ['20271031', '20271030']);
  assert.deepEqual(at('2027-10-31T23:30:00Z'), ['20271101', '20271031']);
  assert.deepEqual(at('2028-03-01T10:00:00Z'), ['20280301', '20280229']);
});

test('just after midnight: no folder, or an empty one, for the new day: the day before', async () => {
  const last = 'aws1min - 2027-01-15 23-55-00.json';
  for (const today of [() => undefined, () => html(listing([], '20270116'))]) {
    const asked = [];
    const source = scripted((path) => {
      if (path === '20270116/?C=M;O=D') return today();
      if (path === '20270115/?C=M;O=D') return html(listing([[last, '2027-01-15 22:54']]));
      return path.startsWith('20270115/aws1min') ? Response.json(defaultFile()) : undefined;
    }, asked);
    const { key } = await fetchNewest({
      ...source,
      wallNow: () => Date.parse('2027-01-15T23:01:00Z'),
    });
    assert.equal(key, `${last}|2027-01-15 22:54`);
    assert.equal(asked.length, 3);
  }
});

test('no file for today nor yesterday: an error, after two listings', async () => {
  const asked = [];
  await fails(fetchNewest({ ...scripted(() => undefined, asked), wallNow: () => T0 }), 'missing');
  assert.equal(asked.length, 2);
  // Another failure of the first listing is not "no folder": no second request.
  asked.length = 0;
  await fails(
    fetchNewest({ ...scripted(() => html('', 503), asked), wallNow: () => T0 }),
    'server',
  );
  assert.equal(asked.length, 1);
  asked.length = 0;
  const maintenance = () => html('<html>maintenance</html>');
  await fails(fetchNewest({ ...scripted(maintenance, asked), wallNow: () => T0 }), 'answer');
  assert.equal(asked.length, 1, 'nor is a page that is not a listing');
});

test('the night summer time ends: the newest file by its date, not by its name', () => {
  // 02:55 CEST was written an hour before the second 02:00 (CET).
  const files = [
    ['aws1min - 2027-10-31 02-55-00.json', '2027-10-31 00:54'],
    ['aws1min - 2027-10-31 02-00-00.json', '2027-10-31 01:00'],
    ['aws1min - 2027-10-31 01-55-00.json', '2027-10-30 23:54'],
  ];
  for (const order of [files, [...files].reverse()]) {
    assert.equal(newestFile(listing(order)).name, 'aws1min - 2027-10-31 02-00-00.json');
  }
  // The same name written again is another version of the file.
  const again = newestFile(listing([['aws1min - 2027-10-31 02-00-00.json', '2027-10-31 01:01']]));
  assert.notEqual(again.modified, '2027-10-31 01:00');
});

test('the listing: odd names never followed, an empty file skipped, not a listing refused', () => {
  const odd = [
    ['https://example.org/aws1min - 2027-01-15 11-05-00.json', '2027-01-15 10:05'],
    ['../aws1min - 2027-01-15 11-05-00.json', '2027-01-15 10:05'],
    ['aws1min - 2027-01-15 11-05-00.json.part', '2027-01-15 10:05'],
    ['aws1min - 2027-01-15 11-05-00.json', '2027-01-15 10:05', '0'],
  ];
  assert.equal(newestFile(listing([...odd, [NAME, '2027-01-15 09:59']])).name, NAME);
  assert.equal(newestFile(listing(odd)), null);
  assert.throws(() => newestFile('<html><title>Maintenance</title></html>'), /not a listing/);
  assert.throws(() => newestFile(''), /not a listing/);
  // A hostile page stays cheap.
  const started = performance.now();
  newestFile(listing([]) + '<td><a href="'.repeat(70_000) + '2027-01-15 10:05'.repeat(20_000));
  assert.ok(performance.now() - started < 2_000);
});

test('statuses: 429 with Retry-After, 5xx, 403, 404, 400, a redirect', async (t) => {
  const srv = await server(t, {
    '/limited': reply(429, 'slow down', { 'retry-after': '120' }),
    '/down': reply(503, '<html>down</html>', { 'content-type': 'text/html' }),
    '/blocked': reply(403, { detail: 'blocked' }),
    '/gone': reply(404, 'nothing'),
    '/bad': reply(400, 'bad'),
    '/moved': reply(302, '', { location: '/elsewhere' }),
    '/elsewhere': reply(200, 'fine'),
    '/big-error': reply(500, 'e'.repeat(2 * MAX_BODY)),
  });
  const at = (path) => getText(`${srv.url}${path}`, { accept: '*/*', maxBytes: 1000 });
  await assert.rejects(at('/limited'), (e) => e.kind === 'limited' && e.retryAfterMs === 120_000);
  await fails(at('/down'), 'server');
  await fails(at('/blocked'), 'refused');
  await fails(at('/gone'), 'missing');
  await fails(at('/bad'), 'http');
  await fails(at('/moved'), 'network');
  await fails(at('/big-error'), 'server');
});

test('a cut file, or a page instead of it, is an unreadable answer', async () => {
  for (const text of ['{"data":[{"ind_kli":118', '<html>maintenance</html>', '']) {
    const source = scripted((path) =>
      path.endsWith('O=D') ? html(listing([[NAME, '2027-01-15 09:59']])) : new Response(text),
    );
    await fails(fetchNewest({ ...source, wallNow: () => T0 }), 'answer');
  }
});

test('a body over the bound is cut, announced or not, listing and file', async (t) => {
  const srv = await server(t, {
    '/20270115/': page([[NAME, '2027-01-15 09:59']]),
    [`/20270115/${encodeURIComponent(NAME)}`]: () =>
      reply(200, 'x'.repeat(MAX_BODY + 1), { 'transfer-encoding': 'chunked' }),
  });
  await assert.rejects(newest(srv), /answer too large/);
  const big = await server(t, { '/20270115/': reply(200, 'x'.repeat(MAX_LISTING + 1)) });
  await assert.rejects(newest(big), /answer too large/);
  let read = false;
  const fetchImpl = async () => ({
    status: 200,
    headers: new Headers({ 'content-length': '1001' }),
    body: {
      getReader: () => ({
        read: async () => {
          read = true;
          return { done: true };
        },
      }),
      cancel: async () => {},
    },
  });
  await assert.rejects(getText('http://x/', { fetchImpl, maxBytes: 1000 }), /too large/);
  assert.equal(read, false, 'refused before it is read');
});

test('a server that never answers: a network error at the timeout, never a hang', async (t) => {
  const hole = await blackhole();
  t.after(() => hole.close());
  await fails(
    getText(`http://127.0.0.1:${hole.port}/`, { maxBytes: 1000, timeout: 300 }),
    'network',
  );
});

test('Retry-After: seconds, an HTTP date against the Date header, capped to 6 hours', () => {
  assert.equal(retryAfterMs('60', undefined, T0), 60_000);
  assert.equal(retryAfterMs('', undefined, T0), undefined);
  assert.equal(retryAfterMs('soon', undefined, T0), undefined);
  assert.equal(retryAfterMs('999999', undefined, T0), PAUSE_MAX);
  const date = new Date(T0).toUTCString();
  const later = new Date(T0 + 600_000).toUTCString();
  // The server clock is an hour behind ours: its own Date header is the reference.
  assert.equal(retryAfterMs(later, date, T0 + 3_600_000), 600_000);
  assert.equal(retryAfterMs(later, undefined, T0), 600_000);
});
