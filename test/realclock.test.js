// -----------------------------------------------------------------------------
// The real clock, sped up 5 000 times: the reads come one interval apart
// (10 minutes), never sooner, and the app leaves no timer behind once stopped.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { ShmuApp } from '../src/app.js';
import { memoryStore } from '../src/store.js';
import { measurePeriod, realClock, spyOn } from './kit/index.mjs';
import { defaultFile, fakeShmu, quiet } from './helpers/fixtures.js';

test('real clock: one read per interval', async (t) => {
  const clock = realClock({ speed: 5_000 });
  const net = fakeShmu(clock, () => defaultFile(clock.now() - 300_000));
  const gladys = createFakeGladys({ selector: 'shmu' });
  await gladys.connect();
  const app = new ShmuApp({
    gladys,
    logger: quiet,
    now: clock.now,
    monotonic: clock.monotonic,
    timers: clock.timers,
    store: memoryStore(),
    fetchImpl: net.fetchImpl,
  });
  t.after(async () => {
    await app.shutdown();
    clock.close();
  });
  const spy = spyOn(app, 'read', clock);
  await app.init();
  await app.start({ stations: '11816' });
  // The checks run every 15 s: a read comes 10 minutes after the previous one,
  // never sooner; a loaded machine only makes it later (a real millisecond
  // late is 5 simulated seconds: the upper bound has room).
  const gaps = await measurePeriod(spy, {
    count: 4,
    period: 600_000,
    // The instants are noted just after the decision: 1 ms of real time of room.
    min: 595_000,
    max: 1_200_000,
  });
  assert.equal(gaps.length, 3);
  assert.equal(net.reads.length, spy.calls.length);
});
