// -----------------------------------------------------------------------------
// A synthetic SHMU server (no real answer is redistributed): the listing page
// of a day and its files, a fake fetch that records every call and fails
// loudly on an unexpected one, and the app on a virtual clock and the SDK's
// fake Gladys. No test touches the network nor /data.
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { ShmuApp } from '../../src/app.js';
import { memoryStore } from '../../src/store.js';
import { testClock } from '../kit/index.mjs';

/** 2027-01-15 10:00 UTC (11:00 in Slovakia). */
export const T0 = Date.parse('2027-01-15T10:00:00Z');
export const MIN = 60_000;
export const BASE = 'https://opendata.shmu.sk/meteorology/climate/now/data/';

/** "2027-01-15T09:55:00", as the source writes it: UTC, without an offset. */
export const minuta = (ms) => new Date(ms).toISOString().slice(0, 19);

/** One record: every field of the source, null unless given. */
export function record(id, at, values = {}) {
  return {
    ind_kli: id,
    minuta: typeof at === 'string' ? at : minuta(at),
    t: null,
    tprz: null,
    t_pod5: null,
    t_pod10: null,
    t_pod20: null,
    t_pod50: null,
    t_pod100: null,
    tlak: null,
    vie_min_rych: null,
    vie_max_rych: null,
    vie_pr_rych: null,
    vie_vp_rych: null,
    vie_pr_smer: null,
    vie_vp_smer: null,
    vlh_rel: null,
    zglo: null,
    zra_trv: null,
    zra_uhrn: null,
    sln_trv: null,
    dohl: null,
    stav_poc: null,
    sneh_pokr: null,
    vlh_pod10: null,
    vlh_pod20: null,
    vlh_pod50: null,
    el_vod_pod10: null,
    zgama: null,
    ...values,
  };
}

/** The values of an ordinary station. */
export const ORDINARY = {
  t: -3.4,
  vlh_rel: 81.5,
  vie_pr_rych: 2.5,
  vie_max_rych: 4.1,
  vie_vp_smer: 271.3,
  vie_pr_smer: 90,
  zra_trv: 0,
  zra_uhrn: 0,
};

/** Five minutes of a station, the last one at `end`. */
export const minutes = (id, end, values = ORDINARY) =>
  [4, 3, 2, 1, 0].map((i) =>
    record(id, end - i * MIN, typeof values === 'function' ? values(i) : values),
  );

export const dataFile = (records) => ({
  id: '00000000-0000-4000-8000-000000000000',
  dataset: 'Automatic stations',
  interval: '1 minute',
  frequency: '5 minute',
  statistics: { stations_count: 0, records_count: records.length },
  data: records,
});

/** The default file: a lowland station, a mountain one with snow, a silent one. */
export const defaultFile = (end = T0 - 5 * MIN) =>
  dataFile([
    ...minutes(11816, end),
    ...minutes(11916, end, { ...ORDINARY, t: -12.1, tlak: 790.4, sneh_pokr: 85.2, dohl: 120 }),
    ...minutes(11803, end, {}),
  ]);

/** A listing page as Apache writes it, from `[name, modified, size]`. */
export const listing = (files, day = '20270115') =>
  [
    '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 3.2 Final//EN">',
    '<html>',
    ' <head>',
    `  <title>Index of /meteorology/climate/now/data/${day}</title>`,
    ' </head>',
    ' <body>',
    '  <table>',
    '   <tr><th><a href="?C=N;O=A">Name</a></th><th><a href="?C=M;O=A">Last modified</a></th></tr>',
    '<tr><td valign="top"></td><td><a href="/meteorology/climate/now/data/">Parent Directory</a></td><td>&nbsp;</td><td align="right">  - </td></tr>',
    ...files.map(
      ([name, modified, size = '310K']) =>
        `<tr><td valign="top"></td><td><a href="${name.replaceAll(' ', '%20')}">${name}</a></td><td align="right">${modified}  </td><td align="right">${size}</td><td>&nbsp;</td></tr>`,
    ),
    '</table>',
    '</body></html>',
  ].join('\n');

export const html = (text, status = 200) =>
  new Response(text, { status, headers: { 'content-type': 'text/html;charset=UTF-8' } });

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

/**
 * A fake fetch: a listing whose one file changes every 5 minutes of `clock`,
 * then `file(call)`, a body or a Response. `calls`: every request; `reads`:
 * the listings; `files`: the downloads.
 */
export function fakeShmu(clock, file, list) {
  const net = { calls: [], reads: [], files: [] };
  net.fetchImpl = async (url, init = {}) => {
    net.calls.push({ url, init, at: clock.now() });
    if (!url.startsWith(BASE)) {
      throw new Error(`Unexpected network call in a test: ${url}`);
    }
    if (url.endsWith('/?C=M;O=D')) {
      net.reads.push(url);
      if (list) {
        return list({ url, n: net.reads.length });
      }
      const step = new Date(Math.floor(clock.now() / (5 * MIN)) * 5 * MIN).toISOString();
      const name = `aws1min - ${step.slice(0, 10)} ${step.slice(11, 16).replace(':', '-')}-00.json`;
      return html(listing([[name, `${step.slice(0, 10)} ${step.slice(11, 16)}`]]));
    }
    net.files.push(url);
    const body = file({ url, n: net.files.length });
    return body instanceof Response ? body : json(body);
  };
  return net;
}

export const quiet = {
  info() {},
  warn: (...a) => process.env.DEBUG_TEST && console.error(...a),
  error() {},
  debug() {},
};

/** The created device of a discovered one (the user clicked "Add"). */
export const created = (device) => ({ ...device, id: `id-${device.external_id}` });

/** The app on a virtual clock; `devices`: the devices already created. */
export async function setup({
  config = { stations: '11816, 11916' },
  store = memoryStore(),
  start = T0,
  clock = testClock({ start }),
  file = () => defaultFile(clock.now() - 5 * MIN),
  list,
  devices = [],
  init = true,
} = {}) {
  const net = fakeShmu(clock, file, list);
  const gladys = createFakeGladys({ selector: 'shmu', config, devices });
  const app = new ShmuApp({
    gladys,
    logger: quiet,
    now: clock.now,
    monotonic: clock.monotonic,
    timers: clock.timers,
    store,
    fetchImpl: net.fetchImpl,
  });
  gladys.onDeviceCreated((device) => app.deviceCreated(device));
  gladys.onScanRequest(() => app.scan());
  await gladys.connect();
  if (init) {
    await app.init();
  }
  return { app, gladys, clock, net, store, config };
}

/** Every device of the Discovery tab, created by the user. */
export async function createAll(gladys) {
  for (const device of gladys.fake.discoveredDevices) {
    await gladys.fake.deviceCreated(created(device));
  }
}

/** Waits until `check()` is true: event-loop turns, for 5 s of real time at most. */
export async function until(check, ms = 5_000) {
  const deadline = performance.now() + ms;
  while (!check()) {
    if (performance.now() > deadline) {
      throw new Error('condition never met');
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
}
