# gladys-shmu

Unofficial [Gladys Assistant](https://gladysassistant.com) external integration:
the current weather of the automatic stations of Slovakia you choose
(temperature, humidity, pressure, wind, precipitation, snow, visibility, soil),
from the open data of the Slovak Hydrometeorological Institute (SHMÚ).

**Not a warning system**: follow the official warnings. Never tested by a real
Gladys installation yet.

- User guide: [English](docs/en.md), [français](docs/fr.md).
- One file for all the stations (about 310 KB), read every 10 minutes by default
  (5 at least, the pace of the source). No account, no key.

## Attribution

Source: Slovak Hydrometeorological Institute (SHMÚ),
[opendata.shmu.sk](https://opendata.shmu.sk/README.txt), licence
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), values selected and
converted. The data did not pass quality control. The name SHMÚ is a mark of its
holder; this unofficial integration is neither affiliated with nor endorsed by
it, and uses no logo.

## Development

```bash
npm install
npm test                    # node --test, against the SDK's fake Gladys
npm run lint && npm run format:check
npm run cover               # regenerates cover.png (no logo)
npm run stations            # regenerates src/stations.json (reads geo.shmu.sk)
node scripts/mutants.mjs    # mutation check of the guards (not in the CI)
```

Architecture, rules and decisions: [CLAUDE.md](CLAUDE.md), [TODO.md](TODO.md).
Licence: Apache-2.0 ([LICENSE](LICENSE), [notices](THIRD_PARTY_NOTICES.md)).
