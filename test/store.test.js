// -----------------------------------------------------------------------------
// /data: the file store (missing, corrupt, too large, unreadable, a directory,
// a failed or slow write) and the checks of what it gives back.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newGuard } from '../src/guard.js';
import { FileStore, emptyState, loadState, saveState } from '../src/store.js';
import { PAUSE_MAX } from '../src/constants.js';
import { FEATURE_DEFS, MEASURES } from '../src/model.js';
import { T0, until } from './helpers/fixtures.js';
import { testClock } from './kit/index.mjs';

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'shmu-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const failing = (code, method = 'readFile') => ({
  ...fs,
  [method]: async () => {
    throw Object.assign(new Error(code), { code });
  },
});

test('missing, written, read back', async (t) => {
  const dir = await tempDir(t);
  const store = new FileStore(join(dir, 'sub', 'state.json'));
  assert.deepEqual(await store.load(), { status: 'missing' });
  assert.equal(await store.save({ v: 1, a: 1 }), true);
  assert.deepEqual(await store.load(), { status: 'ok', value: { v: 1, a: 1 } });
});

test('a cut JSON, or a file over 1 MB: corrupt (an empty state may be written over it)', async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, 'state.json');
  await fs.writeFile(path, '{"v":1,"lastAt');
  assert.equal((await new FileStore(path).load()).status, 'corrupt');
  await fs.writeFile(path, `{"v":1,"x":"${'a'.repeat(1024 * 1024)}"}`);
  assert.equal((await new FileStore(path).load()).status, 'corrupt');
});

test('unreadable now (EACCES, EIO, a directory): never taken for an empty state', async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, 'state.json');
  await fs.writeFile(path, '{"v":1}');
  for (const code of ['EACCES', 'EIO']) {
    const result = await new FileStore(path, { fs: failing(code) }).load();
    assert.deepEqual(result, { status: 'unreadable', code });
  }
  assert.equal(
    (await new FileStore(path, { fs: failing('EIO', 'stat') }).load()).status,
    'unreadable',
  );
  await fs.mkdir(join(dir, 'adir'));
  assert.deepEqual(await new FileStore(join(dir, 'adir')).load(), {
    status: 'unreadable',
    code: 'EISDIR',
  });
  // An odd error code is never echoed as is.
  const odd = await new FileStore(path, { fs: failing('bad code\nwith a line') }).load();
  assert.equal(odd.code, 'error');
});

test('a failed write resolves false; a slow one false after 2 s, and goes on behind', async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, 'state.json');
  assert.equal(
    await new FileStore(path, { fs: failing('ENOSPC', 'writeFile') }).save({ v: 1 }),
    false,
  );
  const clock = testClock();
  let release;
  const slow = {
    ...fs,
    writeFile: (...args) =>
      new Promise((resolve) => {
        release = () => resolve(fs.writeFile(...args));
      }),
  };
  const store = new FileStore(path, { fs: slow, timers: clock.timers });
  const saved = store.save({ v: 1, n: 1 });
  store.save({ v: 1, n: 2 });
  await until(() => release !== undefined);
  await clock.advance(2_000);
  assert.equal(await saved, false);
  // Both values were queued before the write started: one write, the last value.
  release();
  await store.flush();
  assert.deepEqual(
    JSON.parse(await fs.readFile(path, 'utf8')),
    { v: 1, n: 2 },
    'the last value wins',
  );
});

test('the state read back is checked: dates, pause, ids, keys, ranges', () => {
  const H = 3_600_000;
  const state = loadState(
    {
      v: 1,
      lastAttemptAt: T0 + H,
      pause: { until: T0 + 48 * H, since: T0 + H, streak: 99 },
      readings: [
        {
          id: '11816',
          sensors: [
            ['temperature', 1.2, T0],
            ['humidity', 'x', T0],
            ['nope', 1, T0],
            ['snow-depth', 5, 0],
          ],
        },
        { id: '41001', sensors: [] },
        { id: '__proto__', sensors: [] },
        { id: '11934', sensors: [['temperature', 99, T0]] },
      ],
      published: [
        ['ext:shmu:station:11816:temperature', T0],
        ['ext:shmu:station:11816:snow-depth', T0 + H],
        ['ext:shmu:station:11816:temperature\nx', T0],
        ['__proto__', T0],
      ],
    },
    T0,
  );
  assert.equal(state.lastAttemptAt, T0, 'a date in the future is brought to now');
  assert.deepEqual(state.pause, { until: T0 + PAUSE_MAX, since: T0, streak: 20 });
  assert.deepEqual([...state.readings.keys()], ['11816', '11934']);
  assert.deepEqual([...state.readings.get('11816').sensors.keys()], ['temperature']);
  assert.equal(state.readings.get('11934').sensors.size, 0, 'out of range');
  assert.deepEqual(
    [...state.published],
    [
      ['ext:shmu:station:11816:temperature', T0],
      ['ext:shmu:station:11816:snow-depth', T0],
    ],
  );
  for (const bad of [{ v: 2 }, null, [], 'x', { v: 1, readings: {}, pause: 3 }]) {
    assert.deepEqual(loadState(bad, T0), emptyState());
  }
  // A pause already over is dropped.
  assert.equal(loadState({ v: 1, pause: { until: T0 - 1, streak: 2 } }, T0).pause, null);
});

test('saveState and loadState agree, every feature included', () => {
  const state = emptyState();
  state.lastAttemptAt = T0;
  state.pause = { until: T0 + 60_000, since: T0 - 5, streak: 1 };
  const sensors = new Map([...MEASURES].map(([key, m]) => [key, { value: m.max, time: T0 }]));
  const depth = { value: 90, time: T0, since: T0 - 5, moved: true, odd: 60_000 };
  const guard = { ...newGuard(), last: T0, stuck: true };
  guard.snow = { ref: { value: 1, time: T0 - 9 }, before: null, candidate: depth, doubt: T0 - 5 };
  state.readings.set('11816', { id: '11816', sensors, guard });
  for (const key of FEATURE_DEFS.keys()) {
    state.published.set(`ext:shmu:station:11816:${key}`, T0);
  }
  const back = loadState(JSON.parse(JSON.stringify(saveState(state))), T0 + 1);
  assert.deepEqual(back, state);
});
