# CLAUDE.md

Project rules for coding assistants and human contributors.

## What this is

A Gladys Assistant **external integration** (Node 22+, ESM, no build step, own
sandboxed container) built on
[`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js),
its only runtime dependency. It reads the 1-minute measurements of the automatic
stations of Slovakia (SHMU open data, CC BY 4.0) and publishes the current values
of the chosen ones.

## Commands

```bash
npm install
npm test                       # node --test, the built-in runner
npm run lint && npm run format:check
node scripts/mutants.mjs       # mutation check of the guards (one at a time)
npm run cover                  # cover.png, generated, no logo
npm run stations               # src/stations.json, from the INSPIRE dataset
```

## Architecture

```
index.js            SDK wiring only
src/app.js          pacing, /data, publication, outages, status, buttons (ShmuApp)
src/http.js         day folder, listing, newest file; bounded; SourceError
src/model.js        fields -> measures (MEASURES table), dates, devices, states
src/guard.js        doubtful snow depth and precipitation detector (pure)
src/store.js        /data: FileStore (async, never trusted), loadState/saveState
src/config.js       configuration, station list, search, distances
src/stations.json   number, name, latitude, longitude (generated)
src/i18n.js         status and answers, English and French, attribution
src/constants.js    URLs, bounds, pacing, freshness, feature keys (forever)
test/kit/           copy of gladys-testkit pieces (fake HTTP server, clocks)
```

## Rules

- **One read for all the stations, never sooner than the interval**, whatever
  happens: monotonic clock, the attempt written to /data before the request.
- **A field is published only with a unit SHMU documents and Gladys has**; the
  field table of `test/model.test.js` covers every measure.
- **`minuta` is UTC** although the metadata says otherwise; file names and day
  folders follow Slovak time. Never pick a file by its name (TODO.md).
- An unknown, stale or unreadable value stays unknown: never 0. Live states only
  for a new measurement of a feature Gladys already has a value of.
- **A doubtful sensor is unknown** (`src/guard.js`): any change there keeps the
  tests of real snow (falling, drifting, melting) green, and the docs exact.
- **Attribution** wherever the data is shown; no logo.
- The position of the houses is never sent, logged nor stored.
- External ids and feature keys are forever (`station:<number>`).
- Versions belong to the Release workflow; never write one in `src/` or a test.
- Every user-visible change adds a line under `## [Unreleased]` in CHANGELOG.md.
- Texts bilingual (en/fr), docs/en.md and docs/fr.md kept in sync with the code.
