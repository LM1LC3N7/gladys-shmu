// -----------------------------------------------------------------------------
// The state that must survive a restart of the container, in one JSON file
// under /data (the one writable volume): the instant of the last read (a
// restart loop never reads faster than the interval), the pause after a
// failure, the last values of the chosen stations, the memory of their
// doubtful sensors (src/guard.js) and the measurement instant of
// every value Gladys took (a value is never published twice as new).
//
// The file is data from a previous run, not trusted: every id is checked,
// every number bounded, and nothing of it is ever used as an object key
// (Maps only).
// -----------------------------------------------------------------------------

import * as fsPromises from 'node:fs/promises';
import { dirname } from 'node:path';
import { isStationId } from './config.js';
import { MAX_STATIONS, MAX_STORE_BYTES, PAUSE_MAX, STORE_WRITE_WAIT } from './constants.js';
import { loadGuard } from './guard.js';
import { MEASURES, inRange } from './model.js';

/**
 * The JSON file, read and written asynchronously.
 *
 * `load()` resolves `{ status, value?, code? }`, never throws:
 *   ok          the file was read: `value` is its JSON
 *   missing     no file (a first start)
 *   corrupt     a file that is not JSON (cut), or larger than 1 MB
 *   unreadable  the file is there but cannot be read now (EACCES, EIO, a
 *               directory...): never taken for an empty state
 *
 * `save(value)` writes atomically (a .tmp file, then a rename), one write at a
 * time, the last value wins; it resolves true once written, false on a failure
 * or when the write takes longer than STORE_WRITE_WAIT (it goes on behind).
 */
export class FileStore {
  constructor(path, { fs = fsPromises, logger, timers = globalThis } = {}) {
    this.path = path;
    this.fs = fs;
    this.logger = logger;
    this.timers = timers;
    this.queue = Promise.resolve();
    this.pending = undefined;
    this.warned = new Set();
  }

  warnOnce(kind, text) {
    if (!this.warned.has(kind)) {
      this.warned.add(kind);
      this.logger?.warn?.(text);
    }
  }

  async load() {
    try {
      const stat = await this.fs.stat(this.path);
      if (stat.isDirectory()) {
        return this.unreadable('EISDIR');
      }
      if (stat.size > MAX_STORE_BYTES) {
        this.warnOnce('corrupt', 'State file larger than 1 MB: not read');
        return { status: 'corrupt' };
      }
      const text = await this.fs.readFile(this.path, 'utf8');
      if (Buffer.byteLength(text) > MAX_STORE_BYTES) {
        this.warnOnce('corrupt', 'State file larger than 1 MB: not read');
        return { status: 'corrupt' };
      }
      try {
        return { status: 'ok', value: JSON.parse(text) };
      } catch {
        this.warnOnce('corrupt', 'State file corrupt (not JSON): starting from an empty state');
        return { status: 'corrupt' };
      }
    } catch (err) {
      if (err?.code === 'ENOENT') {
        return { status: 'missing' };
      }
      return this.unreadable(err?.code);
    }
  }

  unreadable(code) {
    const safe = /^[A-Z0-9_]{1,20}$/.test(String(code ?? '')) ? code : 'error';
    this.warnOnce(`read-${safe}`, `State file unreadable (${safe}): read again later`);
    return { status: 'unreadable', code: safe };
  }

  save(value) {
    this.pending = value;
    const write = this.queue.then(async () => {
      if (this.pending === undefined) {
        return true;
      }
      const next = this.pending;
      this.pending = undefined;
      try {
        await this.fs.mkdir(dirname(this.path), { recursive: true });
        const tmp = `${this.path}.tmp`;
        await this.fs.writeFile(tmp, JSON.stringify(next));
        await this.fs.rename(tmp, this.path);
        return true;
      } catch (err) {
        this.warnOnce('write', `State file not written (${err?.code ?? 'error'}): kept in memory`);
        return false;
      }
    });
    this.queue = write.catch(() => false);
    return bounded(write, STORE_WRITE_WAIT, this.timers);
  }

  /** Waits for the writes in progress, never longer than STORE_WRITE_WAIT. */
  flush() {
    return bounded(this.queue, STORE_WRITE_WAIT, this.timers);
  }
}

/** `promise`, or false once `ms` passed. */
function bounded(promise, ms, timers) {
  let timer;
  const late = new Promise((resolve) => {
    timer = timers.setTimeout(() => resolve(false), ms);
  });
  return Promise.race([promise, late]).finally(() => timers.clearTimeout(timer));
}

/** A storage in memory (tests): the same interface as FileStore. */
export function memoryStore(initial, { status } = {}) {
  let value = initial;
  return {
    writes: 0,
    get value() {
      return value;
    },
    async load() {
      if (status) {
        return { status };
      }
      return value === undefined ? { status: 'missing' } : { status: 'ok', value };
    },
    async save(next) {
      this.writes += 1;
      value = JSON.parse(JSON.stringify(next));
      return true;
    },
    async flush() {
      return true;
    },
  };
}

// --- The state, checked -------------------------------------------------------------

const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const time = (v) => (finite(v) !== null && v > 0 ? v : 0);
const list = (v) => (Array.isArray(v) ? v : []);
/** More entries than this in a list of the file are not looked at. */
const MAX_ENTRIES = 1_000;

const station = (s, now) => {
  if (!isStationId(s?.id)) {
    return null;
  }
  const sensors = new Map();
  for (const entry of list(s.sensors).slice(0, MEASURES.size)) {
    const [key, raw, at] = Array.isArray(entry) ? entry : [];
    const measure = MEASURES.get(key);
    const value = measure ? inRange(raw, measure.min, measure.max) : null;
    if (value !== null && time(at) > 0) {
      sensors.set(key, { value, time: at });
    }
  }
  return { id: s.id, sensors, guard: loadGuard(s.guard, now) };
};

/** An empty state. */
export function emptyState() {
  return {
    lastAttemptAt: 0,
    pause: null,
    readings: new Map(),
    published: new Map(),
  };
}

/**
 * A persisted state -> the state, every untrusted part checked. Dates are
 * wall clock (ms): a date in the future (a clock set back, an edited file)
 * is brought to now, so it never shortens a wait.
 */
export function loadState(raw, now) {
  const state = emptyState();
  if (!raw || typeof raw !== 'object' || raw.v !== 1) {
    return state;
  }
  state.lastAttemptAt = time(raw.lastAttemptAt) > 0 ? Math.min(raw.lastAttemptAt, now) : 0;
  const until = time(raw.pause?.until);
  if (until > now) {
    state.pause = {
      // A pause read back is never longer than a fresh one.
      until: Math.min(until, now + PAUSE_MAX),
      since: Math.min(time(raw.pause.since) || now, now),
      streak: Math.min(20, Math.max(1, Math.round(finite(raw.pause.streak) ?? 1))),
    };
  }
  for (const r of list(raw.readings).slice(0, MAX_STATIONS)) {
    const value = station(r, now);
    if (value) {
      state.readings.set(value.id, value);
    }
  }
  for (const entry of list(raw.published).slice(0, MAX_ENTRIES)) {
    const [fid, at] = Array.isArray(entry) ? entry : [];
    if (
      typeof fid === 'string' &&
      /^ext:[a-z0-9-]{1,60}:station:11[0-9]{3}:[a-z0-9-]{1,30}$/.test(fid) &&
      time(at) > 0
    ) {
      state.published.set(fid, Math.min(at, now));
    }
  }
  return state;
}

/** The state -> plain JSON. */
export function saveState(state) {
  return {
    v: 1,
    lastAttemptAt: state.lastAttemptAt,
    pause: state.pause,
    readings: [...state.readings.values()].map((s) => ({
      id: s.id,
      sensors: [...s.sensors.entries()].map(([key, v]) => [key, v.value, v.time]),
      guard: s.guard,
    })),
    published: [...state.published.entries()],
  };
}
