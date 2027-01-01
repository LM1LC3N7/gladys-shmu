// -----------------------------------------------------------------------------
// The data file: every field and its unit one by one, the dates (UTC, summer
// time), the 5-minute window, unknown values, the stations and the search.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FEATURES } from '../src/constants.js';
import {
  CATALOGUE,
  distanceKm,
  nearestStations,
  normalizeConfig,
  searchStations,
} from '../src/config.js';
import {
  MEASURES,
  deviceOf,
  doubtsOf,
  isFresh,
  keysOf,
  mergeStation,
  newestTime,
  parseFile,
  parseTime,
  slovakTime,
  valuesOf,
} from '../src/model.js';
import { valueText } from '../src/i18n.js';
import { MIN, ORDINARY, T0, dataFile, minutes, record } from './helpers/fixtures.js';

const END = T0 - 5 * MIN;
const sensors = (records, now = T0) => parseFile(dataFile(records), now).get('11816')?.sensors;
const one = (values) => sensors(minutes(11816, END, values));

test('each field: its feature, its unit, its value unchanged or converted', () => {
  // field of SHMU, documented unit, raw value -> feature, Gladys unit, value
  const table = [
    ['t', 'st.C', -12.9, 'temperature', 'celsius', -12.9],
    ['tprz', 'st.C', -6.8, 'ground-temperature', 'celsius', -6.8],
    ['vlh_rel', '%', 80.6, 'humidity', 'percent', 80.6],
    ['tlak', 'hPa', 973.6, 'pressure', 'hPa', 973.6],
    ['vie_pr_rych', 'm/s', 14.3, 'wind-speed', 'meter-per-second', 14.3],
    ['vie_max_rych', 'm/s', 34.5, 'wind-gust', 'meter-per-second', 34.5],
    ['vie_vp_smer', 'dg', 154.2, 'wind-direction', 'degree', 154.2],
    ['zra_uhrn', 'mm in the minute', 0.1, 'rain-rate', 'millimeter-per-hour', 6],
    ['zra_trv', 's in the minute', 12, 'rain', undefined, 1],
    ['dohl', 'm', 20000, 'visibility', 'm', 20000],
    ['sneh_pokr', 'cm', 128.2, 'snow-depth', 'cm', 128.2],
    ['t_pod5', 'st.C', 4, 'soil-temperature-5', 'celsius', 4],
    ['t_pod10', 'st.C', 4.3, 'soil-temperature-10', 'celsius', 4.3],
    ['t_pod20', 'st.C', 4.9, 'soil-temperature-20', 'celsius', 4.9],
    ['t_pod50', 'st.C', 6, 'soil-temperature-50', 'celsius', 6],
    ['t_pod100', 'st.C', 7.4, 'soil-temperature-100', 'celsius', 7.4],
    ['vlh_pod10', '%', 35.2, 'soil-moisture-10', 'percent', 35.2],
  ];
  assert.deepEqual(
    table.map(([, , , key]) => key),
    [...MEASURES.keys()],
    'every published measure is in the table',
  );
  for (const [field, , raw, key, unit, value] of table) {
    const found = one({ [field]: raw });
    assert.deepEqual([...found.keys()], [key], field);
    assert.deepEqual(found.get(key), { value, time: END }, field);
    assert.equal(MEASURES.get(key).unit, unit, key);
    assert.ok(valueText(key, value).en && valueText(key, value).fr);
  }
});

test('a field without a usable unit or with a disputed meaning is never read', () => {
  assert.throws(
    () =>
      one({
        zglo: 300,
        sln_trv: 60,
        stav_poc: 61,
        zgama: 110,
        vlh_pod20: 30,
        vlh_pod50: 30,
        el_vod_pod10: 4,
        vie_pr_smer: 180,
        vie_min_rych: 1,
      }),
    /no usable value/,
  );
});

test('null, text, a missing field or an aberrant value is unknown, never 0', () => {
  for (const bad of [null, undefined, '', '5.2', 'n/a', NaN, -999, 9999999, true, {}]) {
    const found = one({ vlh_rel: 50, t: bad, sneh_pokr: bad, tlak: bad, zra_uhrn: bad });
    assert.deepEqual([...found.keys()], ['humidity'], String(bad));
  }
  assert.equal(one({ t: 0 }).get('temperature').value, 0, 'a measured 0 stays 0');
  assert.equal(one({ sneh_pokr: 0 }).get('snow-depth').value, 0);
});

test('the newest minute that has the value, with its own time', () => {
  const found = sensors([
    record(11816, END - 2 * MIN, { t: 1, vlh_rel: 40 }),
    record(11816, END, { t: null, vlh_rel: 42 }),
    record(11816, END - 1 * MIN, { t: 2, vlh_rel: 41 }),
  ]);
  assert.deepEqual(found.get('temperature'), { value: 2, time: END - 1 * MIN });
  assert.deepEqual(found.get('humidity'), { value: 42, time: END });
});

test('the wind maximum and the precipitation over the last 5 minutes only', () => {
  const older = [9, 8, 7, 6, 5].map((i) =>
    record(11816, END - i * MIN, { vie_max_rych: 30, zra_uhrn: 1, zra_trv: 60 }),
  );
  const dry = { vie_max_rych: 3, zra_uhrn: 0, zra_trv: 0 };
  const calm = sensors([...older, ...minutes(11816, END, dry)]);
  assert.equal(calm.get('wind-gust').value, 3);
  assert.equal(calm.get('rain-rate').value, 0);
  assert.equal(calm.get('rain').value, 0);
  const wet = sensors(
    minutes(11816, END, (i) =>
      i === 3 ? { vie_max_rych: 12.5, zra_uhrn: 0.3, zra_trv: 40 } : dry,
    ),
  );
  assert.equal(wet.get('wind-gust').value, 12.5);
  assert.equal(wet.get('rain-rate').value, 3.6, '0.3 mm in 5 minutes');
  assert.equal(wet.get('rain').value, 1);
});

test('the rate uses the minutes received; under 3 of them it is unknown', () => {
  const at = (...list) => list.map((i) => record(11816, END - i * MIN, { t: 1, zra_uhrn: 0.1 }));
  assert.equal(sensors(at(0, 1, 2)).get('rain-rate').value, 6);
  assert.equal(sensors(at(0, 1)).get('rain-rate'), undefined);
  assert.equal(sensors(at(0, 1, 8, 9)).get('rain-rate'), undefined, 'a hole in the minutes');
  // The same minute twice counts once.
  assert.equal(sensors([...at(0, 1), ...at(0, 1)]).get('rain-rate'), undefined);
});

test('no wind: no direction', () => {
  const calm = one({ ...ORDINARY, vie_pr_rych: 0 });
  assert.equal(calm.get('wind-speed').value, 0);
  assert.equal(calm.get('wind-direction'), undefined);
});

test('the dates of the file are UTC, whatever the time zone of the machine', () => {
  const expected = Date.UTC(2027, 0, 1, 19, 45);
  const before = process.env.TZ;
  try {
    for (const zone of ['UTC', 'Europe/Bratislava', 'Pacific/Auckland', 'America/Los_Angeles']) {
      process.env.TZ = zone;
      assert.equal(parseTime('2027-01-01T19:45:00'), expected, zone);
      assert.equal(slovakTime(expected), '2027-01-01 20:45 CET', zone);
    }
  } finally {
    if (before === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = before;
    }
  }
  assert.equal(parseTime('2027-01-01T20:45:00+01:00'), expected);
  for (const bad of ['', null, 0, '2027-01-01', '2027-13-01T00:00:00', '1.1.2027 19:45']) {
    assert.ok(Number.isNaN(parseTime(bad)), String(bad));
  }
});

test('summer time begins and ends: the minutes stay one apart, the shown hour is not ambiguous', () => {
  // 2027-03-28 01:00 UTC: 02:00 CET -> 03:00 CEST.
  assert.equal(slovakTime(parseTime('2027-03-28T00:59:00')), '2027-03-28 01:59 CET');
  assert.equal(slovakTime(parseTime('2027-03-28T01:00:00')), '2027-03-28 03:00 CEST');
  // 2027-10-31 01:00 UTC: 03:00 CEST -> 02:00 CET, 02:30 comes twice.
  assert.equal(slovakTime(parseTime('2027-10-31T00:30:00')), '2027-10-31 02:30 CEST');
  assert.equal(slovakTime(parseTime('2027-10-31T01:30:00')), '2027-10-31 02:30 CET');
  for (const change of ['2027-03-28T01:02:00Z', '2027-10-31T01:02:00Z']) {
    const end = Date.parse(change);
    const found = sensors(
      minutes(11816, end, (i) => ({ t: i, zra_uhrn: 0.1 })),
      end + 2 * MIN,
    );
    assert.deepEqual(found.get('temperature'), { value: 0, time: end });
    assert.equal(found.get('rain-rate').value, 6, 'a window across the change');
  }
});

test('a file dated after the clock is an error of its own, not a measurement', () => {
  assert.throws(
    () => parseFile(dataFile(minutes(11816, T0 + 60 * MIN)), T0),
    (err) => err.kind === 'ahead',
  );
  assert.equal(
    sensors([...minutes(11816, END), record(11816, T0 + 60 * MIN, { t: 30 })]).get('temperature')
      .value,
    -3.4,
  );
});

test('not the expected file, empty, or without a usable value: an error', () => {
  const broken = [null, [], {}, 'x', { data: {} }, dataFile([]), dataFile([null, 1, 'x', {}])];
  broken.push(dataFile([record('__proto__', END, ORDINARY), record(99999, END, ORDINARY)]));
  for (const body of broken) {
    assert.throws(
      () => parseFile(body, T0),
      (err) => err.kind === 'answer',
    );
  }
  assert.equal({}.t, undefined);
});

test('how long each measure stays current', () => {
  const limits = { 'wind-speed': 40, rain: 40, visibility: 40, temperature: 60, pressure: 60 };
  Object.assign(limits, { 'snow-depth': 120, 'soil-temperature-5': 120 });
  for (const [key, max] of Object.entries(limits)) {
    assert.equal(isFresh(key, { value: 1, time: T0 - max * MIN }, T0), true, key);
    assert.equal(isFresh(key, { value: 1, time: T0 - max * MIN - 1 }, T0), false, key);
  }
  const station = {
    id: '11816',
    sensors: new Map([
      ['temperature', { value: 1, time: T0 - 30 * MIN }],
      ['wind-speed', { value: 1, time: T0 - 50 * MIN }],
    ]),
  };
  assert.deepEqual(valuesOf(station, T0), [
    ['temperature', { state: 1 }, T0 - 30 * MIN],
    [FEATURES.MEASURED_AT, { text: '2027-01-15 10:30 CET' }, T0 - 30 * MIN],
  ]);
  assert.deepEqual(valuesOf(undefined, T0), []);
});

test('the stations: bundled list, numbers, names with or without accents', () => {
  assert.ok(CATALOGUE.size >= 95);
  for (const s of CATALOGUE.values()) {
    assert.match(s.id, /^11[0-9]{3}$/);
    assert.ok(s.name.length > 2 && s.latitude > 47.7 && s.latitude < 49.7, s.name);
    assert.ok(s.longitude > 16.8 && s.longitude < 22.6, s.name);
  }
  const ids = (text) => normalizeConfig({ stations: text });
  assert.deepEqual(ids('11816, 11934;Chopok\n11816').ids, ['11816', '11934', '11916']);
  assert.deepEqual(ids('11816 11934').ids, ['11816', '11934']);
  assert.deepEqual(ids('HOLIC, Lomnický štít').ids, ['11800', '11930']);
  assert.deepEqual(ids('Poprad').ids, ['11934'], 'an exact name wins over "Plaveč nad Popradom"');
  assert.deepEqual(ids('Bratislava').unresolved, ['Bratislava'], 'several stations');
  assert.deepEqual(ids('12345, 118160, Paris, ???').unresolved, [
    '12345',
    '118160',
    'Paris',
    '???',
  ]);
  assert.deepEqual(ids('11999').ids, ['11999'], 'a station SHMU may have added');
  const many = Array.from({ length: 11 }, (_, i) => String(11800 + i)).join();
  assert.equal(ids(many).ids.length, 8);
  assert.equal(ids(many).dropped, 3);
  assert.deepEqual(ids(undefined).ids, []);
});

test('the interval: 10 by default, kept between 5 and 20', () => {
  const minutesOf = (poll_interval) => normalizeConfig({ poll_interval }).pollMinutes;
  const cases = [
    [undefined, 10],
    ['', 10],
    [null, 10],
    ['x', 10],
    [5, 5],
    [1, 5],
    ['15', 15],
    [90, 20],
  ];
  for (const [given, expected] of cases) {
    assert.equal(minutesOf(given), expected, String(given));
  }
});

test('the search and the nearest stations', () => {
  assert.deepEqual(
    searchStations('kosice').map((s) => s.id),
    ['11968', '11969'],
  );
  assert.deepEqual(searchStations('  '), []);
  // Bratislava - Košice: about 313 km.
  const km = distanceKm(
    { latitude: 48.1486, longitude: 17.1077 },
    { latitude: 48.7164, longitude: 21.2611 },
  );
  assert.ok(km > 305 && km < 320, String(km));
  const [first, second] = nearestStations({ latitude: 48.17, longitude: 17.11 }, 2);
  assert.equal(first.station.id, '11813');
  assert.ok(first.km < second.km);
});

test('a saturated humidity: 100 to 105 % reads 100, over it unknown', () => {
  for (const [raw, value] of [
    [99.9, 99.9],
    [100, 100],
    [101, 100],
    [105, 100],
    [105.1, undefined],
  ]) {
    assert.equal(one({ t: 1, vlh_rel: raw }).get('humidity')?.value, value, String(raw));
  }
});

test('the bounds: pressure from 600 hPa, 20 mm in a minute, one second of precipitation', () => {
  assert.equal(one({ t: 1, tlak: 600 }).get('pressure').value, 600);
  assert.equal(one({ t: 1, tlak: 599.9 }).get('pressure'), undefined);
  assert.equal(one({ t: 1, zra_uhrn: 20 }).get('rain-rate').value, 1200);
  assert.equal(one({ t: 1, zra_uhrn: 20.1 }).get('rain-rate'), undefined);
  assert.equal(one({ t: 1, zra_trv: 1 }).get('rain').value, 1);
  assert.equal(one({ t: 1, zra_trv: 61 }).get('rain'), undefined);
});

test('a date of another era is not a measurement; only the first 20 000 records are read', () => {
  const old = Date.parse('1999-12-31T23:59:00Z');
  assert.throws(
    () => parseFile(dataFile(minutes(11816, old)), T0),
    (err) => err.kind === 'answer',
  );
  const first = minutes(11816, END);
  const filler = new Array(20_000 - first.length).fill(null);
  const file = dataFile([...first, ...filler, ...minutes(11934, END)]);
  assert.deepEqual([...parseFile(file, T0).keys()], ['11816']);
});

test('the newest time of a station, whatever the order of its sensors', () => {
  const station = (...times) => ({
    sensors: new Map(times.map((time, i) => [`k${i}`, { value: 1, time }])),
  });
  assert.equal(newestTime(station(T0, T0 + 5, T0 + 2)), T0 + 5);
  assert.equal(newestTime(station(T0 + 5, T0)), T0 + 5);
  assert.ok(Number.isNaN(newestTime(station())));
  assert.ok(Number.isNaN(newestTime(undefined)));
});

test('a device is never polled by Gladys', () => {
  const ids = { device: 'd', feature: (key) => `d:${key}` };
  const device = deviceOf({ externalIds: () => ids }, '11816', new Set(['temperature']));
  assert.equal(device.should_poll, false);
});

test('doubtful snow and a stuck detector: no value, the features still offered', () => {
  let station;
  const read = (end, values) => {
    const file = dataFile(minutes(11816, end, { ...ORDINARY, ...values }));
    station = mergeStation(station, parseFile(file, end).get('11816'));
  };
  read(END, { sneh_pokr: 121.8, zra_trv: 60 });
  assert.equal(station.sensors.get('snow-depth'), undefined);
  assert.equal(station.sensors.get('rain').value, 1);
  assert.deepEqual(doubtsOf(station), [['snow-depth', 'checking']]);
  assert.ok(keysOf(station).has('snow-depth'));
  for (let h = 1; h <= 25; h += 1) {
    read(END + h * 60 * MIN, { sneh_pokr: 1.2, zra_trv: 60 });
  }
  assert.equal(station.sensors.get('snow-depth').value, 1.2);
  assert.equal(station.sensors.get('rain'), undefined);
  assert.deepEqual(doubtsOf(station), [['rain', 'doubtful']]);
  assert.ok(keysOf(station).has('rain'));
  // A jump in the newest minute: the minute before it, with its own time.
  const jump = minutes(11816, END, (i) => ({ sneh_pokr: i === 0 ? 121.8 : 0.8 }));
  station = mergeStation(undefined, parseFile(dataFile(jump), T0).get('11816'));
  assert.deepEqual(station.sensors.get('snow-depth'), { value: 0.8, time: END - MIN });
  assert.deepEqual(doubtsOf(station), [['snow-depth', 'doubtful']]);
  // The air temperature is read too (a station without the one at 5 cm).
  station = undefined;
  for (let h = 0; h <= 25; h += 1) {
    read(END + h * 60 * MIN, { t: 15, sneh_pokr: h < 24 ? 3 : 7 });
  }
  assert.deepEqual(doubtsOf(station), [['snow-depth', 'doubtful']]);
  station = undefined;
  for (let h = 0; h <= 25; h += 1) {
    read(END + h * 60 * MIN, { t: 15, tprz: 1, sneh_pokr: h < 24 ? 3 : 7 });
  }
  assert.deepEqual(doubtsOf(station), [], 'the air at 5 cm first');
});

test('the minutes of a file are looked at in order of time, however they are written', () => {
  const file = minutes(11816, END, (i) => ({ ...ORDINARY, sneh_pokr: 3 + i / 10 }));
  const times = (records) =>
    parseFile(dataFile(records), T0)
      .get('11816')
      .minutes.map(({ time }) => time);
  assert.equal(times(file).length, 5);
  assert.deepEqual(times([...file].reverse()), times(file));
});
