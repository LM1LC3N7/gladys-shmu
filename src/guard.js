// -----------------------------------------------------------------------------
// Two sensors of the stations can be wrong for days while every value is in
// its range: the snow depth and the precipitation detector. What is doubtful is
// unknown: never published, never replaced by 0. Pure: only the measurements
// of the station itself and their own times, no clock.
//
// Snow depth, seen on 2027-01-01: 122 and 0.8 cm in the same minutes, 329 then
// 12 cm, 114.0 cm to the millimetre for a whole day, on thawing lowlands.
//   1. A jump. From one measurement to the next, snow moves by SNOW_STEP at
//      most, plus SNOW_RATE for the time nothing was read (SNOW_GAP_MAX in
//      all). A first value is compared with bare ground. Past that, the new
//      depth is a candidate: taken once it has held for SNOW_CONFIRM without a
//      hole nor another jump, and moved at least once (a real depth varies by
//      a few millimetres; a frozen sensor confirms nothing).
//   2. Warm ground. Over SNOW_STEP of snow is refused when the air 5 cm above
//      the ground stayed at SNOW_WARM_GROUND or more for SNOW_WARM_TIME (the
//      air at 2 m at SNOW_WARM_AIR or more where the other is not measured).
// A faulty sensor that drifts slowly, or holds a false depth while varying a
// little, still passes: the docs say so.
//
// Precipitation detector: 60 s in every minute for DETECTOR_STUCK while the
// gauge measured nothing at all: stuck, until a minute under 60 s.
// -----------------------------------------------------------------------------

import {
  ABERRANT_FUTURE,
  DETECTOR_FULL,
  DETECTOR_STUCK,
  GUARD_HOLE,
  SNOW_CONFIRM,
  SNOW_GAP_MAX,
  SNOW_RATE,
  SNOW_STEP,
  SNOW_WARM_AIR,
  SNOW_WARM_GROUND,
  SNOW_WARM_TIME,
} from './constants.js';

const HOUR = 3_600_000;

/**
 * What is remembered of a station (kept in /data):
 *   last    the newest minute looked at
 *   warm    `{ since, time }` of the warm spell going on, or null
 *   snow    `{ ref, candidate, doubt }`: the last depth believed
 *           `{ value, time }`, the one to confirm `{ value, time, since, moved }`,
 *           and the time of the first doubtful depth since `ref` (0: none)
 *   full    `{ since, time }` of the detector at 60 s with a dry gauge, or null
 *   stuck   the detector is not believed
 */
export const newGuard = () => ({
  last: 0,
  warm: null,
  snow: { ref: null, candidate: null, doubt: 0 },
  full: null,
  stuck: false,
});

/** A spell going on, or a new one when it was not watched for GUARD_HOLE. */
const extend = (spell, time) => ({
  since: spell && time - spell.time <= GUARD_HOLE ? spell.since : time,
  time,
});

/** Whether snow can go from `from` to `depth` in `elapsed` ms. */
const possible = (from, depth, elapsed) =>
  Math.abs(depth - from) <= Math.min(SNOW_GAP_MAX, SNOW_STEP + (SNOW_RATE * elapsed) / HOUR);

function nextSnow(snow, depth, time, warm) {
  const doubt = snow.doubt || time;
  if (warm && depth > SNOW_STEP) {
    return { ref: null, candidate: null, doubt };
  }
  const believed = { ref: { value: depth, time }, candidate: null, doubt: 0 };
  // The time spent on doubtful depths gives no more room to the next one.
  const fromRef = snow.ref
    ? possible(snow.ref.value, depth, doubt - snow.ref.time)
    : possible(0, depth, 0);
  if (fromRef) {
    return believed;
  }
  const held = snow.candidate;
  const same =
    held !== null &&
    time - held.time <= GUARD_HOLE &&
    possible(held.value, depth, time - held.time);
  const candidate = {
    value: depth,
    time,
    since: same ? held.since : time,
    moved: same && (held.moved || depth !== held.value),
  };
  // Bare ground may well read the same 0 for hours.
  const confirmed =
    time - candidate.since >= SNOW_CONFIRM && (candidate.moved || depth <= SNOW_STEP);
  return confirmed ? believed : { ref: snow.ref, candidate, doubt };
}

/**
 * The memory after the minutes of a file, in order of time; the ones already
 * looked at are skipped. A minute: `{ time, depth, ground, air, detector,
 * gauge }`, null for what is unknown.
 */
export function watch(guard, minutes) {
  let { last, warm, snow, full, stuck } = guard;
  for (const { time, depth, ground, air, detector, gauge } of minutes) {
    if (time <= last) {
      continue;
    }
    last = time;
    if (ground !== null || air !== null) {
      const isWarm = ground !== null ? ground >= SNOW_WARM_GROUND : air >= SNOW_WARM_AIR;
      warm = isWarm ? extend(warm, time) : null;
    }
    if (depth !== null) {
      const longWarm =
        warm !== null && time - warm.time <= GUARD_HOLE && time - warm.since >= SNOW_WARM_TIME;
      snow = nextSnow(snow, depth, time, longWarm);
    }
    if (detector !== null && detector < DETECTOR_FULL) {
      full = null;
      stuck = false;
    } else if (gauge > 0) {
      full = null;
    } else if (detector !== null && gauge !== null) {
      full = extend(full, time);
      stuck ||= time - full.since >= DETECTOR_STUCK;
    }
  }
  return { last, warm, snow, full, stuck };
}

// --- /data: never trusted ------------------------------------------------------------

/** A memory read from /data; anything odd in it: a new one (all to confirm again). */
export function loadGuard(raw, now) {
  const isTime = (v) => Number.isFinite(v) && v > 0 && v <= now + ABERRANT_FUTURE;
  const isDepth = (v) => Number.isFinite(v) && v >= 0;
  const spell = (s) => s === null || (isTime(s?.since) && isTime(s.time) && s.since <= s.time);
  const { last, warm, snow, full, stuck } = raw ?? {};
  const valid =
    (last === 0 || isTime(last)) &&
    spell(warm) &&
    spell(full) &&
    typeof stuck === 'boolean' &&
    (snow?.doubt === 0 || isTime(snow?.doubt)) &&
    (snow.ref === null || (isDepth(snow.ref?.value) && isTime(snow.ref.time))) &&
    (snow.candidate === null ||
      (isDepth(snow.candidate?.value) &&
        spell(snow.candidate) &&
        typeof snow.candidate.moved === 'boolean'));
  return valid ? { last, warm, snow, full, stuck } : newGuard();
}
