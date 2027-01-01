# Older changes
## 1.0.0 (2026-12-23)
* Prices in the instance settings: decimal comma, dot and leading zeros can be typed directly again, e.g. 0,31.
* A source can use an additional price definition, for example waste water on top of fresh water from the same meter. Both prices keep their own "Valid from" date, the costs are added up ([#1359](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1359)).
* The wizard no longer suggests rain and other weather data in mm; they can still be found with the search.
* A closed ioBroker database, for example during a restart, is no longer reported to Sentry and no longer logged as an error while the adapter stops.
* Switching a source off while it is being set up no longer causes an error.
* The "Problems" tab no longer reports text values that contain a valid number.

## 1.0.0-beta.1 (2026-12-09)
* Seven widgets for VIS-2: source, value tile, advance payment and forecast, month comparison, overview by utility, total bill and individual consumers. They only show values, settings stay in the instance settings.

## 1.0.0-beta.0 (2026-12-07)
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

## 0.8.0 (2026-12-07)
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

## 0.7.1 (2026-11-14)
* The settings page did not start in current Admin versions ("Custom component ... was not started"): its components now declare GUI API generation 2 and ship their module federation manifest.

## 0.7.0 (2026-11-14)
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

## 0.6.1 (2026-11-07)
* (softwarecrash) Apply negative energy deltas from integrated power sources to historical costs instead of mistaking them for cumulative meter resets ([#1242](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1242)).
* (softwarecrash) Prevent a temporary low meter reading followed by a near-return from being counted as a confirmed reset and duplicating consumption; rejected resets are now logged as a warning ([#1227](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1227)).
* (softwarecrash) Keep an existing output tree and restore its effective ID in the source settings when an output-ID change is invalid, unavailable or cannot be migrated; a source without an existing tree is not activated instead of silently starting a new one ([#1228](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1228)).
* (softwarecrash) Never delete pre-existing target objects when an output migration fails before SourceAnalytix writes to the target ([#1228](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1228)).
* (softwarecrash) Add migration, restart recovery, settings write-back and concurrent-disable regression tests for custom output IDs ([#1229](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1229)).

## 0.6.0 (2026-09-26)
* (DutchmanNL) Maintenance: raise Node.js to 22, modernise CI and release tooling, update dependencies, resolve repository checker findings
* (DutchmanNL) The adapter now requires Admin 7.8.23 or newer.
* (DutchmanNL) Tests now also run on Node.js 26 ([#1222](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1222)).
* (softwarecrash) Price definition and unit selection work again with Admin 8, and settings with a missing price definition, unit or output ID can no longer be saved ([#1202](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1202)).
* (softwarecrash) Each source has an editable output ID, pre-filled with its existing ID so nothing changes for current installations. Changing it copies and verifies the complete object tree before the old tree is removed, and reserved, invalid or already used IDs are rejected ([#617](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/617), [#1200](https://github.com/DrozmotiX/ioBroker.sourceanalytix/pull/1200)).
* (softwarecrash) A meter decrease larger than the threshold is only accepted as a reset or replacement once the following reading confirms it; a reading back within the threshold of the last accepted value discards it ([#1199](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1199)).
* (softwarecrash) Fixed a crash when a source was reconfigured or disabled while a calculation was running ([#1198](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1198)).
* (softwarecrash) Each source stores its own rounding settings, taken once from the instance defaults, so later changes to the defaults no longer affect existing sources ([#1200](https://github.com/DrozmotiX/ioBroker.sourceanalytix/pull/1200)).

## 0.5.6 (2026-08-02)
* The monthly basic price is booked as a full charge when the tariff first becomes valid and at the beginning of every following calendar month, instead of being spread over the days of a month ([#1193](https://github.com/DrozmotiX/ioBroker.sourceanalytix/pull/1193)).
* **Valid from** now also defines the first month the monthly basic price is charged, while tariffs without a validity date keep starting at the beginning of the current calendar year ([#1193](https://github.com/DrozmotiX/ioBroker.sourceanalytix/pull/1193)).
* Monthly basic prices are recorded in their own `basicPriceHistory` state, so a price change during a month only applies to the next monthly booking and already booked months stay unchanged ([#1193](https://github.com/DrozmotiX/ioBroker.sourceanalytix/pull/1193)).
* **Valid from** is available for every price source, not only for fixed prices, and a selected date becomes effective at local midnight ([#1193](https://github.com/DrozmotiX/ioBroker.sourceanalytix/pull/1193)).

## 0.5.5 (2026-08-01)
* Previous day, week, month, quarter and year values are written with the timestamp of the period they belong to (23:59:59 on its last day), so history adapters and Flot plot them in the correct period ([#497](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/497)).
* The number of decimals for consumption and cost values is configurable globally and per source, including an option to store the exact value without rounding ([#934](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/934)).
* A missed calendar rollover can be processed without restarting the instance, through the new `info.recoverPeriods` button or a `recoverPeriods` message, and an hourly check recovers a rollover the scheduler missed while the adapter kept running ([#905](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/905)).
* The midnight scheduler can no longer raise an unhandled rejection, and its cron job and timers are stopped when the instance shuts down ([#904](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/904)).

## 0.5.4 (2026-08-01)
* Each active source automatically exposes a compact `statisticsJson` state containing its current-year quantity, financial and optional meter-reading statistics ([#361](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/361), [#967](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/967)).
* Monthly basic prices are no longer imported into the variable-cost accumulator and added a second time after a restart ([#1188](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1188)).

## 0.5.3 (2026-07-28)
* Power states can optionally ignore negative readings, so inverters which report a negative power while switched off no longer reduce the accumulated yield ([#466](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/466)).

## 0.5.2 (2026-07-28)
* The npm release workflow no longer fails at the Sentry step: commit association is disabled because the previous release commit is not reachable in the shallow, squash-merged history ([#1179](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1179)).
* README now carries the standard Sentry notice required by the ioBroker repository checker ([#1179](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1179)).

## 0.5.1 (2026-07-28)
* Power states can optionally use the average of consecutive readings over their actual update interval ([#1166](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1166)).
* First-time activation initializes empty period starts from the current cumulative reading while keeping them editable ([#148](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/148)).
* Missed calendar rollovers are recovered after restarts, and all current-year week, month and quarter settings now control their complete state lifecycle ([#904](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/904), [#307](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/307)).
* Cumulative mass and metric length units are supported with validated conversions between compatible quantities ([#614](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/614)).
* User documentation and neutral English Admin screenshots were refreshed ([#613](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/613)).
* Dependabot runs again: its cron schedules used an unsupported key and failed config validation ([#1182](https://github.com/DrozmotiX/ioBroker.sourceanalytix/pull/1182)).

## 0.5.0 (2026-07-28)
* A large quality and feature update, with thanks to **softwarecrash** for providing the solutions behind this release.
* Dynamic and historical unit prices can now be taken from ioBroker states, including tariff switching and timestamped price changes ([#1159](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1159), [#715](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/715), [#687](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/687), [#485](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/485), [#486](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/486), [#487](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/487)).
* Cost calculations stay precise across restarts and price changes, without rewriting already calculated history ([#625](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/625), [#783](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/783), [#750](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/750)).
* Meter resets, meter replacements and small counter fluctuations are handled much more reliably, avoiding broken totals and duplicate consumption ([#686](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/686), [#754](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/754), [#759](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/759), [#794](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/794)).
* Day, week, month and year rollovers are more robust, including midnight resets and automatic creation of new year statistics ([#478](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/478), [#481](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/481), [#536](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/536), [#775](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/775)).
* Deleted or disabled sources no longer keep writing unwanted values, while their existing history is preserved ([#704](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/704), [#919](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/919), [#1009](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1009)).
* Monthly basic charges are applied correctly again across the current period calculations ([#1144](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1144)).
* The admin configuration has been modernized to `jsonConfig`, with improved price settings, state pickers and translations ([#1007](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1007)).
* Tooling and maintenance were refreshed for current ioBroker and Node.js versions, including better tests, CI updates and dependency cleanup ([#1018](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1018), [#1064](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1064), [#1121](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1121), [#1177](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/1177)).
* (DutchmanNL) Earlier work-in-progress fixes remain included: Sentry-reported issues, logging cleanup and the `common.type` repository checker fix.

## 0.4.15-alpha.1 (2025-09-10) Repository checker fixes and dependency updates
* (DutchmanNL) Update dependencies to latest versions
* (DutchmanNL) Fix repository checker issues
* (DutchmanNL) Update @iobroker/adapter-core to ^3.3.2
* (DutchmanNL) Update @alcalzone/release-script to ^3.8.0
* (DutchmanNL) Update @iobroker/testing to ^5.0.4
* (DutchmanNL) Add Node.js version requirement
* (DutchmanNL) Add .releaseconfig.json for release script
* (DutchmanNL) Remove deprecated admin configurations

## 0.4.14 (2022-02-23) Optimize Device reset handling
* (DutchmanNL) Small code updates, lifecycle patches
* (DutchmanNL) Option to disable device reset feature added
* (DutchmanNL) Bugfix: Cannot read property 'name' of undefined solved

## 0.4.12 (2021-11-15) - requires JS-Controller >= 3.2!
* (DutchmanNL) Add logging to analyse error caught by sentry
* (DutchmanNL) "Cannot set property 'date' of undefined" solved
* (DutchmanNL) Major : New version requires JS-Controller >= 3.2!
* (DutchmanNL) Add possibility to use an alternative name (alias)
* (DutchmanNL) Avoid writing source state causing incorrect calculations at day reset #470

## 0.4.11 (2021-08-16)
* (DutchmanNL) Improve log/error messages at adapter start
* (DutchmanNL) Bugfix : Cannot read property 'calcValues' of null & related issues found by Sentry

## 0.4.10 (2021-08-10)
* (DutchmanNL) Bugfix : Avoid adapter crash during night for incorrect configured states [#460](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/460)

## 0.4.9 (2021-05-31)
* (DutchmanNL) Added support for Admin 5 (Requires Admin >= 5.1.2)
* (Bluefox) Fix error in admin

## 0.4.8 (2021-01-20)
#### Breaking changes
* (DutchmanNL) Breaking!!! Move current values to currentYear [#135](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/135)
* (DutchmanNL & ToTXR4Y) MajorChange !: Replaced **Current_Reading** with **CumulativeReading** [226](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/226)

#### New Features
* (DutchmanNL) Code cleanup
* (DutchmanNL) Add back "currentYear"
* (DutchmanNL) (debug) Logging improved
* (DutchmanNL) Weekly reset of weekdays
* (DutchmanNL) Calculation for all states
* (DutchmanNL) change default log-level to info
* (DutchmanNL) Calculation for previous states [#242](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/242)
* (DutchmanNL) Optimized error reporting (Sentry)
* (DutchmanNL) Removed unneeded settings in configuration
* (DutchmanNL) Implemented new configuration for "currentYear"
* (DutchmanNL & ToTXR4Y) implement "05_currentYear" in year root folder [#280](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/280)
* (DutchmanNL) Implemented category cumulative values under year statistics
* (DutchmanNL & ToTXR4Y) implement cached memory slot for initialisation value [#226](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/226)
* (DutchmanNL & ToTXR4Y) Implement log messages if state attributes are changed
* (DutchmanNL & ToTXR4Y) Implement automatically detection of currency from admin settings [#247](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/247)

#### BugFixes
* (DutchmanNL) Bugfix : dev: 0 bug workaround
* (DutchmanNL) Do not round cumulated reading
* (DutchmanNL) Bugfix : delete states in create function
* (DutchmanNL) Bugfix : quarters.1 has no existing object
* (DutchmanNL) Bugfix : Calculations for "previous" values
* (DutchmanNL) Bugfix : Incorrect initialisation for states
* (DutchmanNL) Bugfix : Avoid NULL & 0 values at night reset
* (DutchmanNL) Bugfix : 05_currentYear has no existing object
* (DutchmanNL) Bugfix : Avoid calculation of non-Initialised states
* (DutchmanNL) Bugfix : Cannot read property 'stateDetails' of null
* (DutchmanNL) Correct error handling of "Watt" state initialisation
* (DutchmanNL) Bugfix : Ensure a proper reset and init of Watt values
* (DutchmanNL) Bugfix : Avoid loop if init value is set and > reading
* (DutchmanNL) Bugfix : Caught sentry error : Alias xxxxx has no target
* (DutchmanNL & ToTXR4Y) Bugfix : Rebuild calculation logic which solves :
  * Watt values : Ensure proper reading start (0 instead of current watt value)
    Watt values : Ensure proper reading calculation with exponent (0 instead of current watt value) [#281](https://github.com/DrozmotiX/ioBroker.sourceanalytix/issues/281)
  * All calculations : correct handling  of device reset (if value is reset or 0)
* (DutchmanNL) Bugfix : Incorrect initialisation for Watt values with 0 input
* (DutchmanNL) Bugfix : Only create cumulatedXXX in year statistics if activated
* (DutchmanNL) Bugfix : Incorrect warn message if configuration for objects is changed
* (DutchmanNL) Bugfix : Error {Is not a number, cannot continue calculation} if value =  0
* (DutchmanNL) Bugfix : Throw error if value is NULL for troubleshooting instead of handling incorrect calculation
* (DutchmanNL) Bugfix : Ensure daily reset does not destroy cumulative memory value (Fixes NULL values for Watt after night reset)

## 0.4.7 (2020-09-15) Solved NULL error's & daily resets
* (DutchmanNL) Implement Sentry
* (DutchmanNL) Implement configuration for Price definitions
* (DutchmanNL) Bugfix: NULL value issue  at daily reset
* (DutchmanNL) Bugfix: Issue found in selection of category
* (DutchmanNL) Bugfix: Category issue (read value of undefined)
* (DutchmanNL) Bugfix: Issue in storing meter values by month
* (DutchmanNL) Bugfix: Wrong reading value for Watt initialisation
* (DutchmanNL) Bugfix: Warnings at object creations (js-controller 3.x)
* (DutchmanNL) Bugfix: wrong interpretation of start values at value resets
* (DutchmanNL) Bugfix: Proper error message instead of code crash if no cost type defined
* (DutchmanNL) Add device name for log messages if device value < than currently known value
* (DutchmanNL) Bugfix : Crash at adapter start if chosen Type is not present in instance configuration

## 0.4.2 (2020-04-12) BugFixes
* (DutchmanNL) Translations updated
* (DutchmanNL) Bugfix : Values do not reset at new day start
* (DutchmanNL) Bugfix : Handle calculations when reading = 0
* (DutchmanNL) Bugfix : Handle calculations at initialisation
* (DutchmanNL) Bugfix : Pause all calculation during day-reset
* (DutchmanNL) Do not calculate values is state is update with same value as previous

## 0.4.0 (2020-04-05) Adapter completely redesigned, please test carefully
* (DutchmanNL) Complete code rebuild
* (DutchmanNL) Change data points to root by year
* (DutchmanNL) Delete unneeded states automatically
* (DutchmanNL) Calculation by quarter implemented
* (DutchmanNL) Storage of meter values implemented
* (DutchmanNL) Rebuild calculation logic to handle in memory instead of object DB (performance)

## 0.3.0   
* (DutchmanNL) m³ Implemented

## 0.2.5
* (xXBJXx) Fix wrong storage of start meter values

## 0.2.41
* (DutchmanNL) Fix wrong storage of daily reset of meter values

## 0.2.3
* (Xoroles & DutchmanNL) fix watt calculation, thank you @Xoroles !

## 0.2.29
* (DutchmanNL) implemented w to kWh calculations :) with thanks to @AlCalzone and @andiling !

## 0.2.276
* (DutchmanNL) implemented meter readings
* (DutchmanNL & @AlCalzone) code improvements & stability
* (DutchmanNL) fix issue with liquid unit reading (m3)

## 0.2.273
* (DutchmanNL) fix issue in daily reset of start values
* (DutchmanNL) Fix badges in readme
* (DutchmanNL) exclude calculations of `w` from current routines (it will be implemented in next versions)

## 0.2.272
* (DutchmanNL) change logic of initialisation
* (DutchmanNL) fix issue in calculation handling
* (DutchmanNL) extract unit definition to central function
* (DutchmanNL) removed "logging to troubleshoot", use "debug" in adapter setting

## 0.2.271
* (DutchmanNL) implement compact mode
* (DutchmanNL) fix testing issues
* (DutchmanNL) fix error "unit" or "tolowercase" is undefined
* (DutchmanNL) fixed installation issues

## 0.2.27
* (DutchmanNL) fixed issue related to multihost installations with slave as target

## 0.2.26
* (DutchmanNL) fixed issue in calculations for gas environments and liquids
* (DutchmanNL) improve logging related to issue analytics

## 0.2.25
* (DutchmanNL) add option in state setting to automatically OR manually choose the measurement unit (for cases device state does not have correct value)

## 0.2.24
* (DutchmanNL) add support for heating pumps
* (DutchmanNL) improvements in adapter configuration screen

## 0.2.2
* (DutchmanNL) fixed reset of start values
* (DutchmanNL) removed uneeded logging "Write calculations for : "
* (DutchmanNL) generic improvement of logging, to see status messages activate it in adapter settings ! Otherwise, only erros will be shown and add/del devices
* (DutchmanNL) improved complete logic of state add/delete/update config in backend which will result in better performance/error handling
* (DutchmanNL) small fixed in configuration screen to show logging options

## 0.2.1
* (DutchmanNL) fixed "current_day" missing in object tree
* (DutchmanNL) fixed log messages "removed from SourceAnalytix"
* (DutchmanNL) fixed unit issue to support upper and lower case in values
* (DutchmanNL) fixed unit issue replace strange characters
* (DutchmanNL) remove intervall setting from configuration screen (handle by state subscription now!)
* (DutchmanNL) remove start measurement from state configuration screen (not need, please use day start, week start etc !)

## 0.2.0
* (DutchmanNL) rebuild logic to calculate values (beta testing)
* (DutchmanNL) implement logic to automatically reset values by start of new day, week, month, year etc (beta testing)
* (DutchmanNL) changed logic from intervall polling to handle calculations based on state updates (beta testing, not if suitable for all situations)
* (DutchmanNL) fixed issue incorrect states are added to monitoring
* (DutchmanNL) fixed issue calculation not stopped when state removed from monitoring
* (DutchmanNL) always store all current measurements to values of categories regardless setting year etc
* (DutchmanNL) code cleanup and optimisation
* (DutchmanNL) added logging option "status notification"
* (DutchmanNL) implement new translation mechanism

## 0.1.9 
* (DutchmanNL) Adapter moved to community development tree
* (DutchmanNL) added npm version and test-status to readme
* (DutchmanNL) finalized new konfiguration screen & translations
* (DutchmanNL) adding/removing objects from analytix does not need adapter reboot anymore ! :-)
* (DutchmanNL) rebuild logic how data is handled as basic for new calculation logic (Experimental)
* (DutchmanNL) added options to year analytics to choose values (days,weeks,years etc)
* (DutchmanNL) option added for Developer logging
* (DutchmanNL) Basic price is currently not considered in cost calculations !
* (DutchmanNL) Values day start, week start etc are currently not automatically set (will be in 0.2.0)

## 0.1.8 (unuasable temporary verion )
* (DutchmanNL) konfiguration pages completely redesigned : Please do not enter values yet !
* (DutchmanNL) master konfiguration added to globally define costs
* (DutchmanNL) intervall settings moved to global setting instead of each state separated
* (DutchmanNL) instead of cost-price in each state use drop down menu to choose values from global settings
* (DutchmanNL) fixed naming and translations

## 0.1.6
* (DutchmanNL) fixed data reset for quarter values (thank you Jens !)
* (DutchmanNL) fixed usage of alias
* (DutchmanNL) fixed issue in calculation of earnings and delivery
* (DutchmanNL) logging improvement
* (DutchmanNL) fixed log messages
* (DutchmanNL) calculation for m3 values
* (DutchmanNL) calculation for l values

## 0.1.5
* (DutchmanNL) improved state write logic, only sent write commando when needed

## 0.1.3
* (DutchmanNL) add support for calculation of Wh values

## 0.1.0
* (DutchmanNL) first public beta release
* (DutchmanNL) fixed translations
* (DutchmanNL) rebuild calculation logic
* (DutchmanNL) fixed calculation of start offset
* (DutchmanNL) adjustable if state is used for consumption or delivery
* (DutchmanNL) limited possible logging to kWh only for this moment
* (DutchmanNL) only create states and channels for logging types selected

## 0.0.9
* (DutchmanNL) fixed wrong calculation of start values
* (DutchmanNL) fixed wrong calculation of quarter values
* (DutchmanNL) prepare public beta and travis testing
* (DutchmanNL) change name to SourceAnalytix
* (DutchmanNL) implemented SourceAnalytix settings at states (equal to data logging adapters)
* (DutchmanNL) configurable unit for every state, automatically from object state. Currently, only kWh supported !

## 0.0.8
* (DutchmanNL) configurable intervall for every state

## 0.0.7
* (DutchmanNL) automated reset of start values

## 0.0.6
* (DutchmanNL) fixed issue with travis build
* (DutchmanNL) fixed wrong information in package-json

## 0.0.4
* (DutchmanNL) cost calculation
* (DutchmanNL) adjustable starting point of measurement
* (DutchmanNL) support of multiple device states instead of 1
* (DutchmanNL) fixed calculation of current consumptions

## 0.0.3
* (DutchmanNL) code optimisation

## 0.0.2
* (DutchmanNL) creation of object structure
* (DutchmanNL) first values read based on test_object.js input file to read values adn write data of current period.s

## 0.0.1
* (DutchmanNL) initial release