'use strict';

const assert = require('node:assert/strict');
const {buildExportCsv} = require('../../lib/source-actions');

describe('export of the source data as CSV (#873)', () => {
	it('lists all values with unit and time, without the statistics JSON', () => {
		const root = 'sourceanalytix.0.meter';
		const states = {
			[`${root}.2025.consumed.months.01_January`]: {val: 120.5, ts: Date.UTC(2025, 0, 31, 22, 59, 59)},
			[`${root}.cumulativeReading`]: {val: 4000, ts: Date.UTC(2026, 11, 7)},
			[`${root}.statisticsJson`]: {val: '{"a":1}', ts: 0},
			[`${root}.info.note`]: {val: 'a;b', ts: Number.NaN},
		};
		const objects = {[`${root}.cumulativeReading`]: {common: {unit: 'kWh'}}};
		assert.equal(buildExportCsv(root, states, objects), [
			'state;value;unit;timestamp',
			'2025.consumed.months.01_January;120.5;;2025-01-31T22:59:59.000Z',
			'cumulativeReading;4000;kWh;2026-12-07T00:00:00.000Z',
			'info.note;"a;b";;',
			'',
		].join('\n'));
	});
});
