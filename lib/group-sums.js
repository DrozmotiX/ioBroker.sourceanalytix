'use strict';

const PERIODS = [
	['01_currentDay', 'current', 'day'],
	['02_currentWeek', 'current', 'week'],
	['03_currentMonth', 'current', 'month'],
	['04_currentQuarter', 'current', 'quarter'],
	['05_currentYear', 'current', 'year'],
	['01_previousDay', 'previous', 'day'],
	['02_previousWeek', 'previous', 'week'],
	['03_previousMonth', 'previous', 'month'],
	['04_previousQuarter', 'previous', 'quarter'],
	['05_previousYear', 'previous', 'year'],
];

/**
 * Normalize the name of a sum group (#60).
 * @param {unknown} value - Group name from the source settings
 * @returns {string} Trimmed name, empty without a group
 */
function normalizeGroupName(value) {
	return typeof value === 'string' ? value.trim() : '';
}

/**
 * Object ID part of a sum group.
 * @param {string} name - Group name
 * @returns {string} ID that is valid in ioBroker
 */
function getGroupId(name) {
	return name.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/**
 * Add the period values of all sources of a group (#60). Consumption is only added for
 * sources with the same unit as the first source of that category, the others are listed.
 * @param {Array<{sourceId: string, snapshot: object | null}>} members - Statistics snapshots of the sources
 * @returns {{categories: Record<string, {kind: 'quantity' | 'financial', unit: string, values: Record<string, number>}>, skipped: string[]}} Sums per category and skipped sources
 */
function sumGroup(members) {
	const categories = Object.fromEntries([]);
	const skipped = [];
	for (const {sourceId, snapshot} of members) {
		if (!snapshot) continue;
		for (const kind of ['quantity', 'financial']) {
			const section = Reflect.get(snapshot, kind);
			if (!section || !section.type) continue;
			const source = Reflect.get(snapshot, 'source');
			const unit = kind === 'quantity' ? source && source.unit : section.currency;
			const entry = categories[section.type] || (categories[section.type] = {kind, unit, values: {}});
			if (entry.unit !== unit) {
				skipped.push(sourceId);
				continue;
			}
			for (const [state, scope, period] of PERIODS) {
				const value = section[scope] ? section[scope][period] : null;
				if (typeof value !== 'number' || !Number.isFinite(value)) continue;
				entry.values[state] = (entry.values[state] || 0) + value;
			}
		}
	}
	return {categories, skipped};
}

module.exports = {
	getGroupId,
	normalizeGroupName,
	sumGroup,
};
