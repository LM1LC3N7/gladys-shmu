// -----------------------------------------------------------------------------
// The integration against the SDK's fake Gladys, a fake SHMU server and a
// virtual clock: pacing, pauses, restarts, /data, publication rules, outages,
// summer time, status, buttons.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore } from '../src/store.js';
import { MAX_UNMERGED, TICK } from '../src/constants.js';
import {
  MIN,
  ORDINARY,
  T0,
  createAll,
  dataFile,
  defaultFile,
  html,
  json,
  listing,
  minutes,
  setup,
  until,
} from './helpers/fixtures.js';
import { testClock } from './kit/index.mjs';

const fid = (key, id = '11816') => `ext:shmu:station:${id}:${key}`;
const TEMP = fid('temperature');
const status = (gladys) => gladys.fake.connectionStatus;
const text = (gladys) => status(gladys).message.en;
const statesOf = (gladys, id) =>
  gladys.fake.states.filter((s) => s.device_feature_external_id === id);
const ALONE = { stations: '11816' };

/** Started, then the devices created by the user. */
async function ready(options = {}) {
  const ctx = await setup(options);
  await ctx.app.start(ctx.config);
  await createAll(ctx.gladys);
  return ctx;
}

// --- Devices and values ----------------------------------------------------------

test('the first start reads once; only the sensors a station has; values dated at creation', async () => {
  const { app, gladys, net, config } = await setup();
  await app.start(config);
  assert.equal(net.calls.length, 2, 'the listing and the file');
  const devices = gladys.fake.discoveredDevices;
  assert.deepEqual(
    devices.map((d) => d.name),
    ['Bratislava - letisko (11816)', 'Chopok (11916)'],
  );
  const keys = (d) => d.features.map((f) => f.external_id.split(':').at(-1));
  const air = ['temperature', 'humidity', 'wind-speed', 'wind-gust', 'wind-direction'];
  assert.deepEqual(keys(devices[0]), [...air, 'rain-rate', 'rain', 'measured-at']);
  assert.ok(keys(devices[1]).includes('snow-depth') && keys(devices[1]).includes('pressure'));
  await createAll(gladys);
  const [temperature, ...more] = statesOf(gladys, TEMP);
  assert.equal(more.length, 0);
  assert.equal(temperature.state, -3.4);
  assert.equal(temperature.created_at, '2027-01-15T09:55:00.000Z');
  assert.equal(statesOf(gladys, fid('measured-at'))[0].text, '2027-01-15 10:55 CET');
  assert.equal(status(gladys).connected, true);
  assert.match(text(gladys), /2 station\(s\), 2 with a current value, read every 10 min/);
  assert.match(text(gladys), /SHMÚ.*CC BY 4\.0/);
  assert.doesNotMatch(text(gladys), /No current value/);
  app.stop();
});

test('a new measurement is live, the same one is never given twice', async () => {
  let end = T0 - 5 * MIN;
  const { app, gladys, clock, net } = await ready({ config: ALONE, file: () => defaultFile(end) });
  end = T0 + 6 * MIN;
  await clock.advance(10 * MIN + TICK);
  assert.equal(net.reads.length, 2);
  assert.equal(statesOf(gladys, TEMP).length, 2);
  assert.equal(statesOf(gladys, TEMP)[1].created_at, undefined, 'live');
  const count = gladys.fake.states.length;
  await clock.advance(10 * MIN + TICK);
  assert.equal(net.reads.length, 3);
  assert.equal(gladys.fake.states.length, count, 'same minutes in the next file');
  app.stop();
});

test('a file already read is not downloaded again', async () => {
  const name = 'aws1min - 2027-01-15 11-00-00.json';
  const list = () => html(listing([[name, '2027-01-15 09:59']]));
  const { app, clock, net, gladys } = await ready({ list });
  await clock.advance(20 * MIN + 2 * TICK);
  assert.equal(net.reads.length, 3);
  assert.equal(net.files.length, 1);
  assert.equal(status(gladys).connected, true);
  app.stop();
});

test('one read for all the stations, whatever their number', async () => {
  const ids = [11800, 11803, 11805, 11806, 11812, 11813, 11815, 11816];
  const full = { ...ORDINARY, tprz: 1, tlak: 990, dohl: 5000, sneh_pokr: 3, vlh_pod10: 30 };
  for (const depth of [5, 10, 20, 50, 100]) {
    full[`t_pod${depth}`] = 4;
  }
  const clock = testClock({ start: T0 });
  const { app, gladys, net } = await ready({
    clock,
    config: { stations: ids.join(', ') },
    file: () => dataFile(ids.flatMap((id) => minutes(id, clock.now() - 2 * MIN, full))),
  });
  assert.equal(net.calls.length, 2);
  assert.equal(gladys.fake.states.length, 8 * 18);
  // More than 100 states: two requests, all taken.
  await clock.advance(10 * MIN + TICK);
  assert.equal(net.calls.length, 4);
  assert.equal(gladys.fake.states.length, 2 * 8 * 18);
  app.stop();
});

test('a silent station, or one absent from the file: said, device kept, never 0', async () => {
  let gone = false;
  const clock = testClock({ start: T0 });
  const { app, gladys } = await ready({
    clock,
    config: { stations: '11816, 11916, 11803, 11999' },
    file: () =>
      gone ? dataFile(minutes(11916, clock.now() - 5 * MIN)) : defaultFile(clock.now() - 5 * MIN),
  });
  assert.match(text(gladys), /No value in the last file .*: Trenčín \(11803\), Station 11999\./);
  assert.equal(gladys.fake.discoveredDevices.length, 2);
  const count = statesOf(gladys, TEMP).length;
  gone = true;
  await clock.advance(10 * MIN + TICK);
  assert.match(text(gladys), /: Bratislava - letisko \(11816\), Trenčín/);
  assert.equal(statesOf(gladys, TEMP).length, count);
  await app.scan();
  assert.equal(gladys.fake.discoveredDevices.length, 2, 'the device stays');
  app.stop();
});

test('a sensor that falls silent keeps its feature; its value is not repeated', async () => {
  let snow = 3.2;
  const clock = testClock({ start: T0 });
  const { app, gladys } = await ready({
    clock,
    config: { stations: '11916' },
    file: () => dataFile(minutes(11916, clock.now() - 5 * MIN, { ...ORDINARY, sneh_pokr: snow })),
  });
  const SNOW = fid('snow-depth', '11916');
  assert.equal(statesOf(gladys, SNOW).length, 1);
  snow = null;
  await clock.advance(10 * MIN + TICK);
  assert.equal(statesOf(gladys, SNOW).length, 1);
  assert.ok(gladys.fake.discoveredDevices[0].features.some((f) => f.external_id === SNOW));
  app.stop();
});

test('an unknown past (devices created, /data lost): first values dated, features all kept', async () => {
  const first = await ready({ config: { stations: '11916' } });
  const { devices } = first.gladys.fake;
  first.app.stop();
  const clock = testClock({ start: T0 });
  const { app, gladys, config } = await setup({
    clock,
    devices,
    config: { stations: '11916' },
    file: () => dataFile(minutes(11916, clock.now() - 5 * MIN)),
  });
  await app.start(config);
  assert.ok(gladys.fake.states.length > 0);
  assert.ok(gladys.fake.states.every((s) => s.created_at));
  const keys = (d) => d.features.map((f) => f.external_id);
  assert.deepEqual(keys(gladys.fake.discoveredDevices[0]), keys(devices[0]), 'snow included');
  app.stop();
});

test('a sensor silent before the device is created: still offered', async () => {
  let snow = 3.2;
  const clock = testClock({ start: T0 });
  const { app, gladys, config } = await setup({
    clock,
    config: { stations: '11916' },
    file: () => dataFile(minutes(11916, clock.now() - 5 * MIN, { ...ORDINARY, sneh_pokr: snow })),
  });
  await app.start(config);
  snow = null;
  await clock.advance(10 * MIN + TICK);
  const [device] = gladys.fake.discoveredDevices;
  assert.ok(device.features.some((f) => f.external_id === fid('snow-depth', '11916')));
  app.stop();
});

test('values too old: never published, not connected, each measure by its own limit', async () => {
  const { app, gladys } = await ready({
    config: { stations: '11916' },
    file: () => defaultFile(T0 - 50 * MIN),
  });
  assert.equal(statesOf(gladys, fid('temperature', '11916')).length, 1);
  assert.equal(statesOf(gladys, fid('wind-speed', '11916')).length, 0, 'wind: 40 minutes');
  app.stop();
  const old = await ready({ config: ALONE, file: () => defaultFile(T0 - 150 * MIN) });
  assert.equal(old.gladys.fake.states.length, 0);
  assert.equal(status(old.gladys).connected, false);
  assert.match(text(old.gladys), /No current value: Bratislava - letisko \(11816\)/);
  assert.match((await old.app.testConnection()).en, /last measured .* too old: not published/);
  old.app.stop();
});

test('a measurement older than the one kept never replaces it', async () => {
  let end = T0 - 5 * MIN;
  const { app, gladys, clock } = await ready({ config: ALONE, file: () => defaultFile(end) });
  const count = gladys.fake.states.length;
  end = T0 - 20 * MIN;
  await clock.advance(10 * MIN + TICK);
  assert.equal(gladys.fake.states.length, count);
  assert.match((await app.testConnection()).en, /\(2027-01-15 10:55 CET\)/);
  app.stop();
});

test('a late measurement (over 40 minutes) is dated, not live', async () => {
  let end = T0 - 55 * MIN;
  const { app, gladys, clock } = await ready({ config: ALONE, file: () => defaultFile(end) });
  end = T0 - 40 * MIN;
  await clock.advance(10 * MIN + TICK);
  const last = statesOf(gladys, TEMP).at(-1);
  assert.equal(last.created_at, new Date(end).toISOString());
  app.stop();
});

// --- Pacing ------------------------------------------------------------------------

test('never two reads within the interval: ticks, buttons, scan, new configuration, reconnection', async () => {
  const { app, clock, net, config } = await ready();
  await clock.advance(9 * MIN);
  await app.testConnection();
  await app.search({ query: 'poprad' });
  await app.scan();
  await app.start({ ...config, stations: '11816, 11934' });
  await app.connect(async () => config);
  assert.equal(net.reads.length, 1);
  await clock.advance(1 * MIN + TICK);
  assert.equal(net.reads.length, 2);
  app.stop();
});

test('the interval of the configuration, never under 5 minutes', async () => {
  const { app, clock, net } = await ready({ config: { ...ALONE, poll_interval: 1 } });
  await clock.advance(5 * MIN - TICK);
  assert.equal(net.reads.length, 1);
  await clock.advance(2 * TICK);
  assert.equal(net.reads.length, 2);
  await app.start({ ...ALONE, poll_interval: 20 });
  await clock.advance(19 * MIN);
  assert.equal(net.reads.length, 2);
  await clock.advance(1 * MIN + TICK);
  assert.equal(net.reads.length, 3);
  app.stop();
});

test('a restart never reads sooner; the instant is written before the request', async () => {
  const store = memoryStore();
  let seen;
  const first = await ready({
    store,
    file: () => {
      seen = store.value?.lastAttemptAt;
      return defaultFile();
    },
  });
  assert.ok(Math.abs(seen - T0) < 1);
  await first.app.shutdown();
  const second = await setup({ store, start: T0 + 4 * MIN });
  await second.app.start(second.config);
  await second.clock.advance(5 * MIN);
  assert.equal(second.net.calls.length, 0);
  await second.clock.advance(1 * MIN + TICK);
  assert.equal(second.net.reads.length, 1);
  second.app.stop();
});

test('a wall clock set back or forward changes nothing to the pacing', async () => {
  let offset = 0;
  const base = testClock({ start: T0 });
  const clock = { ...base, now: () => base.now() + offset };
  const { app, net, config } = await setup({ clock });
  await app.start(config);
  offset = -3 * 60 * MIN;
  await base.advance(4 * MIN);
  offset = 5 * 60 * MIN;
  await base.advance(5 * MIN);
  assert.equal(net.reads.length, 1);
  offset = 0;
  await base.advance(1 * MIN + TICK);
  assert.equal(net.reads.length, 2);
  app.stop();
});

test('no station: an explicit status, no request', async () => {
  const { app, gladys, clock, net } = await ready({ config: { stations: 'Nowhere' } });
  await clock.advance(60 * MIN);
  assert.equal(net.calls.length, 0);
  assert.equal(status(gladys).connected, false);
  assert.match(text(gladys), /Not found or ambiguous.*Nowhere.*No station chosen/);
  app.stop();
});

test('stop: no timer left, no request after it, even between the two requests', async () => {
  const { app, clock, net } = await ready();
  await app.shutdown();
  await clock.advance(5 * 60 * MIN);
  assert.equal(net.reads.length, 1);
  assert.equal(clock.pending, 0);

  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const late = await setup({
    list: async () => {
      await gate;
      return html(listing([['aws1min - 2027-01-15 11-00-00.json', '2027-01-15 09:59']]));
    },
  });
  const starting = late.app.start(late.config);
  await until(() => late.net.reads.length === 1);
  await late.app.shutdown();
  release();
  await starting;
  assert.equal(late.net.files.length, 0);
});

// --- Outages -----------------------------------------------------------------------

test('an outage: silent at first, said after 3 failures, values not repeated, back to normal', async () => {
  let down = false;
  const clock = testClock({ start: T0 });
  const { app, gladys, net } = await ready({
    clock,
    config: ALONE,
    file: () => (down ? json({}, 503) : defaultFile(clock.now() - 1 * MIN)),
  });
  await clock.advance(10 * MIN + TICK);
  const count = gladys.fake.states.length;
  down = true;
  await clock.advance(10 * MIN + TICK); // 1st failure, next in 10 min
  assert.equal(net.files.length, 3);
  assert.equal(status(gladys).connected, true);
  assert.doesNotMatch(text(gladys), /failed/);
  assert.match((await app.testConnection()).en, /The last read failed \(service unavailable\)/);
  await clock.advance(10 * MIN + TICK); // 2nd, next in 20 min
  assert.equal(net.files.length, 4);
  assert.equal(status(gladys).connected, true);
  await clock.advance(19 * MIN);
  assert.equal(net.files.length, 4, 'the pause doubles');
  await clock.advance(1 * MIN + TICK); // 3rd, next in 40 min
  assert.equal(net.files.length, 5);
  assert.equal(status(gladys).connected, false, 'an outage, although a value is still current');
  assert.match(text(gladys), /failed \(service unavailable\)\. Next try at .* 1 with a current/);
  assert.equal(gladys.fake.states.length, count, 'nothing published meanwhile');
  assert.equal(gladys.fake.discoveredDevices.length, 1);
  // The values get too old while nothing is read: the status follows.
  await clock.advance(30 * MIN);
  assert.equal(net.files.length, 5);
  assert.match(text(gladys), /No current value: Bratislava/);
  down = false;
  await clock.advance(10 * MIN + TICK);
  assert.equal(net.files.length, 6);
  assert.equal(status(gladys).connected, true);
  const back = statesOf(gladys, TEMP).at(-1);
  assert.equal(back.created_at, undefined, 'live again, once');
  // A new failure starts again at 10 minutes.
  down = true;
  await clock.advance(10 * MIN + TICK);
  await clock.advance(10 * MIN + TICK);
  assert.equal(net.files.length, 8);
  app.stop();
});

test('a maintenance page, an empty or cut file, a future date: errors, never "no data"', async () => {
  const cases = [
    [() => html('<html>maintenance</html>'), /unreadable answer/],
    [() => dataFile([]), /unreadable answer/],
    [() => new Response('{"data":[{"ind'), /unreadable answer/],
    [() => html('', 404), /no recent file/],
    [() => defaultFile(T0 + 60 * MIN), /check the clock of this Gladys, or SHMU changed/],
  ];
  for (const [file, message] of cases) {
    const { app, gladys, config } = await setup({ file });
    await app.start(config);
    assert.equal(status(gladys).connected, false);
    assert.match(text(gladys), message);
    app.stop();
  }
  let broken = false;
  const ctx = await ready({ file: () => (broken ? dataFile([]) : defaultFile()) });
  const count = ctx.gladys.fake.states.length;
  broken = true;
  await ctx.clock.advance(10 * MIN + TICK);
  await ctx.app.scan();
  assert.equal(ctx.gladys.fake.discoveredDevices.length, 2, 'the devices are not emptied');
  assert.equal(ctx.gladys.fake.states.length, count);
  ctx.app.stop();
});

test('a 429: its Retry-After is kept, through a restart too, never over 6 hours', async () => {
  const store = memoryStore();
  const limited = (seconds) => () => json({}, 429, { 'retry-after': String(seconds) });
  const first = await setup({ store, file: limited(7200) });
  await first.app.start(first.config);
  assert.match(text(first.gladys), /too many requests\)\. Next try at 2027-01-15 13:00 CET/);
  await first.clock.advance(60 * MIN);
  assert.equal(first.net.reads.length, 1);
  await first.app.shutdown();
  const second = await setup({ store, start: T0 + 61 * MIN, file: limited(48 * 3600) });
  await second.app.start(second.config);
  await second.clock.advance(58 * MIN);
  assert.equal(second.net.reads.length, 0);
  await second.clock.advance(1 * MIN + TICK);
  assert.equal(second.net.reads.length, 1);
  assert.equal(store.value.pause.streak, 2, 'the failures go on counting');
  assert.ok(store.value.pause.until <= second.clock.now() + 6 * 60 * MIN);
  const mono = second.app.monotonic();
  second.app.pause = { due: mono + 100 * 60 * MIN, since: mono, streak: 3 };
  assert.ok(second.app.dueAt(mono) <= mono + 6 * 60 * MIN, 'capped at every use');
  second.app.stop();
});

test('Gladys refusing the states is not an outage of SHMU; the event goes at the next read', async () => {
  const clock = testClock({ start: T0 });
  let wet = false;
  const name = 'aws1min - 2027-01-15 11-00-00.json';
  let version = 0;
  const { app, gladys, net } = await ready({
    clock,
    config: ALONE,
    list: () => html(listing([[name, `2027-01-15 10:0${version}`]])),
    file: () =>
      dataFile(minutes(11816, clock.now() - 2 * MIN, { ...ORDINARY, zra_trv: wet ? 30 : 0 })),
  });
  const RAIN = fid('rain');
  const publish = gladys.publishStates.bind(gladys);
  gladys.publishStates = async () => {
    throw new Error('429');
  };
  wet = true;
  version = 1;
  await clock.advance(10 * MIN + TICK);
  assert.equal(statesOf(gladys, RAIN).length, 1);
  assert.equal(status(gladys).connected, true);
  gladys.publishStates = publish;
  // The next read finds the same file: not downloaded, but the value goes.
  await clock.advance(10 * MIN + TICK);
  assert.equal(net.files.length, 2);
  const [, event, ...more] = statesOf(gladys, RAIN);
  assert.equal(more.length, 0);
  assert.equal(event.state, 1);
  assert.equal(event.created_at, undefined, 'live: a scene sees it');
  app.stop();
});

// --- Connection, restarts, /data ----------------------------------------------------

test('a reconnection: status, Discovery and values again, dated; no request', async () => {
  const { app, gladys, net, config } = await ready();
  const before = gladys.fake.states.length;
  const statuses = gladys.fake.connectionStatuses.length;
  await app.connect(async () => config);
  assert.equal(net.reads.length, 1);
  assert.equal(gladys.fake.connectionStatuses.length, statuses + 1);
  const again = gladys.fake.states.slice(before);
  assert.equal(again.length, before);
  assert.ok(again.every((s) => s.created_at));
  app.stop();
});

test('a configuration Gladys does not give: error status, tried again after 1, 2 minutes', async () => {
  const { app, gladys, clock, net, config } = await setup();
  let fails = 2;
  await app.connect(async () => {
    if (fails-- > 0) {
      throw new Error('Gladys down');
    }
    return config;
  });
  assert.equal(status(gladys).connected, false);
  assert.match(text(gladys), /configuration could not be read/);
  await clock.advance(1 * MIN);
  assert.equal(net.calls.length, 0);
  await clock.advance(2 * MIN);
  assert.equal(net.reads.length, 1);
  assert.equal(status(gladys).connected, true);
  app.stop();
});

test('a restart: the values again, dated, then a new measurement live', async () => {
  const store = memoryStore();
  const first = await ready({ store });
  await first.app.shutdown();
  const clock = testClock({ start: T0 + 3 * MIN });
  const second = await setup({ store, clock, devices: first.gladys.fake.devices });
  await second.app.start(second.config);
  assert.equal(second.net.calls.length, 0);
  assert.equal(second.gladys.fake.discoveredDevices.length, 2, 'known from /data');
  assert.equal(statesOf(second.gladys, TEMP).length, 1);
  assert.ok(statesOf(second.gladys, TEMP)[0].created_at);
  await clock.advance(7 * MIN + TICK);
  assert.equal(statesOf(second.gladys, TEMP).at(-1).created_at, undefined);
  second.app.stop();
});

test('init, or a stop before Gladys answered, erases nothing of /data', async () => {
  const store = memoryStore();
  const first = await ready({ store });
  await first.app.shutdown();
  const lone = await setup({ store, start: T0 + 2 * MIN });
  await lone.app.shutdown();
  assert.deepEqual(
    store.value.readings.map((r) => r.id),
    ['11816', '11916'],
  );
  // A station removed from the configuration leaves /data.
  const next = await setup({ store, start: T0 + 4 * MIN });
  await next.app.start(ALONE);
  await next.app.shutdown();
  assert.deepEqual(
    store.value.readings.map((r) => r.id),
    ['11816'],
  );
});

test('/data unreadable: no request for an interval, never written over; read again every 10 s', async () => {
  const kept = memoryStore();
  await (await ready({ store: kept })).app.shutdown();
  let loads = 0;
  let broken = true;
  const store = memoryStore();
  store.load = async () => {
    loads += 1;
    return broken ? { status: 'unreadable' } : kept.load();
  };
  const { app, gladys, clock, net, config } = await setup({ store, start: T0 + 1 * MIN });
  await app.start(config);
  assert.match(text(gladys), /\/data folder cannot be read/);
  await clock.advance(9 * MIN);
  assert.equal(net.calls.length, 0);
  assert.equal(loads, 55);
  await clock.advance(1 * MIN + TICK);
  assert.equal(net.reads.length, 1);
  assert.equal(store.writes, 0);
  broken = false;
  await clock.advance(10_000);
  assert.equal(app.storeStatus, 'ok');
  assert.ok(store.writes > 0);
  const before = loads;
  await clock.advance(60_000);
  assert.equal(loads, before, 'no more read');
  assert.doesNotMatch(text(gladys), /\/data/);
  app.stop();
  await app.shutdown();
});

test('/data that never answers: one read only, nothing waits for it', async () => {
  const store = memoryStore();
  let loads = 0;
  store.load = () => {
    loads += 1;
    return new Promise(() => {});
  };
  const { app, gladys, clock, net, config } = await setup({ store, init: false });
  void app.init();
  await app.start(config);
  await clock.advance(10 * MIN + TICK);
  assert.equal(net.reads.length, 1);
  assert.equal(loads, 1);
  assert.match(text(gladys), /\/data folder cannot be read/);
  await app.shutdown();
});

test('/data corrupt or not writable: the first read waits an interval, then goes on', async () => {
  const corrupt = memoryStore(undefined, { status: 'corrupt' });
  const readOnly = memoryStore();
  readOnly.save = async () => false;
  for (const store of [corrupt, readOnly]) {
    const { app, clock, net, config } = await setup({ store });
    await app.start(config);
    await clock.advance(10 * MIN - TICK);
    assert.equal(net.calls.length, 0);
    await clock.advance(2 * TICK);
    assert.equal(net.reads.length, 1);
    app.stop();
  }
  assert.ok(corrupt.writes > 0, 'a corrupt file may be written over');
});

test('a late /data: the longer wait wins', async () => {
  const kept = memoryStore();
  await (
    await setup({ store: kept, file: () => json({}, 429, { 'retry-after': '3600' }) })
  ).app.start(ALONE);
  const store = memoryStore();
  let first = true;
  store.load = async () => {
    if (first) {
      first = false;
      return { status: 'unreadable' };
    }
    return kept.load();
  };
  const { app, clock, net, config } = await setup({ store, start: T0 + 1 * MIN });
  await app.start(config);
  await clock.advance(58 * MIN);
  assert.equal(net.calls.length, 0);
  await clock.advance(1 * MIN + TICK);
  assert.equal(net.reads.length, 1);
  app.stop();
});

// --- Time ---------------------------------------------------------------------------

test('the nights the clocks change: every read at its pace, every measurement once, in order', async () => {
  for (const start of ['2027-03-27T23:00:00Z', '2027-10-30T22:00:00Z']) {
    const clock = testClock({ start: Date.parse(start) });
    const { app, gladys, net } = await ready({
      clock,
      config: ALONE,
      file: () => defaultFile(clock.now() - 2 * MIN),
    });
    await clock.advance(5 * 60 * MIN);
    const reads = net.reads.length;
    assert.ok(reads >= 29 && reads <= 31, `${start}: ${reads} reads in 5 hours`);
    const live = statesOf(gladys, TEMP);
    assert.equal(live.length, reads);
    assert.ok(live.slice(1).every((s) => s.created_at === undefined));
    const times = statesOf(gladys, fid('measured-at')).map((s) => s.text);
    assert.equal(new Set(times).size, times.length, 'no hour shown twice');
    assert.equal(status(gladys).connected, true);
    app.stop();
  }
});

// --- Buttons ------------------------------------------------------------------------

test('a station just added: its values from the last file, no request', async () => {
  const { app, gladys, clock, net } = await ready({ config: ALONE });
  await clock.advance(3 * MIN);
  await app.start({ stations: '11816, 11916' });
  assert.equal(net.reads.length, 1);
  assert.equal(gladys.fake.discoveredDevices.length, 2);
  app.stop();
});

test('the test button: every station, units, status, attribution', async () => {
  const { app } = await ready({ config: { stations: '11816, 11803' } });
  const answer = await app.testConnection();
  assert.match(
    answer.en,
    /^- Bratislava - letisko \(11816\): -3\.4 °C, humidity 81\.5 %, wind 2\.5 m\/s, maximum 4\.1 m\/s, from 271\.3 °, precipitation 0 mm\/h, no precipitation detected \(2027-01-15 10:55 CET\)\n- Trenčín \(11803\): no value in the last file\n/,
  );
  assert.match(answer.fr, /-3,4 °C, humidité 81,5 %/);
  assert.match(answer.en, /CC BY 4\.0/);
  app.stop();
});

test('the search: by name in the stations that measure, never a request', async () => {
  const { app, net } = await ready({ config: ALONE });
  assert.equal(
    (await app.search({ query: 'chopok' })).en,
    'Copy the number into "Stations":\n- 11916: Chopok',
  );
  assert.match((await app.search({ query: 'trencin' })).en, /No station matches/, 'silent');
  app.stop();
  const fresh = await setup();
  assert.match((await fresh.app.search({ query: 'trenčín' })).fr, /- 11803: Trenčín/);
  assert.match((await fresh.app.search({ query: '11' })).en, /… and \d+ more\./);
  assert.equal(fresh.net.calls.length + net.reads.length, 1);
});

test('an empty search: the stations nearest to each house, whose position goes nowhere', async () => {
  const store = memoryStore();
  const logs = [];
  const { app, gladys, net } = await setup({ store });
  app.logger = { info: (m) => logs.push(m), warn: (m) => logs.push(m), error() {}, debug() {} };
  gladys.getHouses = async () => [
    { name: 'Chata', latitude: 49.07431, longitude: 20.25117 },
    { name: 'Nowhere', latitude: null, longitude: null },
  ];
  const answer = await app.search({});
  assert.match(answer.en, /Near Chata:\n- 11934: Poprad, 1 km\n/);
  assert.equal(answer.fr.split('\n').length, 2 + 5);
  assert.doesNotMatch(answer.en, /Nowhere/);
  await app.start(ALONE);
  await app.shutdown();
  const everything = JSON.stringify([answer, net.calls, store.value, logs, gladys.fake.states]);
  assert.doesNotMatch(everything, /49\.07|20\.25/);
  gladys.getHouses = async () => [{ name: 'X', latitude: null, longitude: null }];
  assert.match((await app.search({ query: ' ' })).en, /No house of this Gladys has a position/);
  gladys.getHouses = async () => {
    throw new Error('403');
  };
  assert.match((await app.search()).en, /did not give the houses/);
});

// --- Doubtful sensors, and guards -----------------------------------------------------

test('a snow sensor that jumps: nothing published, said by the test button, kept through a restart', async () => {
  const clock = testClock({ start: T0 });
  const store = memoryStore();
  let depth = 0.7;
  const options = {
    clock,
    store,
    config: ALONE,
    file: () => dataFile(minutes(11816, clock.now() - 2 * MIN, { ...ORDINARY, sneh_pokr: depth })),
  };
  const first = await ready(options);
  const SNOW = fid('snow-depth');
  depth = 121.8;
  await clock.advance(60 * MIN);
  assert.deepEqual(
    statesOf(first.gladys, SNOW).map((s) => s.state),
    [0.7],
  );
  const answer = await first.app.testConnection();
  assert.match(answer.en, /snow 0\.7 cm, .*snow sensor doubtful \(new depth not published\)/);
  assert.match(answer.fr, /capteur de neige douteux/);
  assert.match(text(first.gladys), /Doubtful sensor, not published .*: Bratislava - letisko/);
  assert.match(status(first.gladys).message.fr, /Capteur douteux, non publié .*\(11816\)\./);
  assert.doesNotMatch(text(first.gladys) + answer.en, /being checked/);
  await first.app.shutdown();
  // A restart: the jump is still one, 11 hours later too.
  const second = await setup({ ...options, devices: first.gladys.fake.devices });
  await second.app.start(second.config);
  await clock.advance(10.5 * 60 * MIN);
  assert.ok(statesOf(second.gladys, SNOW).every((s) => s.state === 0.7 && s.created_at));
  depth = 1.1;
  await clock.advance(10 * MIN + TICK);
  const back = statesOf(second.gladys, SNOW).at(-1);
  assert.equal(back.state, 1.1);
  assert.equal(back.created_at, undefined, 'live again');
  await second.app.shutdown();
});

test('deep snow at the first read: the feature at once, its value after 12 hours', async () => {
  const clock = testClock({ start: T0 });
  let n = 0;
  const { app, gladys } = await ready({
    clock,
    config: ALONE,
    file: () =>
      dataFile(
        minutes(11816, clock.now() - 2 * MIN, { ...ORDINARY, sneh_pokr: 85 + (n++ % 3) / 10 }),
      ),
  });
  const SNOW = fid('snow-depth');
  assert.ok(gladys.fake.discoveredDevices[0].features.some((f) => f.external_id === SNOW));
  await clock.advance(11.5 * 60 * MIN);
  assert.equal(statesOf(gladys, SNOW).length, 0);
  // Said where the user looks: the status, and the test button.
  const wait =
    /Snow depth being checked, for up to about 12 hours: Bratislava - letisko \(11816\)\./;
  assert.match(text(gladys), wait);
  assert.match(
    status(gladys).message.fr,
    /Hauteur de neige en cours de vérification, jusqu'à 12 h environ : Bratislava - letisko \(11816\)\./,
  );
  const answer = await app.testConnection();
  assert.match(answer.en, /\(11816\): .*, snow depth being checked, for up to about 12 hours \(/);
  assert.match(answer.fr, /hauteur de neige en cours de vérification, jusqu'à 12 h environ/);
  assert.doesNotMatch(answer.en + answer.fr, /doubtful|douteux/i);
  await clock.advance(60 * MIN);
  assert.ok(statesOf(gladys, SNOW).length > 0);
  assert.doesNotMatch(text(gladys), /being checked/);
  app.stop();
});

test('a detector stuck for 24 hours: no longer published, said by the test button', async () => {
  const clock = testClock({ start: T0 });
  const { app, gladys } = await ready({
    clock,
    config: ALONE,
    file: () => dataFile(minutes(11816, clock.now() - 2 * MIN, { ...ORDINARY, zra_trv: 60 })),
  });
  await clock.advance(25 * 60 * MIN);
  const count = statesOf(gladys, fid('rain')).length;
  assert.ok(count > 100);
  await clock.advance(2 * 60 * MIN);
  assert.equal(statesOf(gladys, fid('rain')).length, count);
  const answer = await app.testConnection();
  assert.match(answer.en, /precipitation detector doubtful \(not published\)/);
  assert.match(answer.fr, /détecteur de précipitations douteux/);
  app.stop();
});

test('an unreadable file is not "already read": downloaded again at the next try', async () => {
  const list = () => html(listing([['aws1min - 2027-01-15 11-00-00.json', '2027-01-15 09:59']]));
  let broken = true;
  const { app, gladys, clock, net } = await ready({
    list,
    file: () => (broken ? dataFile([]) : defaultFile()),
  });
  assert.equal(status(gladys).connected, false);
  broken = false;
  await clock.advance(10 * MIN + TICK);
  assert.equal(net.files.length, 2);
  assert.equal(status(gladys).connected, true);
  app.stop();
});

test('a device created again: its values dated, even one Gladys had refused', async () => {
  const clock = testClock({ start: T0 });
  const { app, gladys } = await ready({
    clock,
    config: ALONE,
    file: () => defaultFile(clock.now() - 2 * MIN),
  });
  const publish = gladys.publishStates.bind(gladys);
  gladys.publishStates = async () => {
    throw new Error('429');
  };
  await clock.advance(10 * MIN + TICK);
  gladys.publishStates = publish;
  const before = gladys.fake.states.length;
  await createAll(gladys);
  const again = gladys.fake.states.slice(before);
  assert.ok(again.length > 0);
  assert.ok(again.every((s) => s.created_at));
  app.stop();
});

test('two ticks at once are one', async () => {
  const { app } = await ready();
  const first = app.tick();
  assert.equal(app.tick(), first);
  await first;
  assert.notEqual(app.tick(), first);
  app.stop();
});

test('a late /data never takes the place of something newer', async () => {
  const { app } = await ready({ config: ALONE });
  const attempt = app.lastAttemptMono;
  const reading = app.state.readings.get('11816');
  const given = app.state.published.get(TEMP);
  app.merge({
    lastAttemptAt: T0 - 5 * MIN,
    pause: null,
    readings: new Map([['11816', { id: '11816', sensors: new Map() }]]),
    published: new Map([[TEMP, given - MIN]]),
  });
  assert.equal(app.lastAttemptMono, attempt);
  assert.deepEqual(app.state.readings.get('11816').sensors, reading.sensors);
  assert.equal(app.state.published.get(TEMP), given);
  app.stop();
});

/** /data that cannot be read until `open` is called; what it holds: `kept`. */
function lateStore(kept) {
  const store = memoryStore(kept);
  const load = store.load.bind(store);
  let locked = true;
  store.load = async () => (locked ? { status: 'unreadable' } : load());
  return { store, open: () => (locked = false) };
}

test('/data read late: the memory of the sensors goes on, with what was read since', async () => {
  const clock = testClock({ start: T0 });
  const SNOW = fid('snow-depth');
  let n = 0;
  let depth = 85;
  const options = {
    clock,
    config: ALONE,
    file: () =>
      dataFile(
        minutes(11816, clock.now() - 2 * MIN, {
          ...ORDINARY,
          zra_trv: 60,
          sneh_pokr: depth + (n++ % 3) / 10,
        }),
      ),
  };
  const first = await ready(options);
  await clock.advance(25 * 60 * MIN);
  assert.equal(first.app.state.readings.get('11816').guard.stuck, true);
  await first.app.shutdown();
  const late = lateStore(first.store.value);
  const second = await setup({
    ...options,
    store: late.store,
    devices: first.gladys.fake.devices,
  });
  await second.app.start(second.config);
  await clock.advance(50 * MIN);
  assert.ok(second.net.files.length >= 4, 'read meanwhile');
  assert.equal(statesOf(second.gladys, SNOW).length, 0, 'not known yet');
  const read = second.app.state.readings.get('11816');
  late.open();
  await clock.advance(1 * MIN);
  const now = second.app.state.readings.get('11816');
  assert.deepEqual(now.sensors.get('temperature'), read.sensors.get('temperature'));
  assert.equal(now.guard.last, read.guard.last);
  assert.equal(now.guard.snow.doubt, 0);
  assert.equal(now.guard.snow.ref.time, read.guard.last, 'the minutes read since count');
  assert.equal(now.guard.stuck, true);
  assert.equal(now.sensors.has('rain'), false);
  assert.ok(statesOf(second.gladys, SNOW).length > 0);
  assert.equal(second.app.unmerged.size, 0);
  await second.app.shutdown();

  // What was read since says otherwise: a jump stays one.
  depth = 20;
  const other = lateStore(first.store.value);
  const third = await setup({ ...options, store: other.store });
  await third.app.start(third.config);
  await clock.advance(30 * MIN);
  other.open();
  await clock.advance(1 * MIN);
  const { snow } = third.app.state.readings.get('11816').guard;
  assert.ok(snow.doubt > 0 && snow.ref.value >= 85 && snow.candidate.value <= 21);
  await third.app.shutdown();
});

test('/data unreadable for days: the minutes kept for it are bounded, each once', async () => {
  const clock = testClock({ start: T0 });
  const { store } = lateStore();
  const { app, config } = await setup({
    clock,
    store,
    config: { stations: '11816', poll_interval: 5 },
    // 15 minutes per file, for reads every 10: a third was seen before.
    file: () =>
      dataFile([10, 5, 0].flatMap((ago) => minutes(11816, clock.now() - (2 + ago) * MIN))),
  });
  await app.start(config);
  await clock.advance(5 * 60 * MIN);
  const times = app.unmerged.get('11816').map(({ time }) => time);
  assert.equal(new Set(times).size, times.length);
  assert.ok(times.length > 200);
  await clock.advance(72 * 60 * MIN);
  const kept = app.unmerged.get('11816');
  assert.equal(kept.length, MAX_UNMERGED);
  assert.equal(kept.at(-1).time, app.state.readings.get('11816').guard.last);
  await app.shutdown();
});
