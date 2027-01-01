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
//      depth is a candidate, and there is one rule: it is believed after
//      SNOW_CONFIRM of which other depths took no more than 1/SNOW_ODD in all.
//      So a short wrong measurement costs nothing, and a sensor that flickers
//      between two depths never passes.
//      It must also have moved once (a real depth varies by a few millimetres;
//      a frozen sensor confirms nothing). A fall of SNOW_DROP at most (snow
//      that settles) waits SNOW_DROP_CONFIRM only, unless it lays the ground
//      bare; the depth before it is believed at once for SNOW_CONFIRM more.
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
  SNOW_BARE,
  SNOW_CHECKING,
  SNOW_CONFIRM,
  SNOW_DROP,
  SNOW_DROP_CONFIRM,
  SNOW_GAP_MAX,
  SNOW_ODD,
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
 *   snow    `{ ref, before, candidate, doubt }`: the last depth believed
 *           `{ value, time }`; the one before a settling `{ value, time }`
 *           (`time`: when the settling was believed); the one to confirm `{ value, time, since, moved,
 *           odd }` (`time`: the last depth looked at; `odd`: the ms spent on
 *           other depths); the time of the first doubtful depth (0: none)
 *   full    `{ since, time }` of the detector at 60 s with a dry gauge, or null
 *   stuck   the detector is not believed
 */
export const newGuard = () => ({
  last: 0,
  warm: null,
  snow: { ref: null, before: null, candidate: null, doubt: 0 },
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

/** Whether `depth` is a settling of the depth believed last. */
const settles = (ref, depth) =>
  ref !== null && depth <= ref.value && ref.value - depth <= SNOW_DROP && depth >= SNOW_BARE;

/** The candidate after one more depth; `isRef`: that depth is the one believed. */
function nextCandidate(held, depth, time, isRef) {
  const fresh = isRef ? null : { value: depth, time, since: time, moved: false, odd: 0 };
  if (held === null || time - held.time > GUARD_HOLE) {
    return fresh;
  }
  if (!isRef && possible(held.value, depth, time - held.time)) {
    return { ...held, value: depth, time, moved: held.moved || depth !== held.value };
  }
  const odd = held.odd + time - held.time;
  return odd > SNOW_CONFIRM / SNOW_ODD ? fresh : { ...held, time, odd };
}

function nextSnow({ ref, before, candidate: held, doubt: since }, depth, time, warm) {
  // Without a depth believed before, a wait that starts again after a hole (or
  // a warm spell) is a new one.
  const again = ref === null && (held === null || time - held.time > GUARD_HOLE);
  const doubt = again ? time : since || time;
  if (warm && depth > SNOW_STEP) {
    return { ref: null, before: null, candidate: null, doubt };
  }
  const believed = { value: depth, time };
  // Back to the depth before a settling: that fall was a fault.
  const isBack =
    before !== null && time - before.time <= SNOW_CONFIRM && possible(before.value, depth, 0);
  const isRef = isBack || (ref !== null && possible(ref.value, depth, doubt - ref.time));
  const candidate = nextCandidate(held, depth, time, isRef);
  if (isRef) {
    return { ref: believed, before, candidate, doubt: 0 };
  }
  // Bare ground needs nothing when it comes first, not in the middle of a wait.
  if (ref === null && candidate.value === depth && possible(0, depth, 0)) {
    return { ref: believed, before: null, candidate: null, doubt: 0 };
  }
  const settled = settles(ref, depth);
  const waited = time - candidate.since;
  const confirmed =
    candidate.value === depth &&
    waited >= (settled ? SNOW_DROP_CONFIRM : SNOW_CONFIRM) &&
    candidate.odd <= waited / SNOW_ODD &&
    // Bare ground may well read the same 0 for hours.
    (candidate.moved || depth <= SNOW_STEP);
  if (!confirmed) {
    return { ref, before, candidate, doubt };
  }
  const left = settled ? { value: ref.value, time } : null;
  return { ref: believed, before: left, candidate: null, doubt: 0 };
}

/**
 * What to say of the snow depth: null (believed), 'checking' (a first depth,
 * or snow that settles, waits as any healthy one does) or 'doubtful' (a jump,
 * warm ground, or a wait that lasts too long: a frozen or flickering sensor).
 */
export function snowDoubt({ last, snow: { ref, candidate, doubt } }) {
  if (doubt === 0) {
    return null;
  }
  const ordinary = candidate !== null && (ref === null || settles(ref, candidate.value));
  return ordinary && last - doubt <= SNOW_CHECKING ? 'checking' : 'doubtful';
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
  const isAmount = (v) => Number.isFinite(v) && v >= 0;
  const isDepth = (d) => d === null || (isAmount(d?.value) && isTime(d.time));
  const spell = (s) => s === null || (isTime(s?.since) && isTime(s.time) && s.since <= s.time);
  const { last, warm, snow, full, stuck } = raw ?? {};
  const valid =
    (last === 0 || isTime(last)) &&
    spell(warm) &&
    spell(full) &&
    typeof stuck === 'boolean' &&
    (snow?.doubt === 0 || isTime(snow?.doubt)) &&
    isDepth(snow.ref) &&
    isDepth(snow.before) &&
    (snow.candidate === null ||
      (isAmount(snow.candidate?.value) &&
        spell(snow.candidate) &&
        typeof snow.candidate.moved === 'boolean' &&
        isAmount(snow.candidate.odd)));
  return valid ? { last, warm, snow, full, stuck } : newGuard();
}
