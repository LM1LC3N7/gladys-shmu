# SHMU Slovakia Weather

**Not a warning system**: for storms, floods or snow, follow the official
warnings. Unofficial integration, neither affiliated with nor endorsed by SHMU.
It has **never been tested** by a real Gladys installation yet.

It brings into Gladys the current measurements of the automatic weather
stations you choose in Slovakia, from the open data of the Slovak
Hydrometeorological Institute (SHMÚ). No account, no key. Weather warnings are
not included.

## Source and licence

Source: Slovak Hydrometeorological Institute (SHMÚ),
[opendata.shmu.sk](https://opendata.shmu.sk/README.txt), licence
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The values are
selected and some are converted (see the table). SHMÚ publishes them in near
real time: they **did not pass quality control**.

By using this server you agree that SHMÚ keeps your IP address for 30 days at
most, to run and secure it. It is the address of your Gladys: each Gladys reads
the server itself. The name SHMÚ is a mark of its holder; this unofficial
integration is neither affiliated with nor endorsed by it, and uses no logo.

## Configuration

1. **Stations**: station numbers (5 digits starting with 11, such as `11816`)
   or names, separated by commas, 8 at most. A name must match one station
   only; accents do not matter. The **Search stations** button gives the
   numbers: type a few letters, or leave it empty for the 5 stations nearest to
   each of your houses.
2. **Read interval**: 10 minutes by default, from 5 to 20. SHMÚ publishes one
   file every 5 minutes.

Save: the stations appear in the **Discovery** tab once the file is read.

The position of your houses only serves to find the nearest stations, when you
press the button: it is not sent to SHMÚ, not logged and not stored.

## What you get, per station

Only the sensors a station has become features (about half of the stations
measure the pressure, a third the visibility and the soil).

| Feature                        | Unit   | What it is                                                                                                   | Current for |
| ------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------ | ----------- |
| Temperature                    | °C     | air, 2 m above the ground, average of a minute                                                               | 60 min      |
| Ground temperature (5 cm)      | °C     | air, 5 cm above the ground                                                                                   | 60 min      |
| Humidity                       | %      | relative humidity of the air, 100 at most                                                                    | 60 min      |
| Pressure at the station        | hPa    | **not reduced to sea level**: about 720 hPa on the highest summits                                           | 60 min      |
| Wind speed (1 min)             | m/s    | average of a minute                                                                                          | 40 min      |
| Wind maximum (5 min)           | m/s    | highest speed of the last 5 minutes of the file (not since the last read)                                    | 40 min      |
| Wind direction (1 min)         | °      | where the wind comes from (0 or 360: north); unknown when there is no wind                                   | 40 min      |
| Precipitation rate (5 min)     | mm/h   | sums of the last 5 minutes, brought to an hour: 0.1 mm in 5 minutes reads 1.2 mm/h. Not a daily amount       | 40 min      |
| Precipitation detected (5 min) | yes/no | the detector saw rain or snow in the last 5 minutes, even too little to be measured (see "Doubtful sensors") | 40 min      |
| Visibility                     | m      | meteorological optical range: 20 000 m means "20 km or more" on some stations                                | 40 min      |
| Snow depth                     | cm     | snow on the ground (see "Doubtful sensors")                                                                  | 120 min     |
| Soil temperature (5 cm)        | °C     | 5 cm deep                                                                                                    | 120 min     |
| Soil temperature (10 cm)       | °C     | 10 cm deep                                                                                                   | 120 min     |
| Soil temperature (20 cm)       | °C     | 20 cm deep                                                                                                   | 120 min     |
| Soil temperature (50 cm)       | °C     | 50 cm deep                                                                                                   | 120 min     |
| Soil temperature (100 cm)      | °C     | 1 m deep                                                                                                     | 120 min     |
| Soil moisture (10 cm)          | %      | volumetric, 10 cm deep                                                                                       | 120 min     |
| Measured at (Slovak time)      | text   | the time of the newest current value, CET or CEST                                                            |             |

- The temperatures are outdoor probes: Gladys does not count them in the
  temperature of a room.
- An empty, unreadable or out of range value is unknown, never 0. A humidity
  between 100 and 105 % (a saturated sensor) reads 100. The 5-minute values need
  at least 3 minutes received.
- A value older than its limit ("Current for") is no longer published. Gladys
  then keeps showing the last one: look at "Measured at" and at the status.
- A new measurement is a live value (a scene may react to it) when it is less
  than 40 minutes old. The first value of a feature, a late one, or one sent
  again after a reconnection carries its measurement date instead.

### Doubtful sensors

SHMÚ publishes the measurements without quality control, and **a faulty sensor can
give a wrong value for days**. Two of them are watched, with the measurements of
the station only. A doubtful value is unknown: it is not published, the status
names the station, and the **Test the stations** button says which sensor. Gladys
keeps showing the last value it got.

- **Snow depth**:
  - a jump of more than 5 cm between two measurements (10 cm more per hour when
    nothing was read, 30 cm at most) waits until the new depth has held for 12
    hours and moved a little. Short wrong measurements do not start the 12 hours
    again, as long as they last 45 minutes at most in all; a sensor that
    flickers between two depths more than that is not believed;
  - the same goes for the first depth, when it is over 5 cm: **on a snowy
    station, the value comes about 12 hours after you add it**, later if the
    sensor is unsteady. For the first 13 hours the status and the button say
    "Snow depth being checked", then "doubtful" until the value comes;
  - a fall of 10 cm at most (snow that settles) waits about an hour only, unless
    it goes under 1 cm: bare ground waits the 12 hours;
  - more than 5 cm of snow is refused when the air 5 cm above the ground stayed
    at 5 °C or more for 24 hours (the air at 2 m at 10 °C or more, where the
    other is not measured).
- **Precipitation detected**: unknown when the detector saw precipitation in
  every second of the minutes read for 24 hours while the rain gauge measured
  nothing, until the detector pauses. Before these 24 hours it reads "yes". A
  station without a rain gauge cannot be checked.

**The integration does not see every fault.** A snow sensor that keeps a false
depth while moving a little, or one that is wrong by a few centimetres, passes.
A few millimetres are often noise (grass, the sensor itself), not snow. Never
let a scene rely on the snow depth or the precipitation detector alone.

Not included, for lack of a documented or matching unit: solar radiation,
sunshine, gamma dose rate, present weather code, soil conductivity, and the
deeper soil moistures (the two descriptions published by SHMÚ give different
depths).

## The reads

One file holds every station (about 310 KB): it is read once per interval,
whatever the number of stations, after the page that lists the files of the day.
A file already read is not downloaded again. A restart, a reconnection, a new
configuration or the buttons do not read sooner.

After a failure, the next try waits 10 minutes, then 20, 40... up to 6 hours,
and at least what the server asks for, within those 6 hours. The status shows an
outage after 3 failures in a row, or as soon as no value is current. Nothing is
published meanwhile, and your devices stay.

A station without any value in the last file is named in the status; its device
stays in Gladys. Delete it yourself if the station is closed.

## Buttons

- **Test the stations**: the current values of each station, and the status
  with the reason of a failure. Reads the source only if the interval has passed.
- **Search stations**: see above. It makes no request to SHMÚ.
