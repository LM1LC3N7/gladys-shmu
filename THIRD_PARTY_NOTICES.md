# Third-party notices

This integration is licensed under the Apache License 2.0 (see `LICENSE`). It
ports no third-party code: it uses public open data, credited below.

## Slovak Hydrometeorological Institute (SHMÚ)

Both under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (read on
2027-01-01):

- **Measurements**: "Data from observations made by meteorological stations",
  https://opendata.shmu.sk/meteorology/climate/now/data/ (terms:
  https://opendata.shmu.sk/README.txt), read by each Gladys. Changes made: some
  fields of the chosen stations are kept, checked against plausible ranges; the
  wind maximum and the precipitation are put together over 5 minutes, the
  precipitation as mm/h. The data did not pass quality control.
- **Station list** (`src/stations.json`: number, name, position): INSPIRE dataset
  "Environmental monitoring facilities, State meteorological network, Network
  of climatological stations", https://geo.shmu.sk/geoserver/ef-swn-cs/ows (licence
  in its capabilities). Changes made: four fields kept, positions rounded to
  4 decimals.

The name SHMÚ is a mark of its holder. This unofficial integration is neither
affiliated with nor endorsed by it, and uses no logo.

## gladys-testkit (tests only, not in the image)

`test/kit/` holds files copied from gladys-testkit (fake HTTP server, clocks),
Apache License 2.0.
