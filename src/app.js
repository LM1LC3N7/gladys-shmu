// -----------------------------------------------------------------------------
// The integration itself: the stations to read, when the newest file of SHMU
// is downloaded, the Gladys devices and states built from it, the connection
// status and the two buttons. index.js only wires the SDK handlers to it.
//
// Pacing: one read per interval (5 minutes at least, the pace of the source)
// for every station together, whatever happens. A failure pauses the next
// read (10 minutes, doubling up to 6 hours, never shorter than a
// Retry-After); a restart never reads sooner (the instant of the read is
// written to /data before it starts); a reconnection to Gladys, a new
// configuration, the test button never read sooner either. The houses are
// spread by the second each one started at: nothing is tied to the hour.
//
// Two clocks: `now` (wall clock) dates the measurements and what /data keeps;
// `monotonic` paces the reads and the pauses, so that a wall clock set back or
// forward never stops nor hurries them.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import {
  CATALOGUE,
  nearestStations,
  normalizeConfig,
  searchStations,
  searchable,
} from './config.js';
import {
  CONFIG_RETRY_MAX,
  CONFIG_RETRY_MIN,
  FEATURES,
  LIVE_WINDOW,
  MAX_HOUSES,
  MAX_STATIONS,
  MAX_UNMERGED,
  NEAREST_SHOWN,
  OUTAGE_AFTER,
  OUTAGE_FAILURES,
  PAUSE_BASE,
  PAUSE_MAX,
  SEARCH_SHOWN,
  STATES_PER_REQUEST,
  STORE_READ_WAIT,
  STORE_RETRY,
  TEST_DEADLINE,
  TICK,
} from './constants.js';
import { SourceError, fetchNewest } from './http.js';
import { ATTRIBUTION, T, doubtText, reason, valueText } from './i18n.js';
import {
  FEATURE_DEFS,
  deviceOf,
  doubtsOf,
  idsOf,
  keysOf,
  labelOf,
  mergeStation,
  newestTime,
  parseFile,
  valuesOf,
} from './model.js';
import { emptyState, loadState, memoryStore, saveState } from './store.js';

const defaultTimers = { setInterval, clearInterval, setTimeout, clearTimeout };

/** A status or an answer is never longer than this (per language). */
const MAX_TEXT = 3000;

export class ShmuApp {
  constructor({
    gladys,
    logger = createLogger({ name: 'shmu' }),
    now = Date.now,
    monotonic = () => performance.now(),
    timers = defaultTimers,
    store = memoryStore(),
    fetchImpl = (...args) => globalThis.fetch(...args),
  }) {
    this.gladys = gladys;
    this.logger = logger;
    this.now = now;
    this.monotonic = monotonic;
    this.timers = timers;
    this.store = store;
    this.fetchImpl = fetchImpl;
    this.state = emptyState();
    /** Until /data is read: the minutes src/guard.js looked at, by station. */
    this.unmerged = new Map();
    /** pending (not read yet) | ok (read, or no file) | corrupt | unreadable. */
    this.storeStatus = 'pending';
    this.storeLoading = false;
    this.storeTimer = undefined;
    this.bornMono = monotonic();
    /** Monotonic instant of the last read started (undefined: none known). */
    this.lastAttemptMono = undefined;
    /** After a failure: `{ due, since (monotonic), streak }`, streak = failures in a row. */
    this.pause = null;
    this.streak = 0;
    this.lastError = undefined;
    this.lastOkAt = 0;
    this.config = normalizeConfig();
    this.stations = [];
    /** False until start() gave the configuration: /data keeps every reading till then. */
    this.configured = false;
    /** The stations and the key of the last good file, in memory only. */
    this.lastFile = undefined;
    this.lastKey = undefined;
    this.missing = new Set();
    this.generation = 0;
    this.interval = undefined;
    this.retryTimer = undefined;
    this.retryDelay = 0;
    this.chain = Promise.resolve();
    this.queuedTick = undefined;
    this.lastStatus = undefined;
    this.lastDiscovered = undefined;
    this.closed = false;
  }

  intervalMs() {
    return this.config.pollMinutes * 60_000;
  }

  // --- /data ---------------------------------------------------------------------

  /**
   * Read the state file. A file that cannot be read now (not a missing one)
   * is read again 10 s later, one read at a time, and is never taken for an
   * empty state: nothing is written over it meanwhile.
   */
  async loadStore() {
    if (this.storeLoading || this.closed || this.storeStatus === 'ok') {
      return;
    }
    this.storeLoading = true;
    let result;
    try {
      result = await this.store.load();
    } catch {
      result = { status: 'unreadable' };
    } finally {
      this.storeLoading = false;
    }
    if (this.closed) {
      return;
    }
    if (result.status === 'ok' || result.status === 'missing') {
      this.merge(result.status === 'ok' ? loadState(result.value, this.now()) : emptyState());
      this.storeStatus = 'ok';
      void this.persist();
      void this.enqueue(async (generation) => {
        if (generation === 0) {
          // Not started yet (no configuration): start() does the rest.
          return;
        }
        await this.publishDiscovered(generation);
        await this.publishStates(generation);
        await this.readIfDue(generation);
        await this.refreshStatus(generation);
      });
    } else if (result.status === 'corrupt') {
      // Not JSON, or too large: nothing to keep, it may be written over.
      this.storeStatus = 'corrupt';
      this.unmerged.clear();
    } else {
      this.storeStatus = 'unreadable';
      this.storeTimer = this.timers.setTimeout(() => {
        this.storeTimer = undefined;
        void this.loadStore();
      }, STORE_RETRY);
    }
  }

  /** The state read late from /data, merged into what this run already did. */
  merge(kept) {
    const wall = this.now();
    const mono = this.monotonic();
    if (kept.lastAttemptAt > 0) {
      const at = mono - (wall - kept.lastAttemptAt);
      if (this.lastAttemptMono === undefined || at > this.lastAttemptMono) {
        this.lastAttemptMono = at;
        this.state.lastAttemptAt = kept.lastAttemptAt;
      }
    }
    if (kept.pause) {
      const due = mono + Math.min(PAUSE_MAX, kept.pause.until - wall);
      if (!this.pause || due > this.pause.due) {
        this.pause = {
          due,
          since: Math.min(mono - (wall - kept.pause.since), this.pause?.since ?? Infinity),
          streak: Math.max(kept.pause.streak, this.pause?.streak ?? 0),
        };
        this.streak = Math.max(this.streak, this.pause.streak);
      }
    }
    for (const [id, station] of kept.readings) {
      // The memory of the sensors goes on from /data: what this run read since
      // is looked at again after it.
      const read = this.state.readings.get(id);
      const minutes = this.unmerged.get(id) ?? [];
      this.state.readings.set(id, read ? mergeStation(station, { ...read, minutes }) : station);
    }
    this.unmerged.clear();
    for (const [fid, at] of kept.published) {
      if (!(this.state.published.get(fid) >= at)) {
        this.state.published.set(fid, at);
      }
    }
  }

  /** The state as /data keeps it (wall clock dates). */
  snapshot() {
    const wall = this.now();
    const mono = this.monotonic();
    // Before start() the configuration is not known: what /data kept stays
    // (a restart, or a stop before Gladys answered, never wipes it).
    const kept = new Map(
      [...this.state.readings]
        .filter(([id]) => !this.configured || this.stations.includes(id))
        .slice(0, MAX_STATIONS),
    );
    return saveState({
      ...this.state,
      readings: kept,
      pause:
        this.pause && this.pause.due > mono
          ? {
              until: wall + Math.min(PAUSE_MAX, this.pause.due - mono),
              since: wall - (mono - this.pause.since),
              streak: this.pause.streak,
            }
          : null,
    });
  }

  /** Write /data: resolves true once written. Never over a file not read yet. */
  async persist() {
    if (this.storeStatus !== 'ok' && this.storeStatus !== 'corrupt') {
      return false;
    }
    try {
      return await this.store.save(this.snapshot());
    } catch {
      return false;
    }
  }

  // --- Lifecycle -------------------------------------------------------------

  /** Once per process, before the first connection. */
  init() {
    return this.loadStore();
  }

  /**
   * A (re)connection to Gladys: read the configuration, then start. When
   * Gladys does not give it, an error status, and a new try after 1 minute,
   * then 2, 4... up to 30 minutes (never a dead integration).
   */
  async connect(loadConfig) {
    this.cancelRetry();
    let config;
    try {
      config = await loadConfig();
    } catch (err) {
      this.logger.warn(`Configuration not read: ${String(err?.message).slice(0, 200)}`);
      this.retryDelay = this.retryDelay
        ? Math.min(this.retryDelay * 2, CONFIG_RETRY_MAX)
        : CONFIG_RETRY_MIN;
      this.lastStatus = undefined;
      await this.setStatus(false, T.configFailed(this.now() + this.retryDelay));
      this.retryTimer = this.timers.setTimeout(() => {
        this.retryTimer = undefined;
        return this.connect(loadConfig).catch((e) =>
          this.logger.warn(`Retry failed: ${String(e?.message).slice(0, 200)}`),
        );
      }, this.retryDelay);
      return;
    }
    this.retryDelay = 0;
    await this.start(config);
  }

  cancelRetry() {
    if (this.retryTimer !== undefined) {
      this.timers.clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
  }

  /**
   * Start with a configuration. Gladys keeps the status and the Discovery list
   * in memory only, and a reconnection may follow a restart of the core: both
   * are published again, and the current values too, dated (never as new).
   */
  async start(raw = {}) {
    this.stop();
    const generation = this.generation;
    this.config = normalizeConfig(raw);
    this.configured = true;
    this.lastStatus = undefined;
    this.lastDiscovered = undefined;
    this.stations = this.config.ids;
    if (this.lastFile) {
      // A station just added: its values from the file read last, no request.
      this.absorb(this.lastFile);
    }
    this.interval = this.timers.setInterval(() => {
      void this.tick().catch((err) => this.logger.warn(`Refresh failed: ${err.message}`));
    }, TICK);
    await this.enqueue(async (gen) => {
      await this.publishDiscovered(gen);
      await this.publishStates(gen);
      await this.readIfDue(gen);
      await this.refreshStatus(gen);
    });
    return generation;
  }

  stop() {
    this.generation += 1;
    this.cancelRetry();
    if (this.interval !== undefined) {
      this.timers.clearInterval(this.interval);
      this.interval = undefined;
    }
  }

  /** The process ends: timers cleared, the last write awaited (bounded). */
  async shutdown() {
    this.stop();
    this.closed = true;
    if (this.storeTimer !== undefined) {
      this.timers.clearTimeout(this.storeTimer);
      this.storeTimer = undefined;
    }
    await this.persist();
    await this.store.flush?.();
  }

  // --- Pacing ------------------------------------------------------------------------

  /**
   * The monotonic instant from which the next read may start: the
   * interval after the last one, the end of a pause (its rest capped to 6
   * hours at every use), and, until /data has been read, one interval after
   * the start of the process (a restart loop must not read at every start).
   */
  dueAt(mono) {
    let due =
      this.lastAttemptMono === undefined ? -Infinity : this.lastAttemptMono + this.intervalMs();
    if (this.pause) {
      due = Math.max(due, Math.min(this.pause.due, mono + PAUSE_MAX));
    }
    if (this.storeStatus !== 'ok') {
      due = Math.max(due, this.bornMono + this.intervalMs());
    }
    return due;
  }

  /** The wall clock instant of a monotonic one, for the user. */
  wallOf(mono, nowMono = this.monotonic()) {
    return this.now() + Math.max(0, mono - nowMono);
  }

  /** Run `work(generation)` after what is running, never alongside it. */
  enqueue(work) {
    const generation = this.generation;
    const run = this.chain.catch(() => {}).then(() => work(generation));
    this.chain = run.catch(() => {});
    return run;
  }

  /** A tick: read if due, then the status (a value may just have got too old). */
  tick() {
    if (this.queuedTick) {
      return this.queuedTick;
    }
    const run = this.enqueue(async (generation) => {
      this.queuedTick = undefined;
      await this.readIfDue(generation);
      await this.refreshStatus(generation);
    });
    this.queuedTick = run;
    return run;
  }

  /** Read now if due. */
  async readIfDue(generation) {
    if (generation !== this.generation || this.closed || this.stations.length === 0) {
      return;
    }
    const mono = this.monotonic();
    if (mono >= this.dueAt(mono)) {
      await this.read(generation, mono);
    }
  }

  // --- Reading -----------------------------------------------------------------------

  async read(generation, mono) {
    this.lastAttemptMono = mono;
    this.state.lastAttemptAt = this.now();
    // The instant goes to /data before the request: a restart never reads
    // sooner. When it cannot be written, a process younger than an interval
    // does not read (it may be a restart loop); an older one goes on.
    const saved = await this.persist();
    if (!saved && this.monotonic() < this.bornMono + this.intervalMs()) {
      this.logger.warn('The instant of the read could not be written to /data: read postponed');
      return;
    }
    try {
      const { key, body } = await fetchNewest({
        fetchImpl: (...args) =>
          this.closed
            ? Promise.reject(new SourceError('network', 'stopped'))
            : this.fetchImpl(...args),
        wallNow: this.now,
        lastKey: this.lastKey,
      });
      if (body !== undefined) {
        this.lastFile = parseFile(body, this.now());
        this.lastKey = key;
      }
    } catch (err) {
      const failure = err instanceof SourceError ? err : new SourceError('answer', 'unexpected');
      this.fail(failure);
      await this.persist();
      return;
    }
    this.succeed();
    await this.persist();
    if (generation === this.generation) {
      await this.publishDiscovered(generation);
      await this.publishStates(generation, { onlyNew: true });
    }
  }

  /** A failed read: the next one waits 10 min, doubling, at least the Retry-After. */
  fail(error) {
    this.lastError = error;
    this.streak = Math.min(20, this.streak + 1);
    const growing = Math.min(PAUSE_MAX, PAUSE_BASE * 2 ** (this.streak - 1));
    const length = Math.min(PAUSE_MAX, Math.max(growing, error.retryAfterMs ?? 0));
    const mono = this.monotonic();
    this.pause = { due: mono + length, since: this.pause?.since ?? mono, streak: this.streak };
    this.logger.warn(
      `Read failed (${error.message}): next try in ${Math.round(length / 60_000)} min`,
    );
  }

  /** A good read: the values of the chosen stations. */
  succeed() {
    this.lastError = undefined;
    this.pause = null;
    this.streak = 0;
    this.lastOkAt = this.now();
    this.absorb(this.lastFile);
  }

  /** The values of the chosen stations from a parsed file (never back in time). */
  absorb(stations) {
    this.missing = new Set(this.stations.filter((id) => !(stations.get(id)?.sensors.size > 0)));
    for (const id of this.stations) {
      const fresh = stations.get(id);
      if (!fresh) {
        continue;
      }
      const kept = this.state.readings.get(id);
      if (this.storeStatus === 'pending' || this.storeStatus === 'unreadable') {
        const last = kept?.guard?.last ?? 0;
        const minutes = [
          ...(this.unmerged.get(id) ?? []),
          ...fresh.minutes.filter(({ time }) => time > last),
        ];
        this.unmerged.set(id, minutes.slice(-MAX_UNMERGED));
      }
      this.state.readings.set(id, mergeStation(kept, fresh));
    }
  }

  // --- Gladys devices and states --------------------------------------------------

  /** The feature external ids of the devices the user created. */
  createdFeatures() {
    const created = new Set();
    for (const device of this.gladys.devices ?? []) {
      for (const feature of device.features ?? []) {
        created.add(feature.external_id);
      }
    }
    return created;
  }

  /** The devices of the chosen stations already read. */
  devices() {
    const created = this.createdFeatures();
    const devices = [];
    for (const id of this.stations) {
      const station = this.state.readings.get(id);
      if (!station) {
        continue;
      }
      const ids = idsOf(this.gladys, id);
      const keys = new Set([
        ...keysOf(station),
        ...[...FEATURE_DEFS.keys()].filter((key) => created.has(ids.feature(key))),
      ]);
      const device = deviceOf(this.gladys, id, keys);
      if (device.features.length > 0) {
        devices.push(device);
      }
    }
    return devices;
  }

  /** The Discovery tab, published again only when it changed (or on demand). */
  async publishDiscovered(generation, { force = false } = {}) {
    if (generation !== this.generation) {
      return;
    }
    const devices = this.devices();
    const key = JSON.stringify(devices);
    if (!force && key === this.lastDiscovered) {
      return;
    }
    try {
      await this.gladys.publishDiscoveredDevices(devices);
      this.lastDiscovered = key;
    } catch (err) {
      this.logger.warn(`publishDiscoveredDevices failed: ${err.message}`);
    }
  }

  /**
   * The current values of the created features. After a read (`onlyNew`), only
   * the measurements newer than the ones Gladys already took; otherwise (a
   * connection, a device just created: `device`) the same ones again too.
   *
   * A value is a live state (a scene may react to it) only when Gladys took
   * an older measurement of that feature before, and it was measured within
   * LIVE_WINDOW. Anything else carries its measurement date: never a value
   * given before, nor a late one, presented as new. A value Gladys refused is
   * not marked as given: it, or a newer one, goes again at the next read.
   */
  async publishStates(generation, { onlyNew = false, device } = {}) {
    const wall = this.now();
    const created = this.createdFeatures();
    const states = [];
    for (const id of this.stations) {
      const ids = idsOf(this.gladys, id);
      if (device !== undefined && device !== ids.device) {
        continue;
      }
      for (const [key, value, time] of valuesOf(this.state.readings.get(id), wall)) {
        const fid = ids.feature(key);
        const previous = this.state.published.get(fid);
        const isNew = previous === undefined || time > previous;
        if (!created.has(fid) || (!isNew && (onlyNew || time < previous))) {
          continue;
        }
        const live =
          device === undefined &&
          previous !== undefined &&
          time > previous &&
          wall - time <= LIVE_WINDOW;
        states.push({
          time,
          state: {
            device_feature_external_id: fid,
            ...value,
            ...(live ? {} : { created_at: new Date(time).toISOString() }),
          },
        });
      }
    }
    for (let i = 0; i < states.length; i += STATES_PER_REQUEST) {
      if (generation !== this.generation) {
        return;
      }
      const batch = states.slice(i, i + STATES_PER_REQUEST);
      try {
        await this.gladys.publishStates(batch.map(({ state }) => state));
      } catch (err) {
        this.logger.warn(`Publishing the states failed: ${err.message}`);
        break;
      }
      for (const { time, state } of batch) {
        this.state.published.set(state.device_feature_external_id, time);
      }
    }
    if (states.length > 0) {
      await this.persist();
    }
  }

  /** A device was created: its values now, dated. */
  deviceCreated(device) {
    const externalId = typeof device?.external_id === 'string' ? device.external_id : undefined;
    return this.enqueue(async (generation) => {
      await this.publishDiscovered(generation);
      await this.publishStates(generation, { device: externalId });
    });
  }

  /** "Scan": the Discovery tab again, from what was read (no download). */
  scan() {
    return this.enqueue((generation) => this.publishDiscovered(generation, { force: true }));
  }

  // --- Status ------------------------------------------------------------------------

  async setStatus(connected, message) {
    const bounded = { en: message.en.slice(0, MAX_TEXT), fr: message.fr.slice(0, MAX_TEXT) };
    const key = JSON.stringify([connected, bounded]);
    if (key === this.lastStatus) {
      return;
    }
    this.lastStatus = key;
    await this.gladys
      .setConnectionStatus(connected, bounded)
      .catch((err) => this.logger.warn(`setConnectionStatus failed: ${err.message}`));
  }

  freshStations() {
    const wall = this.now();
    return this.stations.filter((id) => valuesOf(this.state.readings.get(id), wall).length > 0);
  }

  notes(fresh) {
    const notes = [];
    if (this.config.unresolved.length > 0) {
      notes.push(T.unresolved(this.config.unresolved));
    }
    if (this.config.dropped > 0) {
      notes.push(T.tooMany(MAX_STATIONS));
    }
    const missing = this.stations.filter((id) => this.missing.has(id));
    if (missing.length > 0) {
      notes.push(T.notInFile(missing.map(labelOf)));
    }
    const stale = this.stations.filter(
      (id) => !fresh.includes(id) && !this.missing.has(id) && this.state.readings.has(id),
    );
    if (stale.length > 0) {
      notes.push(T.stale(stale.map(labelOf)));
    }
    for (const why of ['checking', 'doubtful']) {
      const named = fresh.filter((id) =>
        doubtsOf(this.state.readings.get(id)).some(([, w]) => w === why),
      );
      if (named.length > 0) {
        notes.push(T[why](named.map(labelOf)));
      }
    }
    if (
      this.storeStatus === 'unreadable' ||
      (this.storeStatus === 'pending' && this.monotonic() - this.bornMono > STORE_READ_WAIT)
    ) {
      notes.push(T.storeUnreadable);
    }
    return notes;
  }

  join(texts) {
    return {
      en: texts.map((t) => t.en).join(' '),
      fr: texts.map((t) => t.fr).join(' '),
    };
  }

  /**
   * The status texts and whether the integration counts as connected: a
   * current value and no outage, or nothing read yet and no failure. A single
   * failed read is not an outage while the values are current (`detail`: the
   * test button shows it anyway).
   */
  statusOf({ detail = false } = {}) {
    const fresh = this.freshStations();
    if (this.stations.length === 0) {
      return { connected: false, texts: [...this.notes(fresh), T.noStation] };
    }
    const mono = this.monotonic();
    const next = Math.max(this.now(), this.wallOf(this.dueAt(mono), mono));
    const outage =
      this.lastError !== undefined &&
      (fresh.length === 0 ||
        (this.streak >= OUTAGE_FAILURES && mono - this.pause.since >= OUTAGE_AFTER));
    const waiting =
      this.lastError === undefined &&
      this.lastOkAt === 0 &&
      !this.stations.some((id) => this.state.readings.has(id));
    const texts = [];
    if (outage || (detail && this.lastError)) {
      texts.push(T.failed(reason(this.lastError.kind), next));
    } else if (this.lastOkAt === 0 && fresh.length === 0) {
      texts.push(T.notReadYet(next));
    }
    texts.push(
      T.ok({
        stations: this.stations.length,
        interval: this.config.pollMinutes,
        fresh: fresh.length,
      }),
    );
    if (this.lastOkAt > 0) {
      texts.push(T.lastRead(this.lastOkAt));
    }
    texts.push(...this.notes(fresh), ATTRIBUTION);
    return { connected: (fresh.length > 0 && !outage) || waiting, texts };
  }

  async refreshStatus(generation) {
    if (generation !== this.generation) {
      return;
    }
    const { connected, texts } = this.statusOf();
    await this.setStatus(connected, this.join(texts));
  }

  // --- The configuration screen buttons -------------------------------------------------

  /** One line of the test answer: the current values of a station. */
  line(id) {
    const station = this.state.readings.get(id);
    const values = valuesOf(station, this.now());
    if (values.length > 0) {
      return T.stationLine(
        labelOf(id),
        [
          ...values
            .filter(([key]) => key !== FEATURES.MEASURED_AT)
            .map(([key, { state }]) => valueText(key, state)),
          ...doubtsOf(station).map(doubtText),
        ],
        values.at(-1)[1].text,
      );
    }
    const last = newestTime(station);
    if (Number.isFinite(last)) {
      return T.stationOld(labelOf(id), last);
    }
    return this.missing.has(id) ? T.stationAbsent(labelOf(id)) : T.stationUnread(labelOf(id));
  }

  /** Run `work`, but stop waiting at `deadline` (monotonic). */
  async before(deadline, work) {
    const left = deadline - this.monotonic();
    if (left <= 0) {
      return;
    }
    let timer;
    const timeout = new Promise((resolve) => {
      timer = this.timers.setTimeout(resolve, left);
    });
    try {
      await Promise.race([work(), timeout]);
    } finally {
      this.timers.clearTimeout(timer);
    }
  }

  /** "Test": a read only if one is due; the status, then every station. */
  async testConnection() {
    await this.before(this.monotonic() + TEST_DEADLINE, () => this.tick());
    const { texts } = this.statusOf({ detail: true });
    const lines = this.stations.map((id) => this.line(id));
    const status = this.join(texts);
    return {
      en: [...lines.map((l) => l.en), status.en].join('\n').slice(0, MAX_TEXT),
      fr: [...lines.map((l) => l.fr), status.fr].join('\n').slice(0, MAX_TEXT),
    };
  }

  /**
   * "Search stations": by name or number in the bundled list; without text,
   * the stations nearest to the houses of Gladys (their coordinates are used
   * here only: never sent, logged nor stored). No request to SHMU.
   */
  async search(fields = {}) {
    const query = String(fields?.query ?? '')
      .trim()
      .slice(0, 60);
    // The stations of the last file when there is one: a few are silent for good.
    const active = [...CATALOGUE.values()].filter(
      (s) => !this.lastFile || this.lastFile.get(s.id)?.sensors.size > 0,
    );
    if (!searchable(query)) {
      return this.nearest(active);
    }
    const matches = searchStations(query, active);
    return matches.length === 0
      ? T.noMatch(query)
      : T.matches(
          matches.slice(0, SEARCH_SHOWN),
          matches.length - Math.min(SEARCH_SHOWN, matches.length),
        );
  }

  async nearest(active) {
    let houses;
    await this.before(this.monotonic() + TEST_DEADLINE, async () => {
      try {
        houses = await this.gladys.getHouses();
      } catch (err) {
        this.logger.warn(`getHouses failed: ${String(err?.message).slice(0, 200)}`);
      }
    });
    if (!Array.isArray(houses)) {
      return T.housesFailed;
    }
    const located = houses.filter(
      (h) => Number.isFinite(h?.latitude) && Number.isFinite(h?.longitude),
    );
    if (located.length === 0) {
      return T.noHouse;
    }
    return T.nearest(
      located
        .slice(0, MAX_HOUSES)
        .map((h) => ({ name: h.name, found: nearestStations(h, NEAREST_SHOWN, active) })),
    );
  }
}
