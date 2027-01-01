<img src="admin/sourceanalytix.png" alt="SourceAnalytix logo" width="120" align="right">

# SourceAnalytix

[![NPM version](https://img.shields.io/npm/v/iobroker.sourceanalytix.svg)](https://www.npmjs.com/package/iobroker.sourceanalytix)
[![Downloads](https://img.shields.io/npm/dm/iobroker.sourceanalytix.svg)](https://www.npmjs.com/package/iobroker.sourceanalytix)
[![Number of Installations (latest)](https://iobroker.live/badges/sourceanalytix-installed.svg)](https://iobroker.live)
[![Number of Installations (stable)](https://iobroker.live/badges/sourceanalytix-stable.svg)](https://iobroker.live)
[![Translation status](https://weblate.iobroker.net/widgets/adapters/-/sourceanalytix/svg-badge.svg)](https://weblate.iobroker.net/engage/adapters/?utm_source=widget)
[![Test and Release](https://github.com/DrozmotiX/ioBroker.sourceanalytix/actions/workflows/test-and-release.yml/badge.svg)](https://github.com/DrozmotiX/ioBroker.sourceanalytix/actions/workflows/test-and-release.yml)

**SourceAnalytix shows you what your home consumes, produces and costs** – per day, week, month, quarter and year, for electricity, gas, water, heat or anything else you can measure in ioBroker. No scripts needed.

📖 **Documentation:** [English](https://drozmotix.github.io/adapter/sourceanalytix/) · [Deutsch](https://drozmotix.github.io/de/adapter/sourceanalytix/)

![Overview of all sources](admin/readmeDocu/overview.png)

> This adapter uses Sentry libraries to automatically report exceptions and code errors to the developers. See [What is Sentry.io](#what-is-sentryio-and-what-is-reported-to-the-servers-of-that-company) for details and how to switch it off.

## Why SourceAnalytix?

Most devices only report a meter reading (`48213 kWh`) or the current power (`850 W`). SourceAnalytix turns that into answers: *How much did I use today? What did last month cost? Is this year better than last year? What did my PV system earn?*

| You have | You get |
| --- | --- |
| a meter reading (kWh, m³, l, kg, …) | consumption and costs per day, week, month, quarter and year, plus the previous periods |
| a power value (W, kW) | the energy calculated from it, as if you had a meter |
| a pulse counter (S0, ESPHome) | consumption in the unit of your price |
| a PV or feed-in meter | delivery and earnings |

## Highlights

- 🖥️ **Settings page with wizard** – add a source in a few steps, see all sources and their status at a glance
- 💶 **Prices that match your bill** – fixed, valid from a date, dynamic (Tibber, Awattar) or day/night tariff, basic fee, billing year, advance payment and yearly forecast
- 🔧 **Corrections without scripts** – align the meter reading, meter swapped, switch datapoint, recalculate, export as CSV
- 🛡️ **Reliable counting** – continues correctly after device resets, meter swaps and outages, catches up missed period changes
- 🩺 **Problems tab and notifications** – finds missing units, silent sources or dropping meters, most fixed with one click
- 🧮 **Sum groups and units** – add up several sources, gas and heating oil in kWh, units of the same kind are converted
- 🌍 **11 languages**, results ready for VIS, Grafana, InfluxDB or scripts

![Source detail with values, settings and actions](admin/readmeDocu/detail.png)

## Installation

Requires Admin 8.0.0+, js-controller 6.0.11+ and Node.js 22+. Install SourceAnalytix from the Adapters tab, create your prices and add your first source with "Add source".

Step by step: [Getting started](https://drozmotix.github.io/adapter/sourceanalytix/erste-schritte/installation) · [Erste Schritte](https://drozmotix.github.io/de/adapter/sourceanalytix/erste-schritte/installation)

Found a bug or missing a feature? Open a [GitHub issue](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues) with a debug log of the affected source.

## What is Sentry.io and what is reported to the servers of that company?

This adapter uses Sentry libraries to automatically report exceptions and code errors to the developers. For more details and for information how to disable the error reporting see [Sentry-Plugin Documentation](https://github.com/ioBroker/plugin-sentry#plugin-sentry)! Sentry reporting is used starting with js-controller 3.0.

When the adapter crashes or another code error occurs, the error message which also appears in the ioBroker log is submitted to Sentry. If you allowed ioBroker GmbH to collect diagnostic data, your installation ID is included. This is an anonymous identifier without personal information such as your name or email address. It allows errors to be grouped and shows how many installations are affected.

## Credits

The adapter's roots go back to work by pix in 2016:
[ioBroker forum thread](https://forum.iobroker.net/viewtopic.php?f=21&t=2262)

It was later improved by `@hadering` and published as
[homematic_verbrauchszaehler](https://github.com/hdering/homematic_verbrauchszaehler).

Thanks to `@softwarecrash` for many contributions (prices valid from a date, tariff switching, averaged power, statistics JSON, output IDs) and to `@cavernerg` for a thorough code review before 1.0.

## Support me
If you like my work, please consider a personal donation.

This is a personal donation link for DutchmanNL and is not related to the ioBroker project.

[![Donate](https://raw.githubusercontent.com/DrozmotiX/ioBroker.sourceanalytix/main/admin/button.png)](https://paypal.me/DutchmanNL)

## Changelog
<!--
    Placeholder for the next version (at the beginning of the line):
    ### __WORK IN PROGRESS__
-->
### __WORK IN PROGRESS__
* "Valid from" in the price table starts on the selected day again, not one day earlier. Dates that were already stored one day early are corrected at the next start ([#1379](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1379)).
* "Price per month" can be edited again on narrow screens; the delete button no longer covers the field ([#1379](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1379)).
* All states have a folder above them in the object tree, existing years included ([#1375](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1375)).

### 1.0.1 (2026-12-25)
* "Meter swapped" can be entered months after the replacement: periods that began after the swap date keep their consumption instead of including the reading of the old meter ([#1371](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1371)).

### 1.0.0 (2026-12-23)
* Prices in the instance settings: decimal comma, dot and leading zeros can be typed directly again, e.g. 0,31.
* A source can use an additional price definition, for example waste water on top of fresh water from the same meter. Both prices keep their own "Valid from" date, the costs are added up ([#1359](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1359)).
* The wizard no longer suggests rain and other weather data in mm; they can still be found with the search.
* A closed ioBroker database, for example during a restart, is no longer reported to Sentry and no longer logged as an error while the adapter stops.
* Switching a source off while it is being set up no longer causes an error.
* The "Problems" tab no longer reports text values that contain a valid number.

### 1.0.0-beta.1 (2026-12-09)
* Seven widgets for VIS-2: source, value tile, advance payment and forecast, month comparison, overview by utility, total bill and individual consumers. They only show values, settings stay in the instance settings.

### 1.0.0-beta.0 (2026-12-07)
* Beta of SourceAnalytix 1.0: last test round before Stable. Please report problems on GitHub.
* Monthly advance payment per source: shows what has been paid in the running (billing) year and whether a refund or an additional payment is coming ([#3](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/3)).
* Sum groups: sources with the same "Sum group" name are added up under `groups.<name>` ([#60](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/60)).
* Period states have readable, translated names (for example "Consumption · today"); energy states get the roles `value.energy.consumed` and `value.energy.produced` ([#1318](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1318)).
* Problems of all sources in `info.problems` and `info.problemCount`; new errors are reported once as ioBroker notification ([#1317](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1317)).
* New units for data volume: `B`, `kB` … `PB`, `KiB` … `TiB` and `bit` … `Gbit` ([#240](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/240)).
* Forecast for the whole year in `09_forecastYear`, based on last year's months where available ([#151](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/151)).
* "Export data" downloads all values and years of a source as CSV file ([#873](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/873)).
* "Switch datapoint" moves a source with all settings and values to another datapoint, the total continues ([#1271](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1271)).
* Settings page translated into all 11 languages ([#1314](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1314)).
* A Sentry timeout no longer marks the release as failed ([#1321](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1321)).

### 0.8.0 (2026-12-07)
* Costs of the share before midnight are also added to week, month, quarter and year when a gap is split at midnight ([#1299](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1299)).
* Changing only the unit price or only the basic fee with a new "Valid from" no longer moves the history entry of the other price ([#1298](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1298)).
* Empty start values (new power and increment sources, emptied fields) are filled once with the current total; 0 stays a valid start value ([#1302](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1302)).
* A power interval continued at the previous day boundary is closed at the next midnight as well ([#1301](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1301)).
* The cost reset uses the calculated period changes instead of weekday and month names ([#1309](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1309)).
* The problem check takes "Pulses per unit" into account like the adapter ([#1303](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1303)); an order error between two start values is shown at both fields ([#1304](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1304)).
* Power sources are priced with the time of the value (`ts`) like the integration ([#1300](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1300)).
* Values that arrive during a period change are buffered and processed afterwards in their order ([#1270](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1270)).
* "Delete data" only deletes folders of sources and never `info`, `priceHistory`, `basicPriceHistory` or `priceDefinitions`; saving a source only accepts known settings; commands that change data are only accepted from Admin, scripts and Node-RED; every message gets an answer ([#1305](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1305)).
* The price history of a price datapoint keeps prices from the start of the previous year on, and price lookups are faster ([#1308](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1308)).
* "Deactivate" pauses a source instead of switching it off, so Admin no longer removes its settings when the datapoint is saved in the Objects tab ([#1306](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1306)).
* After switching to a price definition in another unit of the same kind (kWh and MWh, m³ and l), the stored quantities, start values and offset are converted once; units of another kind stop the source with a problem. Price definition categories must not be empty or duplicated ([#1310](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1310)).
* Settings page: confirmation before changes that delete data, errors are shown instead of success, local dates, no thousands separator in the meter swap, checked number fields ([#1311](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1311)) ([#1312](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1312)).
* Wizard: field for pulses per unit, a waiting window you can leave, reset detection only preset for Shelly and Tasmota ([#1313](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1313)).
* Settings page: prices in the system currency, guides in English unless the admin language is German, corrected texts ([#1314](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1314)).
* Several instances in compact mode no longer share calculation state ([#1307](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1307)).
* Unused options, code and files removed ([#1316](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1316)); the admin bundle is checked in CI and built on release ([#1315](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1315)).
* Gas and heating oil can be calculated in kWh: enter "kWh per m³" (calorific value × correction factor) or "kWh per l" for the source ([#6](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/6), [#935](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/935)).
* New units `h`, `min` and `s` for running times such as operating hours ([#918](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/918)).
* Billing year that does not start in January: "Billing year starts in" in the main settings adds `06_currentBillingYear` and `06_previousBillingYear` for consumption and costs ([#2](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/2), [#496](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/496), [#595](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/595)).
* Documentation in German and English rewritten.

[Older changelog entries](CHANGELOG_OLD.md)

## License
MIT License

Copyright (c) 2022-2027 DrozmotiX Services B.V. <oss@drozmotix.eu>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
