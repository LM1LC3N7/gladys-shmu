// -----------------------------------------------------------------------------
// The doubtful sensors, minute by minute, with synthetic values: what a faulty
// snow sensor or a stuck precipitation detector gives (the cases seen on
// 2027-01-01), and the real snow that must pass: falling, drifting, melting.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadGuard, newGuard, watch } from '../src/guard.js';
import { MIN, T0 } from './helpers/fixtures.js';

const HOUR = 60 * MIN;
const MINUTE = { depth: null, ground: null, air: null, detector: null, gauge: null };

/** `hours` of reads every `step` minutes; `of(h)`: the minute, h hours after the start. */
function run(guard, hours, of, { from = guard.last || T0, step = 10 } = {}) {
  const seen = [];
  for (let at = step; at <= hours * 60; at += step) {
    guard = watch(guard, [{ ...MINUTE, time: from + at * MIN, ...of(at / 60) }]);
    seen.push({ h: at / 60, ...guard });
  }
  return { guard, seen };
}
/** The published depths of a run: null when doubtful. */
const depths = ({ seen }) => seen.map(({ snow }) => (snow.doubt ? null : snow.ref.value));
/** A real depth is never quite still: a few millimetres. */
const alive = (depth, h) => Math.round((depth + 0.2 * Math.sin(h * 7)) * 10) / 10;
const at = (depth) => run(newGuard(), 13, (h) => ({ depth: alive(depth, h) })).guard;

// --- Real snow ---------------------------------------------------------------------

test('a real snowfall passes from the first flake: 2, 5 and 10 cm/h, drifts, slow reads', () => {
  for (const [rate, step] of [
    [2, 10],
    [5, 5],
    [5, 20],
    [10, 10],
    [10, 20],
  ]) {
    const fall = run(at(0.5), 8, (h) => ({ depth: 0.5 + rate * h, ground: -0.5 }), { step });
    assert.ok(!depths(fall).includes(null), `${rate} cm/h every ${step} min`);
    assert.equal(depths(fall).at(-1), 0.5 + rate * 8);
  }
  // Wind: 4 cm more or less from one read to the next.
  const drift = run(at(60), 6, (h) => ({ depth: 60 + (Math.round(h * 6) % 2 ? 4 : 0) }));
  assert.ok(!depths(drift).includes(null));
});

test('snow on ground warm for days: the air just above it cools first, nothing is lost', () => {
  const warm = run(newGuard(), 72, () => ({ depth: 0, ground: 9, air: 11 }));
  assert.ok(!depths(warm).includes(null), 'bare ground is never doubted');
  const fall = run(warm.guard, 6, (h) => ({ depth: 4 * h, ground: 0.4, air: 0.8 }));
  assert.ok(!depths(fall).includes(null));
  assert.equal(depths(fall).at(-1), 24);
});

test('snow melting in spring passes to the last centimetre, warm afternoons included', () => {
  // 80 cm losing 8 cm a day; up to 9 °C at 5 cm in the afternoon, 1 °C at night.
  const melt = run(at(80), 9.9 * 24, (h) => ({
    depth: Math.max(0, alive(80 - h / 3, h)),
    ground: 4 - 5 * Math.cos((h / 24) * 2 * Math.PI),
    air: 9 - 6 * Math.cos((h / 24) * 2 * Math.PI),
  }));
  assert.ok(!depths(melt).includes(null));
  assert.ok(depths(melt).at(-1) < 2);
  // A mild windy spell, day and night, without a frost: 4 °C over the snow.
  const mild = run(at(40), 60, (h) => ({ depth: alive(40 - h / 2, h), ground: 4, air: 8 }));
  assert.ok(!depths(mild).includes(null));
});

test('a night of snow while nothing was read: 30 cm pass, not more', () => {
  const after = (depth, hours) => {
    const guard = at(10);
    const time = guard.last + hours * HOUR;
    return watch(guard, [{ ...MINUTE, time, depth }]).snow.doubt === 0;
  };
  assert.equal(after(39, 8), true);
  assert.equal(after(42, 8), false, '30 cm at most, however long');
  assert.equal(after(24, 1), true, '5 cm, and 10 cm in an hour');
  assert.equal(after(27, 1), false);
  assert.equal(after(16, 1 / 6), true);
  assert.equal(after(18, 1 / 6), false);
});

// --- A faulty sensor -----------------------------------------------------------------

test('a jump is unknown, and the depth before it still believed when it comes back', () => {
  const jump = run(at(0.7), 9, () => ({ depth: 121.8 }));
  assert.ok(depths(jump).every((d) => d === null));
  const back = run(jump.guard, 1, () => ({ depth: 0.8 }));
  assert.ok(depths(back).every((d) => d === 0.8));
  // A fall is a jump too.
  assert.ok(depths(run(at(85), 5, () => ({ depth: 0.4 }))).every((d) => d === null));
});

test('hours of a false depth give no more room to another one', () => {
  const held = run(at(1), 6, () => ({ depth: 90 })).guard;
  assert.equal(
    watch(held, [{ ...MINUTE, time: held.last + 10 * MIN, depth: 20 }]).snow.ref.value,
    at(1).snow.ref.value,
  );
});

test('a first deep depth, or one after a jump, is believed after 12 hours of steady values', () => {
  for (const start of [newGuard(), at(2)]) {
    const { seen } = run(start, 14, (h) => ({ depth: alive(85, h) }));
    const first = seen.find(({ snow }) => snow.doubt === 0);
    assert.ok(first.h >= 12 && first.h <= 12.5, String(first.h));
    assert.ok(first.snow.ref.value > 84);
  }
  // A thin first depth needs nothing.
  assert.equal(watch(newGuard(), [{ ...MINUTE, time: T0, depth: 4.9 }]).snow.ref.value, 4.9);
  // From deep snow to bare ground (a sensor repaired), which reads the same 0.
  const bare = run(at(85), 13, () => ({ depth: 0 }));
  assert.equal(depths(bare).at(-1), 0);
});

test('a depth that flickers, or has a hole of over 2 hours, starts the 12 hours again', () => {
  const flicker = run(newGuard(), 48, (h) => ({
    depth: Math.round(h * 6) % 30 ? alive(122, h) : 60,
  }));
  assert.ok(depths(flicker).every((d) => d === null));
  const before = run(newGuard(), 11, (h) => ({ depth: alive(85, h) })).guard;
  const hole = run(before, 11, (h) => ({ depth: alive(85, h) }), { from: before.last + 2 * HOUR });
  assert.ok(depths(hole).every((d) => d === null));
});

test('a frozen depth (the same millimetre for days) confirms nothing', () => {
  const frozen = run(newGuard(), 72, () => ({ depth: 114, ground: 2.5, air: 3.9 }));
  assert.ok(depths(frozen).every((d) => d === null));
  // One millimetre, hours ago, is a movement: cold old snow may stay still.
  const still = run(newGuard(), 13, (h) => ({ depth: h < 2 ? 85 : 84.9 }));
  assert.equal(depths(still).at(-1), 84.9);
});

test('deep snow over 5 °C day and night for 24 hours is unknown; the air at 2 m counts from 10 °C', () => {
  for (const [label, heat] of [
    ['at 5 cm', { ground: 5, air: 3 }],
    ['at 2 m alone', { ground: null, air: 10 }],
  ]) {
    const { seen, guard } = run(at(40), 30, (h) => ({ depth: alive(40, h), ...heat }));
    const first = seen.find(({ snow }) => snow.doubt > 0);
    assert.ok(first.h >= 24 && first.h <= 24.5, `${label}: ${first?.h}`);
    assert.equal(guard.snow.ref, null);
    // A cold read ends the spell, not the doubt: 12 hours to confirm.
    const cold = run(guard, 6, (h) => ({ depth: alive(40, h), ground: 0, air: 0 }));
    assert.ok(
      depths(cold).every((d) => d === null),
      label,
    );
  }
  for (const heat of [
    { ground: 4.9, air: 15 },
    { ground: null, air: 9.9 },
  ]) {
    const { seen } = run(at(40), 30, (h) => ({ depth: alive(40, h), ...heat }));
    assert.ok(seen.every(({ snow }) => snow.doubt === 0));
  }
  // One cooler minute, or 2 hours unwatched, and the 24 hours start again.
  const cooler = run(at(40), 40, (h) => ({ depth: alive(40, h), ground: h === 20 ? 4 : 8 }));
  assert.ok(cooler.seen.every(({ snow }) => snow.doubt === 0));
  const spell = run(at(40), 20, (h) => ({ depth: alive(40, h), ground: 8 })).guard;
  const later = run(spell, 20, (h) => ({ depth: alive(40, h), ground: 8 }), {
    from: spell.last + 2 * HOUR,
  });
  assert.ok(later.seen.every(({ snow }) => snow.doubt === 0));
  // The temperatures fall silent: an old spell proves nothing.
  const silent = run(spell, 20, (h) => ({ depth: alive(40, h) }));
  assert.ok(silent.seen.every(({ snow }) => snow.doubt === 0));
});

// --- The precipitation detector --------------------------------------------------------

test('a detector at 60 s with a dry gauge for 24 hours is stuck, until a minute under 60 s', () => {
  const { seen, guard } = run(newGuard(), 26, () => ({ detector: 60, gauge: 0 }));
  const first = seen.find(({ stuck }) => stuck);
  assert.ok(first.h >= 24 && first.h <= 24.5, String(first.h));
  const rain = run(guard, 1, () => ({ detector: 60, gauge: 0.1 })).guard;
  assert.equal(rain.stuck, true, 'rain in the gauge does not repair it');
  for (const detector of [0, 59]) {
    assert.equal(run(guard, 0.2, () => ({ detector, gauge: 0 })).guard.stuck, false);
  }
});

test('drizzle, snow and rain are not a stuck detector', () => {
  const never = (of, options) =>
    assert.ok(run(newGuard(), 72, of, options).seen.every(({ stuck }) => !stuck));
  never((h) => ({ detector: h % 20 === 0 ? 45 : 60, gauge: 0 })); // drizzle, a short pause
  never((h) => ({ detector: 60, gauge: h % 20 === 0 ? 0.01 : 0 })); // light snow
  never(() => ({ detector: 60 })); // no gauge: nothing to compare with
  never(() => ({ detector: 60, gauge: 0 }), { step: 150 }); // holes of over 2 hours
  never(() => ({ gauge: 0 }));
});

// --- Memory -------------------------------------------------------------------------

test('the same minutes again change nothing', () => {
  const guard = at(3);
  const minute = { ...MINUTE, time: guard.last, depth: 90, ground: 9, detector: 60, gauge: 0 };
  assert.deepEqual(watch(guard, [minute, { ...minute, time: guard.last - MIN }]), guard);
});

test('the memory of /data: kept when sound, started again when anything in it is odd', () => {
  const sound = watch(at(3), [
    { ...MINUTE, time: T0 + 20 * HOUR, depth: 90, ground: 9, detector: 60, gauge: 0 },
  ]);
  const now = T0 + 21 * HOUR;
  const copy = () => JSON.parse(JSON.stringify(sound));
  assert.ok(sound.warm && sound.full && sound.snow.ref && sound.snow.candidate);
  assert.deepEqual(loadGuard(copy(), now), sound);
  assert.deepEqual(loadGuard(newGuard(), now), newGuard());
  const future = now + HOUR;
  const broken = [
    (g) => (g.last = future),
    (g) => (g.last = '5'),
    (g) => (g.warm = {}),
    (g) => (g.warm.since = g.warm.time + 1),
    (g) => (g.full.time = future),
    (g) => (g.stuck = 1),
    (g) => (g.snow = null),
    (g) => (g.snow.doubt = -1),
    (g) => (g.snow.ref.value = '3'),
    (g) => (g.snow.ref.time = null),
    (g) => (g.snow.candidate.value = -1),
    (g) => (g.snow.candidate.since = future),
    (g) => (g.snow.candidate.moved = 'yes'),
  ];
  for (const [i, spoil] of broken.entries()) {
    const raw = copy();
    spoil(raw);
    assert.deepEqual(loadGuard(raw, now), newGuard(), `case ${i}`);
  }
  for (const raw of [undefined, null, 'x', [], {}]) {
    assert.deepEqual(loadGuard(raw, now), newGuard());
  }
});
