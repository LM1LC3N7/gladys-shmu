// -----------------------------------------------------------------------------
// A data file of SHMU -> plain readings, and the Gladys devices and states
// built from them. Pure: `now` is a parameter.
//
// Everything read from the network is data, never a key: the station numbers
// are checked and every lookup goes through a Map or a fixed table.
//
// A station:
//   { id: '11816', sensors: Map(feature key -> { value, time }) }
//   time the measurement instant in ms.
// From a file, also `minutes`: what src/guard.js looks at, minute by minute.
// Kept by the app, also `guard`: its memory.
//
// The fields and their units are the ones SHMU documents
// (.../climate/now/metadata/aws1min-metadata.txt and aws1min_metadata.json,
// both read on 2027-01-01). A field without a documented unit, on whose
// meaning the two files disagree, or for which Gladys has no unit, is not
// read (the list is in TODO.md).
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES as CAT,
  DEVICE_FEATURE_TYPES as TYPES,
  DEVICE_FEATURE_UNITS as UNITS,
} from '@gladysassistant/integration-sdk';
import { CATALOGUE, isStationId } from './config.js';
import {
  ABERRANT_FUTURE,
  DEVICE_TYPE,
  FEATURES,
  FRESH_AIR,
  FRESH_FAST,
  FRESH_SLOW,
  MAX_RECORDS,
  OLDEST_BELIEVED,
  TIME_ZONE,
  WINDOW_MINUTES,
  WINDOW_MIN_MINUTES,
} from './constants.js';
import { newGuard, snowDoubt, watch } from './guard.js';
import { SourceError } from './http.js';

const MINUTE = 60_000;

// --- The features -------------------------------------------------------------------

// `probe`, never `decimal`: an outdoor station is kept out of the room
// temperature of Gladys, whatever room the device is put in.
const temperature = (name, field, fresh, min = -50, max = 60) => ({
  name,
  field,
  fresh,
  category: CAT.TEMPERATURE_SENSOR,
  type: TYPES.TEMPERATURE_SENSOR.PROBE,
  unit: UNITS.CELSIUS,
  min,
  max,
});

/**
 * Every measured feature, in a fixed order. `field`: the field of the file;
 * `min`/`max`: the plausible range of the published value (outside it, a
 * fault, not a measurement); `fieldMax`: the highest plausible value of the
 * field when it is not `max` (a value between the two reads `max`); `fresh`: how long a value counts as current;
 * `window`: how the last minutes are put together (none: the newest minute).
 */
export const MEASURES = new Map([
  // t, 2 m above the ground, °C, minute average.
  [FEATURES.TEMPERATURE, temperature('Temperature', 't', FRESH_AIR)],
  // tprz, 5 cm above the ground, °C, minute average.
  [
    FEATURES.GROUND_TEMPERATURE,
    temperature('Ground temperature (5 cm)', 'tprz', FRESH_AIR, -60, 80),
  ],
  [
    FEATURES.HUMIDITY, // vlh_rel, %, minute average
    {
      name: 'Humidity',
      field: 'vlh_rel',
      fresh: FRESH_AIR,
      category: CAT.HUMIDITY_SENSOR,
      type: TYPES.SENSOR.DECIMAL,
      unit: UNITS.PERCENT,
      min: 0,
      max: 100,
      // A saturated sensor reads a little over 100 (101 and 102 seen).
      fieldMax: 105,
    },
  ],
  [
    // tlak, hPa, minute average: the pressure at the station (716 hPa at
    // 2 600 m), not reduced to sea level.
    FEATURES.PRESSURE,
    {
      name: 'Pressure at the station',
      field: 'tlak',
      fresh: FRESH_AIR,
      category: CAT.PRESSURE_SENSOR,
      type: TYPES.SENSOR.DECIMAL,
      unit: UNITS.HECTO_PASCAL,
      min: 600,
      max: 1100,
    },
  ],
  [
    FEATURES.WIND_SPEED, // vie_pr_rych, m/s, scalar minute average
    {
      name: 'Wind speed (1 min)',
      field: 'vie_pr_rych',
      fresh: FRESH_FAST,
      category: CAT.SPEED_SENSOR,
      type: TYPES.SPEED_SENSOR.DECIMAL,
      unit: UNITS.METER_PER_SECOND,
      min: 0,
      max: 100,
    },
  ],
  [
    FEATURES.WIND_GUST, // vie_max_rych, m/s, minute maximum
    {
      name: 'Wind maximum (5 min)',
      field: 'vie_max_rych',
      fresh: FRESH_FAST,
      window: 'max',
      category: CAT.SPEED_SENSOR,
      type: TYPES.SPEED_SENSOR.DECIMAL,
      unit: UNITS.METER_PER_SECOND,
      min: 0,
      max: 120,
    },
  ],
  [
    // vie_vp_smer, degrees, vector minute average (a scalar average of 359
    // and 1 would give 180).
    FEATURES.WIND_DIRECTION,
    {
      name: 'Wind direction (1 min)',
      field: 'vie_vp_smer',
      fresh: FRESH_FAST,
      category: CAT.ANGLE_SENSOR,
      type: TYPES.SENSOR.DECIMAL,
      unit: UNITS.DEGREE,
      min: 0,
      max: 360,
    },
  ],
  [
    FEATURES.RAIN_RATE, // zra_uhrn, mm, minute sum -> mm/h over the window
    {
      name: 'Precipitation rate (5 min)',
      field: 'zra_uhrn',
      fresh: FRESH_FAST,
      window: 'hourly-rate',
      fieldMax: 20,
      category: CAT.PRECIPITATION_SENSOR,
      type: TYPES.PRECIPITATION_SENSOR.DECIMAL,
      unit: UNITS.MILLIMETER_PER_HOUR,
      min: 0,
      max: 1200,
    },
  ],
  [
    FEATURES.RAIN, // zra_trv, seconds of precipitation in the minute -> yes / no
    {
      name: 'Precipitation detected (5 min)',
      field: 'zra_trv',
      fresh: FRESH_FAST,
      window: 'any',
      fieldMax: 60,
      category: CAT.RAIN_SENSOR,
      type: TYPES.SENSOR.BINARY,
      min: 0,
      max: 1,
    },
  ],
  [
    FEATURES.VISIBILITY, // dohl, m, minute average (meteorological optical range)
    {
      name: 'Visibility',
      field: 'dohl',
      fresh: FRESH_FAST,
      category: CAT.DISTANCE_SENSOR,
      type: TYPES.SENSOR.DECIMAL,
      unit: UNITS.M,
      min: 0,
      max: 100_000,
    },
  ],
  [
    FEATURES.SNOW_DEPTH, // sneh_pokr, cm, minute average
    {
      name: 'Snow depth',
      field: 'sneh_pokr',
      fresh: FRESH_SLOW,
      category: CAT.DISTANCE_SENSOR,
      type: TYPES.SENSOR.DECIMAL,
      unit: UNITS.CM,
      min: 0,
      max: 1000,
    },
  ],
  // t_pod5 ... t_pod100, °C, minute averages.
  [FEATURES.SOIL_5, temperature('Soil temperature (5 cm)', 't_pod5', FRESH_SLOW)],
  [FEATURES.SOIL_10, temperature('Soil temperature (10 cm)', 't_pod10', FRESH_SLOW)],
  [FEATURES.SOIL_20, temperature('Soil temperature (20 cm)', 't_pod20', FRESH_SLOW)],
  [FEATURES.SOIL_50, temperature('Soil temperature (50 cm)', 't_pod50', FRESH_SLOW)],
  [FEATURES.SOIL_100, temperature('Soil temperature (100 cm)', 't_pod100', FRESH_SLOW)],
  [
    FEATURES.SOIL_MOISTURE_10, // vlh_pod10, % by volume, minute average
    {
      name: 'Soil moisture (10 cm)',
      field: 'vlh_pod10',
      fresh: FRESH_SLOW,
      category: CAT.SOIL_MOISTURE_SENSOR,
      type: TYPES.SENSOR.DECIMAL,
      unit: UNITS.PERCENT,
      min: 0,
      max: 100,
    },
  ],
]);

/** Every feature this integration can publish, the time of the measurement included. */
export const FEATURE_DEFS = new Map([
  ...MEASURES,
  [
    FEATURES.MEASURED_AT,
    {
      name: 'Measured at (Slovak time)',
      category: CAT.TEXT,
      type: TYPES.TEXT.TEXT,
      min: 0,
      max: 0,
    },
  ],
]);

/** A number of the file within [min, max], else null (null, text, out of range). */
export const inRange = (value, min, max) =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? value
    : null;

// --- Dates -------------------------------------------------------------------------

/**
 * "2027-01-01T19:45:00" -> ms. SHMU gives no offset, and its metadata says
 * "SEC" (Central European Time), but the values are UTC: on 2027-01-01 the
 * file published at 19:54:59 UTC ended at 19:53, and sunshine was measured at
 * 06:50, 35 minutes before sunrise if that were Slovak time (TODO.md). A date
 * that does carry an offset is read with it.
 */
export function parseTime(text) {
  const match =
    typeof text === 'string'
      ? /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(Z|[+-][0-9]{2}:[0-9]{2})?$/.exec(
          text,
        )
      : null;
  return match ? Date.parse(`${match[1]}${match[2] ?? 'Z'}`) : NaN;
}

/** A measurement date the integration believes: not in the future, not from another era. */
export function believable(time, now) {
  return Number.isFinite(time) && time >= OLDEST_BELIEVED && time <= now + ABERRANT_FUTURE;
}

/** A value recent enough to be published as current. */
export function isFresh(key, sensor, now) {
  return (
    Boolean(sensor) && believable(sensor.time, now) && now - sensor.time <= MEASURES.get(key).fresh
  );
}

const slovakClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'longOffset',
});

/**
 * An instant as a Slovak user reads it, whatever the time zone of the
 * container: "2027-01-01 20:45 CET" (CEST in summer), so the hour is never
 * ambiguous on the night summer time ends.
 */
export function slovakTime(ms) {
  const parts = Object.fromEntries(
    slovakClock.formatToParts(new Date(ms)).map((p) => [p.type, p.value]),
  );
  const zone = parts.timeZoneName === 'GMT+02:00' ? 'CEST' : 'CET';
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} ${zone}`;
}

// --- A data file --------------------------------------------------------------------

/** The value of a windowed measure from the minutes of a station, or undefined. */
function windowed(measure, minutes, end) {
  const values = [];
  for (let i = 0; i < WINDOW_MINUTES; i += 1) {
    const record = minutes.get(end - i * MINUTE);
    const value = inRange(record?.[measure.field], 0, measure.fieldMax ?? measure.max);
    if (value !== null) {
      values.push(value);
    }
  }
  if (values.length < WINDOW_MIN_MINUTES) {
    return undefined;
  }
  switch (measure.window) {
    case 'max':
      return Math.max(...values);
    case 'any':
      return values.some((v) => v > 0) ? 1 : 0;
    default:
      // Minute sums in mm -> mm/h over the minutes received.
      return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 600) / 10;
  }
}

/** The sensors of a station from its minutes: Map(time -> record). */
function sensorsOf(minutes) {
  const times = [...minutes.keys()].sort((a, b) => b - a);
  const sensors = new Map();
  for (const [key, measure] of MEASURES) {
    // The newest minute that has the field.
    const low = measure.window ? 0 : measure.min;
    const high = measure.fieldMax ?? measure.max;
    const time = times.find((t) => inRange(minutes.get(t)[measure.field], low, high) !== null);
    if (time === undefined) {
      continue;
    }
    if (
      key === FEATURES.WIND_DIRECTION &&
      minutes.get(time)[MEASURES.get(FEATURES.WIND_SPEED).field] === 0
    ) {
      continue; // No wind: no direction.
    }
    const value = measure.window
      ? windowed(measure, minutes, time)
      : Math.min(measure.max, minutes.get(time)[measure.field]);
    if (value !== undefined) {
      sensors.set(key, { value, time });
    }
  }
  return sensors;
}

/** What src/guard.js looks at, oldest minute first. */
function watchedMinutes(minutes) {
  const read = (record, key) => {
    const { field, min, max, fieldMax } = MEASURES.get(key);
    return inRange(record[field], min, fieldMax ?? max);
  };
  return [...minutes.entries()]
    .sort(([a], [b]) => a - b)
    .map(([time, record]) => ({
      time,
      depth: read(record, FEATURES.SNOW_DEPTH),
      ground: read(record, FEATURES.GROUND_TEMPERATURE),
      air: read(record, FEATURES.TEMPERATURE),
      detector: read(record, FEATURES.RAIN),
      gauge: read(record, FEATURES.RAIN_RATE),
    }));
}

/**
 * A data file -> Map(id -> station). A record without a station number or a
 * believable date is dropped, so is every value that is not a number in its
 * range. Throws when the file is not the expected one or holds no usable
 * value at all (an empty file is a fault of the source, never "no data").
 */
export function parseFile(body, now) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.data)) {
    throw new SourceError('answer', 'not a data file');
  }
  const byStation = new Map();
  let ahead = 0;
  for (const record of body.data.slice(0, MAX_RECORDS)) {
    const id = typeof record?.ind_kli === 'number' ? String(record.ind_kli) : record?.ind_kli;
    if (!isStationId(id)) {
      continue;
    }
    const time = parseTime(record.minuta);
    if (!believable(time, now)) {
      ahead += time > now ? 1 : 0;
      continue;
    }
    if (!byStation.has(id)) {
      byStation.set(id, new Map());
    }
    byStation.get(id).set(time, record);
  }
  const stations = new Map();
  let values = 0;
  for (const [id, minutes] of byStation) {
    const sensors = sensorsOf(minutes);
    values += sensors.size;
    stations.set(id, { id, sensors, minutes: watchedMinutes(minutes) });
  }
  if (values === 0) {
    throw ahead > 0
      ? new SourceError('ahead', 'measurements dated in the future')
      : new SourceError('answer', 'no usable value in the file');
  }
  return stations;
}

/**
 * A station after a file: the values of `fresh` over the ones of `kept`, never
 * back in time; the snow depth and the detector only as src/guard.js
 * believes them (the last depth believed keeps its own time).
 */
export function mergeStation(kept, fresh) {
  const sensors = new Map(kept?.sensors ?? []);
  for (const [key, sensor] of fresh.sensors) {
    // A value never goes back in time (a station replaying an older one).
    if (!(sensors.get(key)?.time > sensor.time)) {
      sensors.set(key, sensor);
    }
  }
  const guard = watch(kept?.guard ?? newGuard(), fresh.minutes);
  sensors.delete(FEATURES.SNOW_DEPTH);
  if (guard.snow.ref) {
    sensors.set(FEATURES.SNOW_DEPTH, { ...guard.snow.ref });
  }
  if (guard.stuck) {
    sensors.delete(FEATURES.RAIN);
  }
  return { id: fresh.id, sensors, guard };
}

/**
 * The features of a station whose sensor is not believed now: `[key, why]`,
 * why = 'checking' (an ordinary wait) or 'doubtful'.
 */
export function doubtsOf(station) {
  const { guard } = station ?? {};
  const snow = guard ? snowDoubt(guard) : null;
  return [
    ...(snow ? [[FEATURES.SNOW_DEPTH, snow]] : []),
    ...(guard?.stuck ? [[FEATURES.RAIN, 'doubtful']] : []),
  ];
}

/** The newest measurement of a station (ms), or NaN. */
export function newestTime(station) {
  return [...(station?.sensors?.values() ?? [])].reduce(
    (newest, { time }) => (time <= newest ? newest : time),
    NaN,
  );
}

// --- Gladys devices and states ------------------------------------------------------------------

/** The name of a station as Gladys shows it: "Poprad (11934)". */
export function labelOf(id) {
  const name = CATALOGUE.get(id)?.name;
  return name ? `${name} (${id})` : `Station ${id}`;
}

export const idsOf = (gladys, id) => gladys.externalIds(DEVICE_TYPE, id);

/**
 * The Gladys device of a station. `keys` are the feature keys to declare: the
 * ones it has values for, plus every one declared before (a feature that
 * disappears from a device makes the core mark it changed, and "Update"
 * would delete its history), in the fixed order of FEATURE_DEFS.
 */
export function deviceOf(gladys, id, keys) {
  const ids = idsOf(gladys, id);
  return {
    name: labelOf(id),
    external_id: ids.device,
    // The integration reads SHMU at its own pace: Gladys has nothing to poll.
    should_poll: false,
    features: [...FEATURE_DEFS.entries()]
      .filter(([key]) => keys.has(key))
      .map(([key, def]) => ({
        name: def.name,
        external_id: ids.feature(key),
        category: def.category,
        type: def.type,
        ...(def.unit ? { unit: def.unit } : {}),
        min: def.min,
        max: def.max,
        read_only: true,
        has_feedback: false,
        keep_history: key !== FEATURES.MEASURED_AT,
      })),
  };
}

/**
 * The feature keys a station has a sensor for, doubtful or not (measured-at
 * with any of them).
 */
export function keysOf(station) {
  const keys = new Set([...station.sensors.keys(), ...doubtsOf(station).map(([key]) => key)]);
  if (keys.size > 0) {
    keys.add(FEATURES.MEASURED_AT);
  }
  return keys;
}

/**
 * The current values of a station: `[key, { state } | { text }, time]` for
 * every fresh measure, and the measured-at text with the newest of their times.
 */
export function valuesOf(station, now) {
  const values = [];
  let newest = -Infinity;
  for (const key of MEASURES.keys()) {
    const sensor = station?.sensors.get(key);
    if (isFresh(key, sensor, now)) {
      values.push([key, { state: sensor.value }, sensor.time]);
      newest = Math.max(newest, sensor.time);
    }
  }
  if (values.length > 0) {
    values.push([FEATURES.MEASURED_AT, { text: slovakTime(newest) }, newest]);
  }
  return values;
}
