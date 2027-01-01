# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.1] - 2027-01-01

### Added

- First version: current weather of the chosen automatic stations of Slovakia
  (temperature, humidity, pressure, wind, precipitation, snow depth,
  visibility, soil), from the open data of SHMU; search of the stations by name
  or around the houses of Gladys.
- A doubtful snow depth (a jump, deep snow on warm ground) or a stuck
  precipitation detector is unknown, not published. The first depth over 5 cm is
  checked for about 12 hours: the status says so.

[Unreleased]: https://github.com/LM1LC3N7/gladys-shmu/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/LM1LC3N7/gladys-shmu/releases/tag/v0.1.1
