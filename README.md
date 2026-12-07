# SourceAnalytix

[![NPM version](https://img.shields.io/npm/v/iobroker.sourceanalytix.svg)](https://www.npmjs.com/package/iobroker.sourceanalytix)
[![Downloads](https://img.shields.io/npm/dm/iobroker.sourceanalytix.svg)](https://www.npmjs.com/package/iobroker.sourceanalytix)
[![Number of Installations (latest)](https://iobroker.live/badges/sourceanalytix-installed.svg)](https://iobroker.live)
[![Number of Installations (stable)](https://iobroker.live/badges/sourceanalytix-stable.svg)](https://iobroker.live)
[![Translation status](https://weblate.iobroker.net/widgets/adapters/-/sourceanalytix/svg-badge.svg)](https://weblate.iobroker.net/engage/adapters/?utm_source=widget)
[![Test and Release](https://github.com/DrozmotiX/ioBroker.sourceanalytix/actions/workflows/test-and-release.yml/badge.svg)](https://github.com/DrozmotiX/ioBroker.sourceanalytix/actions/workflows/test-and-release.yml)

**SourceAnalytix shows you what your home consumes, produces and costs** – per day, week, month, quarter and year, for electricity, gas, water, heat or anything else you can measure in ioBroker.

![Overview of all sources](admin/readmeDocu/overview.png)

> This adapter uses Sentry libraries to automatically report exceptions and code errors to the developers. See [What is Sentry.io](#what-is-sentryio-and-what-is-reported-to-the-servers-of-that-company) for details and how to switch it off.

## What does the adapter do?

Most devices only tell you a meter reading (for example `48213 kWh` from a smart meter or a Shelly) or the current power (for example `850 W`). That number alone does not answer the questions you actually have: *How much did I use today? What did last month cost? Is this year better than last year? How much did my PV system earn?*

SourceAnalytix answers them. You pick a datapoint and a price, and the adapter keeps a complete statistic for it, automatically and without scripts:

| You have | SourceAnalytix gives you |
| --- | --- |
| a meter reading in kWh, m³, l, kg, … | consumption and costs for today, this week, month, quarter and year, plus yesterday, last week, last month, … |
| a power value in W or kW | the energy calculated from it, as if you had a meter |
| a pulse counter (S0, ESPHome `pulses/min`) | consumption in the unit of your price, e.g. 1000 pulses = 1 kWh |
| a PV or feed-in meter | delivery and earnings instead of consumption and costs |
| any number of these | one folder per source below `sourceanalytix.0`, ready for VIS, Grafana, InfluxDB or scripts |

**Example:** You add `shelly.0.em3.total` as "House" with your electricity price of 0.32 €/kWh. From now on `sourceanalytix.0.house` shows, among others, "today 7.8 kWh · 2.50 €", "this month 164.2 kWh · 52.54 €" and later "last month" and "last year" – updated with every new value and closed off at midnight.

## Features

**Statistics**
- Current and previous day, week, month, quarter and year for consumption, delivery, costs and earnings.
- Optional values per weekday, calendar week, month and quarter, and an archive for every year.
- All values of a source additionally in one JSON state, handy for tables in VIS.

**Prices**
- Fixed price, a new price from a chosen date (older costs stay as they were), a dynamic price from another datapoint (e.g. Tibber, Awattar) or a day/night tariff switched by a datapoint.
- Optional monthly basic fee.
- "Recalculate costs from date" when a price was entered too late.

**Reliable counting**
- SourceAnalytix keeps its own meter reading. It continues correctly when a device restarts at 0, a meter is replaced or a single value briefly drops.
- Power sources: long outages are not extrapolated if you set a "maximum gap".
- If ioBroker was off at midnight, the missed day, week or month change is caught up automatically.

## The settings page

Everything is set up in the instance settings of SourceAnalytix – no object editing, no JSON, no restart.

**Overview** – all sources with their current values and status at a glance (screenshot above).

**Add source** – a wizard guides you in seven steps: datapoint, type, unit, price, calculation, start values and name. It warns you, for example, when you pick a daily counter instead of the total counter.

![Wizard to add a source](admin/readmeDocu/wizard.png)

**Source detail** – values of all periods, all settings of the source and the actions to correct it.

![Source detail with values, settings and actions](admin/readmeDocu/detail.png)

**Actions** – correct a source without scripts. Every action shows what will change before you confirm it:
- "Align meter reading" – set the total to what your meter shows
- "Meter swapped" – enter the end reading of the old and the start reading of the new meter
- "Recalculate costs from date", "Recover periods", "Deactivate" and "Delete data"

![Align meter reading with preview](admin/readmeDocu/align.png)

**Problems** – SourceAnalytix checks all sources and lists what needs attention, such as a missing unit, a source that stopped reporting or a meter that drops to 0. Most problems can be fixed with one click.

![Problems tab](admin/readmeDocu/problems.png)

In the object browser, the SourceAnalytix settings of a datapoint only switch it on or off, so you can still see there which datapoints are used.

## Requirements and installation

- Admin 8.0.0 or newer, js-controller 6.0.11 or newer and Node.js 22 or newer.
- The current version is published in the **latest** (beta) repository: select the repository "Beta (latest)" in the ioBroker system settings and install SourceAnalytix from the Adapters tab. It moves to the stable repository after a test phase.
- Then create your prices on the "Price definitions" tab and add your first source with "Add source" on the "Overview" tab.

Step by step: [Installation](docs/en/01.erste-schritte/01.installation.md) and [your first meter](docs/en/01.erste-schritte/02.erster-zaehler.md).

## Documentation

The full documentation answers the questions users have asked in the forum and in issues. It is available in English and [German (Deutsch)](docs/de/README.md).

- [Getting started](docs/en/01.erste-schritte/README.md): installation and your first meter
- [How-to guides](docs/en/02.anleitungen/README.md): sources and units, corrections, prices, evaluation, maintenance
- [Reference](docs/en/03.referenz/README.md): all settings, states and messages
- [Troubleshooting](docs/en/04.fehlerbehebung/README.md): log messages and wrong values
- [Background](docs/en/05.hintergrund/README.md): how the adapter calculates

Found a bug or missing a feature? Open a [GitHub issue](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues) with a debug log of the affected source.

## What is Sentry.io and what is reported to the servers of that company?

This adapter uses Sentry libraries to automatically report exceptions and code errors to the developers. For more details and for information how to disable the error reporting see [Sentry-Plugin Documentation](https://github.com/ioBroker/plugin-sentry#plugin-sentry)! Sentry reporting is used starting with js-controller 3.0.

When the adapter crashes or another code error occurs, the error message which also appears in the ioBroker log is submitted to Sentry. If you allowed ioBroker GmbH to collect diagnostic data, your installation ID is included. This is an anonymous identifier without personal information such as your name or email address. It allows errors to be grouped and shows how many installations are affected.

## Credits

The adapter's roots go back to work by pix in 2016:
[ioBroker forum thread](https://forum.iobroker.net/viewtopic.php?f=21&t=2262)

It was later improved by `@hadering` and published as
[homematic_verbrauchszaehler](https://github.com/hdering/homematic_verbrauchszaehler).

## Support me
If you like my work, please consider a personal donation.

This is a personal donation link for DutchmanNL and is not related to the ioBroker project.

[![Donate](https://raw.githubusercontent.com/DrozmotiX/ioBroker.sourceanalytix/main/admin/button.png)](https://paypal.me/DutchmanNL)

<!--
    Placeholder for the next version (at the beginning of the line):
    ### __WORK IN PROGRESS__
-->
## Changelog
### **WORK IN PROGRESS**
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

### 0.7.1 (2026-11-14)
* The settings page did not start in current Admin versions ("Custom component ... was not started"): its components now declare GUI API generation 2 and ship their module federation manifest.

### 0.7.0 (2026-11-14)
* Price definitions: changing a price without a new "Valid from" date marks the fields with a hint, and the adapter logs a warning with the repair steps, because the new price then replaces the old one retroactively ([#1293](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1293)).
* "Recover periods" on the settings page and in the "Problems" tab only processes the selected source; `sendTo('recoverPeriods', {source})` does the same for scripts, without `source` (and the `info.recoverPeriods` button) all sources are processed as before ([#1292](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1292)).
* The SourceAnalytix custom settings at the datapoint only switch a source on or off and link to the instance settings, where it is configured; enabling there uses the same defaults as the settings page. Existing settings stay unchanged ([#1286](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1286)).
* The source detail of the settings page now contains all source settings: start values (checked like in the wizard), maximum gap and averaging for power sources, pulses per unit, "Each update adds its value" and the technical ID ([#1285](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1285)).
* Power values sent as text with a comma, such as `"1,5"`, are read like meter readings; a value that is not a number is ignored with a warning instead of logging an invalid interval for every value ([#1288](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1288)).
* Settings page: hints name the tab "Price definitions" like the tab itself, "Quarters" is translated as "Quartale", a single comma or dot is always the decimal mark (`1.283` is 1.283 like in the adapter), and the technical ID in the wizard accepts the same characters as the adapter ([#1287](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1287)).
* New instance settings page (requires admin 8): tabs "Overview" and "Problems" with all sources, a wizard to add a source, a detail page per source and actions that work immediately without restart ([#1269](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1269)).
* Action "Align meter reading": set the total to the value the meter shows; today's consumption and closed periods stay unchanged ([#640](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/640)).
* Action "Meter swapped": enter the end reading of the old and the start reading of the new meter, the total continues without a jump ([#1269](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1269)).
* Action "Recalculate costs from date" with the price history, for one source or all sources of a price definition ([#947](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/947)).
* Action "Delete data" removes the output folder of a source incl. all years ([#1265](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1265)).
* Fix wrong conversion between `km³`, `dm³`, `cm³`, `mm³` and between `µm`, `nm`; unit definitions are now part of the adapter and the unmaintained `iobroker-adapter-helpers` dependency was removed ([#1278](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1278)).
* The unit check in the state settings now accepts the same spellings as the adapter (`m3`, `kwh`, `L`, …), so such sources can be saved with "Detect automatically" ([#1278](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1278)).
* Reject sources whose unit cannot be converted to the unit of the selected price definition (for example `W` with `m³` or `kg` with `kWh`) at start with a clear error instead of calculating wrong values or logging an error for every reading ([#1278](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1278)).
* Meter readings of exactly 0 are written to the meter readings again ([#1253](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1253)).
* Power sources (`W`, `kW`, …): the energy between the last value and midnight is booked to the ending day instead of getting lost at the day change ([#1254](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1254)).
* Meter readings sent as text, such as `"12,5"`, and start values with a comma are accepted; a value that is not a number is ignored with a warning ([#1255](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1255)).
* Week values from 29–31 December and early January are stored in the correct calendar-week year and no longer overwrite week 1 ([#1256](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1256)).
* After the total was corrected by hand or the meter was swapped, the source keeps running and continues from the known total instead of stopping ([#1257](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1257)).
* A device that briefly reports a low value and then returns to its previous reading no longer doubles the total: the detected reset is rolled back ([#1258](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1258)).
* A price with a future "Valid from" date becomes the current price on that date without a restart ([#1259](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1259)).
* If no reading arrives around midnight, the consumption of the gap is split between both days instead of being booked to the new day ([#1260](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1260)).
* Errors are always written to the ioBroker log, Sentry receives them in addition ([#1261](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1261)).
* Falling values of sources without reset detection (for example an oil tank) are only logged on debug level ([#1262](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1262)).
* The unused value `valueAtDeviceInit` is no longer written; existing values are ignored ([#1263](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1263)).
* Units such as `m3` or `kwh` sent by many devices are recognised instead of "No unit defined" ([#1264](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1264)).
* Ignore repeated source-object writes when the SourceAnalytix settings, source name and unit are unchanged, preventing unnecessary output reinitialization and high CPU load ([#1233](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1233)).
* Only write output objects (device, period and memory states) when their definition actually changes, so re-initializing a source updates state values without rewriting the whole object tree ([#1233](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1233)).
* The start values in the state settings are checked before saving: comma and dot are accepted, a start value must not be larger than the current total shown in the dialog, and a period that began earlier cannot have a larger start value than a later one (the week is placed by its start date). Empty fields count from now on. A hint appears when a start value would fit after dividing by 1000 (entered in Wh instead of kWh). Inconsistent start values are also logged at start ([#1267](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1267)).
* All power units (`W`, `kW`, `MW`, …) are handled alike: no start value initialisation from the first reading, and running `kW` intervals are closed at midnight like `W` intervals ([#1267](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1267)).
* New source setting "Maximum gap between power values" for power sources: an interval without a new value that is longer than the setting is not extrapolated with the last power value but counted as 0 and logged, so a device or network outage no longer produces huge consumption and costs. Empty (default) keeps the previous behaviour for devices that only send on change ([#1266](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1266)).
* The state settings show a hint when another source with the same price definition already includes the basic fee, because every such source books the full basic fee; the adapter logs the same hint at start. The calculation is unchanged ([#1268](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1268)).
* New unit `piece` with factor 1 for counters without a physical unit, such as burner starts; the spellings `pcs`, `pc`, `pieces`, `Stk` and `Stück` are recognised, and price definitions can use `piece` ([#304](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/304)).
* Pulse counters: a source with unit `piece` (pulse count) or `piece/min` (pulse rate, integrated over time like power, e.g. ESPHome `pulses/min`) is converted into the unit of the price definition with the new source setting "Pulses per unit of the price definition" (for example 1000 for 1000 imp/kWh) ([#74](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/74)).
* New source setting "Each update adds its value" for data points that send one update per pulse or a consumption increment instead of a meter reading; every update is added, also an unchanged value such as `0.001` kWh per S0 pulse, and `true` counts as one pulse ([#479](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/479)).

### 0.6.1 (2026-11-07)
* (softwarecrash) Apply negative energy deltas from integrated power sources to historical costs instead of mistaking them for cumulative meter resets ([#1242](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1242)).
* (softwarecrash) Prevent a temporary low meter reading followed by a near-return from being counted as a confirmed reset and duplicating consumption; rejected resets are now logged as a warning ([#1227](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1227)).
* (softwarecrash) Keep an existing output tree and restore its effective ID in the source settings when an output-ID change is invalid, unavailable or cannot be migrated; a source without an existing tree is not activated instead of silently starting a new one ([#1228](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1228)).
* (softwarecrash) Never delete pre-existing target objects when an output migration fails before SourceAnalytix writes to the target ([#1228](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1228)).
* (softwarecrash) Add migration, restart recovery, settings write-back and concurrent-disable regression tests for custom output IDs ([#1229](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1229)).

### 0.6.0 (2026-09-26)
* (DutchmanNL) Maintenance: raise Node.js to 22, modernise CI and release tooling, update dependencies, resolve repository checker findings
* (DutchmanNL) The adapter now requires Admin 7.8.23 or newer.
* (DutchmanNL) Tests now also run on Node.js 26 ([#1222](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1222)).
* (softwarecrash) Price definition and unit selection work again with Admin 8, and settings with a missing price definition, unit or output ID can no longer be saved ([#1202](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1202)).
* (softwarecrash) Each source has an editable output ID, pre-filled with its existing ID so nothing changes for current installations. Changing it copies and verifies the complete object tree before the old tree is removed, and reserved, invalid or already used IDs are rejected ([#617](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/617), [#1200](https://github.com/DrozmotiX/ioBroker.sourceanalytix/pull/1200)).
* (softwarecrash) A meter decrease larger than the threshold is only accepted as a reset or replacement once the following reading confirms it; a reading back within the threshold of the last accepted value discards it ([#1199](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1199)).
* (softwarecrash) Fixed a crash when a source was reconfigured or disabled while a calculation was running ([#1198](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1198)).
* (softwarecrash) Each source stores its own rounding settings, taken once from the instance defaults, so later changes to the defaults no longer affect existing sources ([#1200](https://github.com/DrozmotiX/ioBroker.sourceanalytix/pull/1200)).

[Older changelog entries](CHANGELOG_OLD.md)

## License
MIT License

Copyright (c) 2022-2026 DrozmotiX Services B.V.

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
