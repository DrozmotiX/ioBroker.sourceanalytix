'use strict';

/**
 * Pure helpers for the source overview and the problem check of the settings page (#1269).
 */

const {resolveUnit, areUnitsCompatible, convertUnitValue} = require('./calculation');

/**
 * @returns {SaFinding[]} Empty list of findings
 */
function createFindingList() {
	return [];
}

/**
 * @returns {Record<string, SaStartValueError>} Empty error record
 */
function createErrorRecord() {
	return {};
}

/**
 * @returns {Record<string, number>} Empty number record
 */
function createNumberRecord() {
	return {};
}

/**
 * @returns {SaSourceSummary[]} Empty list of source summaries
 */
function createSummaryList() {
	return [];
}

const startFields = ['start_day', 'start_week', 'start_month', 'start_quarter', 'start_year'];

/**
 * Whether SourceAnalytix calculates a source: enabled and not paused on the settings page (#1306).
 * @param {Record<string, unknown> | null | undefined} custom - SourceAnalytix custom settings of the datapoint
 * @returns {boolean} True when the source is calculated
 */
function isSourceRunning(custom) {
	return !!custom && !!custom.enabled && custom.paused !== true;
}

/**
 * Whether the data of a source is stored in another unit than its price definition uses (#1310).
 * @param {string | null | undefined} outputUnit - Unit of the existing data
 * @param {string | null | undefined} priceUnit - Unit of the price definition
 * @param {Record<string, {exponent: number, category: string}>} unitConfig - Known units
 * @returns {boolean} True when the units differ
 */
function isOutputUnitChanged(outputUnit, priceUnit, unitConfig) {
	const stored = resolveUnit(outputUnit, unitConfig);
	const target = resolveUnit(priceUnit, unitConfig);
	return !!stored && !!target && stored !== target;
}

/**
 * Factor that converts data stored in one unit into the unit of the price definition (#1310).
 * @param {string | null | undefined} outputUnit - Unit of the existing data
 * @param {string | null | undefined} priceUnit - Unit of the price definition
 * @param {Record<string, {exponent: number, category: string}>} unitConfig - Known units
 * @returns {number | null} Factor, or null when the units are of a different kind
 */
function getOutputUnitFactor(outputUnit, priceUnit, unitConfig) {
	const stored = resolveUnit(outputUnit, unitConfig);
	const target = resolveUnit(priceUnit, unitConfig);
	if (!stored || !target) return null;
	const factor = convertUnitValue(1, unitConfig[stored], unitConfig[target]);
	return factor !== null && Number.isFinite(factor) && factor > 0 ? factor : null;
}

const EDITABLE_SOURCE_SETTINGS = new Set([
	'enabled', 'alias', 'outputId', 'selectedUnit', 'selectedPrice', 'additionalPrice', 'basicRate',
	'consumption', 'costs', 'meter_values', 'deviceResetLogicEnabled', 'ignoreNegativeValues',
	'threshold', 'decimalsQuantity', 'decimalsCosts', 'maxPowerGap', 'pulsesPerUnit', 'energyPerUnit', 'advancePayment', 'sumGroup',
	'incrementValues', 'averagePowerValues', 'state_type',
	'start_day', 'start_week', 'start_month', 'start_quarter', 'start_year',
]);

/**
 * Whether the settings page may write this field of the SourceAnalytix settings (#1305).
 * Calculation memory such as valueAtDeviceReset or pendingMeterSwap is not editable.
 * @param {string} key - Settings field
 * @returns {boolean} True for known, editable settings
 */
function isEditableSourceSetting(key) {
	// Switches of the single period states, such as 01_currentDay or 05_previousYear
	return EDITABLE_SOURCE_SETTINGS.has(key) || /^0[1-5]_(current|previous)(Day|Week|Month|Quarter|Year)$/.test(key);
}

/**
 * Check the SourceAnalytix settings of a datapoint the way the adapter does at start.
 * @param {object} input - Settings and definitions
 * @param {Record<string, unknown>} input.custom - SourceAnalytix custom settings of the datapoint
 * @param {string | null | undefined} input.unit - Unit of the datapoint (common.unit)
 * @param {Record<string, {unitType: string}>} input.pricesConfig - Loaded price definitions
 * @param {Record<string, {exponent: number, category: string}>} input.unitConfig - Known units
 * @param {string | null} [input.outputUnit] - Unit the existing data is stored in, null for a new source
 * @returns {SaFinding[]} Findings, empty if the settings are usable
 */
function diagnoseSourceConfig({custom, unit, outputUnit, pricesConfig, unitConfig}) {
	const findings = createFindingList();
	const selectedUnit = resolveUnit(custom.selectedUnit, unitConfig);
	const detectedUnit = resolveUnit(unit, unitConfig);
	const useUnit = selectedUnit || detectedUnit;
	if (!useUnit) findings.push({code: 'unitMissing', severity: 'error'});
	const priceName = typeof custom.selectedPrice === 'string' ? custom.selectedPrice : '';
	if (!priceName || priceName === 'Choose') {
		findings.push({code: 'noPrice', severity: 'error'});
	} else if (!pricesConfig[priceName]) {
		findings.push({code: 'priceMissing', severity: 'error'});
	} else if (useUnit && !areUnitsCompatible(unitConfig[useUnit], unitConfig[pricesConfig[priceName].unitType], Number(custom.pulsesPerUnit) || 0, Number(custom.energyPerUnit) || 0)) {
		// Same check as the adapter: counters fit any quantity with pulses per unit (#1303)
		findings.push({code: 'unitIncompatible', severity: 'error'});
	} else if (isOutputUnitChanged(outputUnit, pricesConfig[priceName].unitType, unitConfig)
		&& getOutputUnitFactor(outputUnit, pricesConfig[priceName].unitType, unitConfig) === null) {
		// Units of the same kind are converted by the adapter at the next start (#1310)
		findings.push({code: 'priceUnitChanged', severity: 'error', from: outputUnit, to: pricesConfig[priceName].unitType});
	}
	return findings;
}

/**
 * Start timestamps of the running periods.
 * @param {Date} date - Current date
 * @returns {Record<string, number>} Start per start-value field
 */
function getPeriodStarts(date) {
	const isoWeekday = date.getDay() || 7;
	return {
		start_day: new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(),
		start_week: new Date(date.getFullYear(), date.getMonth(), date.getDate() - isoWeekday + 1).getTime(),
		start_month: new Date(date.getFullYear(), date.getMonth(), 1).getTime(),
		start_quarter: new Date(date.getFullYear(), date.getMonth() - (date.getMonth() % 3), 1).getTime(),
		start_year: new Date(date.getFullYear(), 0, 1).getTime(),
	};
}

/**
 * Check start values (#1267, #1269): each is a total at the beginning of its period, so it is
 * at most the current total, and a period that began later has a start value at least as high
 * as one that began earlier. The week is placed by its first day.
 * @param {Record<string, unknown>} startValues - start_day … start_year (numbers or empty)
 * @param {number | null} cumulative - Current total, null if unknown
 * @param {Date} date - Current date
 * @returns {Record<string, SaStartValueError>} Errors per field
 */
function checkStartValues(startValues, cumulative, date) {
	const errors = createErrorRecord();
	const starts = getPeriodStarts(date);
	const values = createNumberRecord();
	for (const field of startFields) {
		const raw = startValues[field];
		if (raw === null || raw === undefined || raw === '') continue;
		const value = typeof raw === 'number' ? raw : Number(String(raw).replace(',', '.'));
		if (!Number.isFinite(value)) {
			errors[field] = {code: 'notNumber'};
			continue;
		}
		if (value < 0) {
			errors[field] = {code: 'negative'};
			continue;
		}
		values[field] = value;
		if (typeof cumulative === 'number' && Number.isFinite(cumulative) && value > cumulative) {
			errors[field] = value / 1000 <= cumulative
				? {code: 'aboveTotalWh', suggestion: value / 1000}
				: {code: 'aboveTotal'};
		}
	}
	const ordered = Object.keys(values).sort((a, b) => starts[a] - starts[b] || startFields.indexOf(b) - startFields.indexOf(a));
	for (let index = 0; index < ordered.length; index++) {
		const field = ordered[index];
		if (errors[field]) continue;
		for (let later = index + 1; later < ordered.length; later++) {
			const laterField = ordered[later];
			if (starts[laterField] > starts[field] && values[field] > values[laterField]) {
				errors[field] = {code: 'order', other: laterField, otherValue: values[laterField]};
				// Both fields carry the error, so changing either of them blocks the save (#1304)
				if (!errors[laterField]) errors[laterField] = {code: 'orderBelow', other: field, otherValue: values[field]};
				break;
			}
		}
	}
	return errors;
}

/**
 * Build the problem list of the settings page from the source summaries.
 * @param {SaSourceSummary[]} sources - Summaries as returned by getSources
 * @param {number} now - Current timestamp
 * @param {{maxSilenceMs?: number}} [options] - Options
 * @returns {{problems: SaProblem[], passed: string[]}} Problems and checks without findings
 */
function buildProblems(sources, now, options = {}) {
	const maxSilenceMs = options.maxSilenceMs || 3 * 3_600_000;
	const problems = [];
	const add = (source, code, severity, extra = {}) => problems.push({
		id: `${code}:${source.id}`,
		source: source.id,
		name: source.name,
		code,
		severity,
		...extra,
	});
	const today = new Date(now);
	const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

	for (const source of sources) {
		if (source.orphan) {
			if (!source.sourceExists) add(source, 'sourceDeleted', 'error', {fix: {command: 'deleteSourceData'}});
			continue;
		}
		if (!source.enabled) continue;
		if (!source.sourceExists) {
			add(source, 'sourceDeleted', 'error', {fix: {command: 'setSourceEnabled'}});
			continue;
		}
		for (const finding of source.diagnostics || []) add(source, finding.code, finding.severity, {fix: finding.code.startsWith('unit') ? {command: 'fixUnit'} : {command: 'choosePrice'}});
		if (!source.active) continue;
		if (source.valueType === 'string') add(source, 'stringValue', 'warning');
		if (source.pendingRealign) add(source, 'offsetAboveTotal', 'error', {fix: {command: 'setCumulative'}});
		if (!source.resetDetection && (source.decreasesWhileResetOff || 0) > 0) {
			add(source, 'resetDetectionOff', 'warning', {count: source.decreasesWhileResetOff, fix: {command: 'saveSource', message: {settings: {deviceResetLogicEnabled: true}}}});
		}
		const startErrors = checkStartValues(source.settings || {}, typeof source.cumulative === 'number' ? source.cumulative : null, today);
		const firstStartError = Object.entries(startErrors)[0];
		if (firstStartError) add(source, 'startValue', 'error', {field: firstStartError[0], detail: firstStartError[1]});
		if (source.kind === 'power' && typeof source.lastValueTs === 'number' && now - source.lastValueTs > maxSilenceMs) {
			add(source, 'powerSilent', 'warning', {since: source.lastValueTs, guide: 'power-source-maximum-gap'});
		}
		if (typeof source.periodDate === 'string' && source.periodDate < todayKey) {
			add(source, 'rolloverMissed', 'error', {since: source.periodDate, fix: {command: 'recoverPeriods'}});
		}
	}

	// Basic fee booked by several sources of the same price definition (#1268)
	const basicFeeSources = {};
	for (const source of sources) {
		if (!source.enabled || source.orphan || !source.basicRate || !source.priceDefinition) continue;
		(basicFeeSources[source.priceDefinition] = basicFeeSources[source.priceDefinition] || []).push(source);
	}
	for (const [priceDefinition, list] of Object.entries(basicFeeSources)) {
		if (list.length < 2) continue;
		for (const source of list.slice(1)) {
			add(source, 'basicFeeTwice', 'warning', {
				priceDefinition,
				others: list.filter(other => other !== source).map(other => other.name),
				fix: {command: 'saveSource', message: {settings: {basicRate: false}}},
			});
		}
	}

	const checks = ['noPrice', 'unitMissing', 'stringValue', 'offsetAboveTotal', 'resetDetectionOff', 'startValue', 'powerSilent', 'basicFeeTwice', 'sourceDeleted', 'rolloverMissed'];
	const found = new Set(problems.map(problem => problem.code === 'priceMissing' ? 'noPrice' : problem.code === 'unitIncompatible' ? 'unitMissing' : problem.code));
	return {problems, passed: checks.filter(check => !found.has(check))};
}

/**
 * Status of a source for the overview card.
 * @param {SaSourceSummary} source - Source summary
 * @param {SaProblem[]} problems - Problems of all sources
 * @returns {'ok' | 'warning' | 'error' | 'disabled'} Status
 */
function getSourceStatus(source, problems) {
	if (!source.enabled) return 'disabled';
	const own = problems.filter(problem => problem.source === source.id);
	if (own.some(problem => problem.severity === 'error')) return 'error';
	if (own.length) return 'warning';
	return 'ok';
}

const PROBLEM_TEXTS = {
	basicFeeTwice: 'Basic fee is booked twice',
	noPrice: 'No price definition selected',
	offsetAboveTotal: 'Total does not match the meter',
	powerSilent: 'Power source has not reported for a long time',
	priceMissing: 'Price definition no longer exists',
	priceUnitChanged: 'The price definition uses another unit than the stored data',
	resetDetectionOff: 'Meter drops to 0, reset detection is off',
	rolloverMissed: 'Period rollover missed',
	sourceDeleted: 'Datapoint no longer exists',
	startValue: 'Start value does not fit',
	stringValue: 'Datapoint delivers text instead of a number',
	unitIncompatible: 'Unit does not match the price',
	unitMissing: 'Unit missing or not recognised',
};

/**
 * Short list of the problems for the info states and notifications (#1317).
 * @param {Array<{id: string, source: string, name: string, code: string, severity: string}>} problems - Result of buildProblems
 * @returns {Array<{id: string, source: string, name: string, code: string, severity: string, text: string}>} Problems with an English text
 */
function summarizeProblems(problems) {
	return problems.map(({id, source, name, code, severity}) => ({
		id, source, name, code, severity,
		text: Reflect.get(PROBLEM_TEXTS, code) || code,
	}));
}

/**
 * Problems that deserve an ioBroker notification: errors that were not there at the last check (#1317).
 * @template {{id: string, severity: string}} T
 * @param {T[]} problems - Current problems
 * @param {Set<string>} known - IDs of the problems found at the last check
 * @returns {T[]} New errors
 */
function getNewErrors(problems, known) {
	return problems.filter(problem => problem.severity === 'error' && !known.has(problem.id));
}

module.exports = {
	getNewErrors,
	summarizeProblems,
	getOutputUnitFactor,
	isOutputUnitChanged,
	isSourceRunning,
	isEditableSourceSetting,
	buildProblems,
	checkStartValues,
	createSummaryList,
	diagnoseSourceConfig,
	getPeriodStarts,
	getSourceStatus,
	startFields,
};
