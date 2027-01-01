// -----------------------------------------------------------------------------
// The doubtful sensors, minute by minute, with synthetic values: what a faulty
// snow sensor or a stuck precipitation detector gives (the cases seen on
// 2027-01-01), and the real snow that must pass: falling, drifting, melting.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadGuard, newGuard, snowDoubt, watch } from '../src/guard.js';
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

/** The hour a run is first believed, or undefined; and every depth it believed. */
const firstHour = ({ seen }) => seen.find(({ snow }) => snow.doubt === 0)?.h;
const believed = (ran) => depths(ran).filter((d) => d !== null);

test('a short wrong depth during the 12 hours does not start them again: 60 cm for 10 days', () => {
  // One minute at 75 cm (or at 0) every 10 hours, in files of 5 minutes.
  for (const wrong of [75, 0]) {
    for (const step of [5, 10, 20]) {
      let guard = newGuard();
      let first;
      let count = 0;
      for (let end = step; end <= 240 * 60; end += step) {
        const file = [4, 3, 2, 1, 0].map((i) => ({
          ...MINUTE,
          time: T0 + (end - i) * MIN,
          depth: (end - i) % 600 === 0 ? wrong : alive(60, (end - i) / 60),
        }));
        guard = watch(guard, file);
        if (guard.snow.doubt === 0) {
          first ??= end / 60;
          count += 1;
          assert.ok(Math.abs(guard.snow.ref.value - 60) < 1, 'never the wrong one');
        }
      }
      assert.ok(first >= 12 && first < 12.5, `${wrong} cm, every ${step} min: ${first}`);
      assert.ok(count > (227 * 60) / step - 24, 'believed but for the wrong minutes');
    }
  }
  // 27 minutes in a row, as seen at 11959 on 2026-12-13.
  const long = run(newGuard(), 13, (h) => ({ depth: h > 7 && h < 7.45 ? 75 : alive(60, h) }), {
    step: 1,
  });
  assert.ok(firstHour(long) >= 12 && firstHour(long) < 12.1, String(firstHour(long)));
  // The very first depth is the wrong one: 45 minutes lost, not more.
  const start = run(newGuard(), 14, (h) => ({ depth: h < 0.2 ? 75 : alive(60, h) }));
  assert.ok(firstHour(start) > 12 && firstHour(start) <= 13, String(firstHour(start)));
  // The wrong minute at the very moment the 12 hours end is not the one believed.
  const end = run(
    newGuard(),
    13,
    (h) => ({
      depth: Math.round((h * 60 - 1) % 720) === 0 && h > 1 ? 75 : alive(60, h),
    }),
    { step: 1 },
  );
  assert.equal(end.seen[720].snow.doubt > 0, true, 'the minute of the wrong depth');
  assert.ok(believed(end).length > 50 && believed(end).every((d) => d < 61));
  // Over a depth believed before: its return now and then is a wrong depth too.
  const over = run(at(2), 20, (h) => ({ depth: h === 5 ? 2 : alive(60, h) }));
  assert.ok(believed(over).at(-1) > 59);
});

test('a sensor that flickers between two depths is never believed', () => {
  const never = (label, of, step) => {
    const ran = run(newGuard(), 96, of, { step });
    assert.deepEqual(believed(ran), [], label);
  };
  never('every minute', (h) => ({ depth: Math.round(h * 60) % 2 ? alive(122, h) : 60 }), 1);
  never('1 minute in 10', (h) => ({ depth: Math.round(h * 60) % 10 ? alive(122, h) : 60 }), 1);
  never('40 minutes each', (h) => ({ depth: Math.floor(h * 1.5) % 2 ? alive(122, h) : 60 }));
  never('2 hours each', (h) => ({ depth: Math.floor(h / 2) % 2 ? alive(122, h) : alive(60, h) }));
  // Senica, 2027-01-01: three depths.
  never('three depths', (h) => ({ depth: [328.7, 328.6, 223.2, 24.2][Math.round(h * 6) % 4] }));
  // Between 20 and 12 cm: the fall, short, is not believed in an hour either.
  const near = run(at(20), 48, (h) => ({ depth: Math.round(h * 6) % 2 ? alive(12, h) : 20 }));
  assert.ok(believed(near).every((d) => d === 20));
  // Once steady, about 12 hours from there, whatever came before.
  const noisy = run(newGuard(), 48, (h) => ({
    depth: h < 24 && Math.round(h * 6) % 3 ? 150 - h : alive(60, h),
  }));
  assert.ok(firstHour(noisy) >= 35 && firstHour(noisy) < 37, String(firstHour(noisy)));
});

test('snow that settles by 10 cm at most is believed after an hour, not 12', () => {
  // 11897, 2026-12-13: 14.3 then 8.5 cm in a minute, and back up in 8 hours.
  const settled = run(at(14.3), 9, (h) => ({ depth: alive(8.5 + (5.8 * h) / 9, h) }), { step: 1 });
  const lost = depths(settled).filter((d) => d === null).length;
  assert.ok(lost >= 50 && lost <= 61, `${lost} minutes`);
  const hour = (from, to) => firstHour(run(at(from), 14, (h) => ({ depth: alive(to, h) })));
  assert.ok(hour(60, 50.5) <= 1.2);
  assert.ok(hour(60, 48) >= 12, 'a deeper fall');
  assert.ok(hour(20, 29) >= 12, 'a rise');
  // A minute at 14 cm two hours before is forgotten: it does not delay the next fall.
  const twice = run(at(20), 2, (h) => ({ depth: h < 0.02 ? 14 : alive(17, h) }), { step: 1 }).guard;
  const second = firstHour(run(twice, 3, (h) => ({ depth: alive(11, h) }), { step: 1 }));
  assert.ok(second <= 1.1, String(second));
  // One wrong minute in that hour delays it, and no more.
  const wrong = run(at(20), 4, (h) => ({ depth: h > 0.5 && h < 0.52 ? 70 : alive(12, h) }), {
    step: 1,
  });
  assert.ok(firstHour(wrong) < 1.2, String(firstHour(wrong)));
});

test('a false fall held for hours: never bare ground, and the real depth is back at once', () => {
  // 8 cm, 0 for 2 hours, 8 cm again: the 0 is never given.
  const bare = run(at(8), 4, (h) => ({ depth: h < 2 ? 0 : alive(8, h) }));
  assert.ok(believed(bare).every((d) => d > 7));
  assert.equal(firstHour(bare), 2);
  assert.ok(firstHour(run(at(8), 14, () => ({ depth: 0 }))) >= 12, 'a real bare ground');
  // 14 cm, 6 for 2 hours, 14 again: believed after an hour, then back in one read.
  const low = run(at(14), 4, (h) => ({ depth: alive(h < 2 ? 6 : 14, h) }));
  const at2h = depths(low)[11];
  assert.ok(at2h > 13, `${at2h}`);
  assert.ok(believed(low).some((d) => d < 7));
  // Twelve hours after the fall, a rise is a jump again.
  const late = run(at(14), 16, (h) => ({ depth: alive(h < 14 ? 6 : 14, h) }));
  assert.equal(depths(late).at(-1), null);
});

test('a first depth of 12 cm waits too', () => {
  const ran = run(newGuard(), 11, (h) => ({ depth: alive(12, h) }));
  assert.equal(firstHour(ran), undefined);
});

test('said of the snow: checked while an ordinary wait lasts, doubtful for a jump or a fault', () => {
  const said = (ran) => ran.seen.map((guard) => snowDoubt(guard));
  const healthy = said(run(newGuard(), 13, (h) => ({ depth: alive(60, h) })));
  assert.equal(healthy[0], 'checking');
  assert.ok(healthy.every((s, i) => s === (i < 72 ? 'checking' : null)));
  const frozen = said(run(newGuard(), 20, () => ({ depth: 114 })));
  assert.equal(frozen.lastIndexOf('checking'), 13 * 6, '13 hours after the first depth');
  assert.equal(frozen.at(-1), 'doubtful');
  assert.ok(said(run(at(2), 5, () => ({ depth: 122 }))).every((s) => s === 'doubtful'));
  assert.equal(
    said(run(at(14.3), 0.5, () => ({ depth: 8.5 }), { step: 1 }))[0],
    'checking',
    'it settles',
  );
  // Warm ground, then the cold: an ordinary wait again. So is one after an outage.
  const warm = run(newGuard(), 30, (h) => ({ depth: alive(40, h), ground: 8 }));
  assert.equal(said(warm).at(-1), 'doubtful');
  const cold = run(warm.guard, 11, (h) => ({ depth: alive(40, h), ground: 0 }));
  assert.ok(said(cold).every((s) => s === 'checking'));
  const before = run(newGuard(), 8, (h) => ({ depth: alive(60, h) })).guard;
  const after = run(before, 11, (h) => ({ depth: alive(60, h) }), { from: before.last + 9 * HOUR });
  assert.ok(said(after).every((s) => s === 'checking'));
});

test('a hole of over 2 hours starts the 12 hours again', () => {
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
  const dry = run(rain, 1, () => ({ detector: 60, gauge: 0 })).guard;
  assert.equal(dry.stuck, true, 'nor does the dry gauge after it');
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
  sound.snow.before = { value: 12, time: T0 + HOUR };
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
    (g) => (g.snow.before.value = -1),
    (g) => (g.snow.before.time = future),
    (g) => delete g.snow.before,
    (g) => (g.snow.candidate.value = -1),
    (g) => (g.snow.candidate.since = future),
    (g) => (g.snow.candidate.moved = 'yes'),
    (g) => (g.snow.candidate.odd = -1),
    (g) => delete g.snow.candidate.odd,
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
