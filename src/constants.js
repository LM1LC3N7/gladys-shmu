// -----------------------------------------------------------------------------
// Endpoints, pacing, bounds and the keys users store (manifest keys, device
// type, feature keys): the keys are forever, never rename them.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';

// The package name is the repository name; the version follows the Release
// workflow (package.json): never written by hand in the code.
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/**
 * The folder of the 1-minute measurements of the automatic stations: one
 * sub-folder per day, one file every 5 minutes holding every station (about
 * 310 KB). There is no "latest" file: the folder of the day is listed first.
 */
export const DATA_URL = 'https://opendata.shmu.sk/meteorology/climate/now/data/';

/** An open-data operator looks for this in its logs before blocking a client. */
export const USER_AGENT = `${pkg.name}/${pkg.version} (+https://github.com/LM1LC3N7/${pkg.name})`;

/** One request, body included. */
export const HTTP_TIMEOUT = 20_000;

/** The most a data file may weigh (about 310 KB in January 2027). */
export const MAX_BODY = 4 * 1024 * 1024;
/** The most the page listing a day may weigh (about 75 KB for 288 files). */
export const MAX_LISTING = 1024 * 1024;
/** The most of an error answer that is read (then dropped). */
export const MAX_ERROR_BODY = 64 * 1024;
/** The most records of a file that are looked at (about 530 in January 2027). */
export const MAX_RECORDS = 20_000;

/**
 * At most this many stations: a station has up to 18 features, and Gladys
 * takes 300 states a minute from an integration (8 x 18 x 2 publications).
 */
export const MAX_STATIONS = 8;
/** States per request to Gladys (the SDK refuses more than 100). */
export const STATES_PER_REQUEST = 100;

/** The read interval, in minutes: 5 at least, the pace of the source. */
export const MIN_POLL_MINUTES = 5;
export const MAX_POLL_MINUTES = 20;

/** How often the integration checks what is due. */
export const TICK = 15_000;

/**
 * A failed read (429, 5xx, a network failure, an unreadable answer): the next
 * one waits 10 minutes, doubling at each failure in a row, never longer than 6
 * hours; never shorter than a Retry-After either (capped to 6 hours too).
 */
export const PAUSE_BASE = 10 * 60_000;
export const PAUSE_MAX = 6 * 60 * 60_000;

/**
 * An outage is shown in the status after this many failures in a row AND this
 * long since the first one; sooner when no value is current any more.
 */
export const OUTAGE_FAILURES = 3;
export const OUTAGE_AFTER = 25 * 60_000;

/** Wind, rain and visibility change fast: current for 40 minutes. */
export const FRESH_FAST = 40 * 60_000;
/** Air temperature, humidity and pressure: current for 1 hour. */
export const FRESH_AIR = 60 * 60_000;
/** Snow depth and soil: current for 2 hours. */
export const FRESH_SLOW = 2 * 60 * 60_000;

/**
 * A new measurement made within this is published as a live state (a scene
 * may react to it); an older one, or any value published again (a device just
 * created, a reconnection), carries its measurement date (`created_at`).
 */
export const LIVE_WINDOW = 40 * 60_000;
/** A measurement this far ahead of the clock is aberrant. */
export const ABERRANT_FUTURE = 10 * 60_000;
/** No measurement before this date is believed (a zero epoch, a year 1900...). */
export const OLDEST_BELIEVED = Date.parse('2000-01-01T00:00:00Z');

/** The gust and the rain are taken over this window, up to the newest minute. */
export const WINDOW_MINUTES = 5;
/** ... and only when at least this many minutes of it were received. */
export const WINDOW_MIN_MINUTES = 3;

/** The test and search buttons answer within this. */
export const TEST_DEADLINE = 50_000;

/** How many stations the search shows, and around each house. */
export const SEARCH_SHOWN = 15;
export const NEAREST_SHOWN = 5;
export const MAX_HOUSES = 5;

/** The configuration could not be read from Gladys: tried again after 1 minute, doubling up to 30. */
export const CONFIG_RETRY_MIN = 60_000;
export const CONFIG_RETRY_MAX = 30 * 60_000;

/** /data: an unreadable state file is read again after this, one read at a time. */
export const STORE_RETRY = 10_000;
/** /data: a state file larger than this is not read. */
export const MAX_STORE_BYTES = 1024 * 1024;
/** /data: a write is never awaited longer than this. */
export const STORE_WRITE_WAIT = 2_000;
/** /data: a read is never awaited longer than this (then tried again). */
export const STORE_READ_WAIT = 5_000;

/** The time zone of the day folders, and of the dates shown to the user. */
export const TIME_ZONE = 'Europe/Bratislava';

/** The device type of the external ids (`ext:<selector>:station:<number>`). */
export const DEVICE_TYPE = 'station';

/** Feature keys (part of the external ids: forever). */
export const FEATURES = {
  TEMPERATURE: 'temperature',
  GROUND_TEMPERATURE: 'ground-temperature',
  HUMIDITY: 'humidity',
  PRESSURE: 'pressure',
  WIND_SPEED: 'wind-speed',
  WIND_GUST: 'wind-gust',
  WIND_DIRECTION: 'wind-direction',
  RAIN_RATE: 'rain-rate',
  RAIN: 'rain',
  VISIBILITY: 'visibility',
  SNOW_DEPTH: 'snow-depth',
  SOIL_5: 'soil-temperature-5',
  SOIL_10: 'soil-temperature-10',
  SOIL_20: 'soil-temperature-20',
  SOIL_50: 'soil-temperature-50',
  SOIL_100: 'soil-temperature-100',
  SOIL_MOISTURE_10: 'soil-moisture-10',
  MEASURED_AT: 'measured-at',
};

/** Manifest `actions` keys. */
export const ACTIONS = {
  TEST: 'test_connection',
  SEARCH: 'search_stations',
};
