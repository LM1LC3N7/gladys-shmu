# TODO

## Before announcing

- [ ] Run it in a real Gladys 5.3+: devices, values, status, both buttons.
      Done in the sandbox only (2027-01-01, real server: two stations, one device
      created, its dated values, both buttons).
- [ ] Check the CI (Docker build, Node 22 and 24), then the store validator once
      the image is published.
- [ ] Turn on "Private vulnerability reporting" (SECURITY.md points there).
- [ ] Add the `gladys-assistant-integration` topic to publish in the store.

## Next patch

- [ ] Believe the snow depth as soon as a station is added: the server keeps the
      files of a month, so 8 older ones less than 2 hours apart (about 2.5 MB,
      once) would stand for the 12 hours of waiting. Not done: a burst of
      requests, and more code.

Next patch (shmu): a snow depth known as soon as the station is added, from 8 older files of the source; summer time to check after 2027-03-28

## To confirm

- [ ] **Summer time**: seen in winter only. The code supposes nothing about the
      file names in summer (the day before is tried when the folder of the day is
      missing, the newest file is chosen by its date), and expects `minuta` to
      stay UTC. Look at it after 2027-03-28.
- [ ] Soil moisture at 20 and 50 cm: to add if SHMU settles the depths.
- [ ] Precipitation amount (hour, day): needs every minute, so every file; not
      possible when one is skipped. The daily totals come weeks later.

## Fields not published

Read on 2027-01-01 in `aws1min-metadata.txt` and `aws1min_metadata.json`:

| Field                                       | Why                                                         |
| ------------------------------------------- | ----------------------------------------------------------- |
| `stav_poc` (present weather)                | no unit nor code table documented                           |
| `vlh_pod20`, `vlh_pod50` (soil moisture)    | depth 20 / 50 cm in the JSON, 30 / 70 cm in the text file   |
| `el_vod_pod*` (soil conductivity, dS/m)     | no unit in Gladys; same disagreement on the depths          |
| `zglo` (global radiation, W/m2)             | no unit in Gladys                                           |
| `zgama` (gamma dose rate, nSv/h)            | no unit in Gladys                                           |
| `sln_trv` (sunshine, s in the minute)       | of little use as the last minute only                       |
| `vie_pr_smer` (scalar direction average)    | meaningless around north: the vector average is used        |
| `vie_vp_rych`, `vie_min_rych`, `vie_smer_*` | other wind statistics: the average and the maximum are kept |
| `cas` (update time)                         | described, but absent from the files                        |

## Decisions

- Version 0.1.0 set by hand (package.json, lock, manifest, `docker_image`); the
  User-Agent reads it from package.json.
- **Time zone of `minuta`: UTC.** The metadata says "termín merania v čase SEČ"
  (UTC+1), the measurements say otherwise, on 2027-01-01: the file published at
  19:54:59 UTC (`Last-Modified`) ends at 19:53; the records of 06:50 to 07:03
  hold sunshine at 5 stations and 39.7 W/m2, whereas the sun rises around 07:28
  CET at the eastern stations. If SHMU ever moved to UTC+1, every record would be
  an hour ahead and refused (error "dated in the future"), never published wrong.
- File names and day folders follow Slovak time (`20-55-00` published at 19:54
  UTC). 02:00 to 02:55 come twice on the last Sunday of October: the newest file
  is the one with the latest modification date of the listing (UTC), and a name
  written again counts as another version.
- No "latest" file on the server: two requests per read (listing, about 3.5 KB
  compressed, then the file), the second one skipped when the file is unchanged.
- Interval 10 minutes by default, 5 to 20. Each house starts at its own second:
  no read is tied to the hour.
- 8 stations at most: 18 features each, two full publications in a minute stay
  under the 300 states per minute of Gladys (288). A third one (the configuration
  saved several times in a row, 8 stations with every sensor) goes over: Gladys
  refuses what is too much, and a refused state is not marked as given.
- **Doubtful sensors** (`src/guard.js`, thresholds explained in
  `src/constants.js`), after the files of 2026-12-12, 12-13, 12-31 and
  2027-01-01: snow jumps confirmed by 12 hours of values that move, other depths
  taking 45 minutes at most in all; a fall of 10 cm at most by one hour (not down
  to bare ground, and the depth before it comes back at once for 12 hours); over 5 cm
  refused after 24 hours at 5 °C at 5 cm (10 °C at 2 m); detector stuck after 24
  hours at 60 s with a dry gauge. Real deep snow is unknown for the first 12
  hours: accepted cost, said by the status. Still passes: a false depth that
  moves a little for 12 hours with hardly a jump. 11935 Tatranská Lomnica is
  such a case, and its value is wrong: 128 cm on 2027-01-01 while 11957, next to
  it, measured 0.6 cm (on 2026-12-13 it agreed with its neighbours, 15 to 19 cm).
- Humidity from 100 to 105 % reads 100 (101 and 102 seen at 11969), over it unknown.
- Station list bundled (102 stations, all 95 of the files of 2027-01-01): the
  files hold numbers only. A new number works without a name until the list is
  regenerated.
- Freshness: wind, precipitation, visibility 40 min; air 60 min; snow and soil
  2 h (the files carry records up to 15 minutes old).
- Live state (no `created_at`) only when Gladys already took an older value of
  that feature and the measurement is less than 40 minutes old. A value Gladys
  refused goes again at the next read, still live.
- Outage shown after 3 failures in a row and 25 minutes, or as soon as no value
  is current; the test button shows a failure at once.
- Every temperature is a `probe`: kept out of the room temperature of Gladys.
- Wind direction: unit `degree`, which the core does not list for
  `angle-sensor` (as our other published wind sensors).
- Pressure at the station, not reduced to sea level (716 to 994 hPa the same
  hour): said in its name.
- Guards whose removal no test can see (the others are in `scripts/mutants.json`):
  - `fail()`: `growing` capped to 6 hours, then `length` capped again: same result;
  - `OUTAGE_AFTER` (25 min): the 3rd failure never comes before 10 + 20 minutes,
    the pauses of the first two; kept in case the pauses change;
  - the text of a `getHouses` failure: cut to 200 characters, goes to the log only.
- Warnings: out of scope (MeteoAlarm).
- No logo: SHMU publishes no rule allowing its use. Generic cover.
- Moved in the lock of the template, for security: `ws`, and the development
  packages `npm audit` named (eslint and what it uses).
- `keywords`: none. `countries`: `["SK"]` (Gladys >= 5.3.0). Category
  `environment`. `location: true` for the nearest stations.
