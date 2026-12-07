'use strict';

const assert = require('node:assert/strict');
const {calculatePriceDelta, getPriceForTimestamp, prunePriceHistory} = require('../../lib/dynamic-pricing');

const hour = 3_600_000;

describe('price history size (#1308)', () => {
	it('keeps the previous year and the price valid at its start', () => {
		const now = new Date(2026, 5, 15).getTime();
		const history = [
			{ts: new Date(2024, 2, 1).getTime(), price: 0.30},
			{ts: new Date(2024, 11, 1).getTime(), price: 0.32},
			{ts: new Date(2025, 0, 1).getTime(), price: 0.33},
			{ts: new Date(2025, 6, 1).getTime(), price: 0.34},
			{ts: new Date(2026, 3, 1).getTime(), price: 0.35},
		];
		assert.deepEqual(prunePriceHistory(history, now).map(entry => entry.price), [0.33, 0.34, 0.35]);
		assert.deepEqual(prunePriceHistory(history.slice(0, 2), now).map(entry => entry.price), [0.32]);
		assert.deepEqual(prunePriceHistory([], now), []);
	});

	it('finds the price of a timestamp in a long history', () => {
		const start = new Date(2026, 0, 1).getTime();
		const history = Array.from({length: 35_000}, (_, index) => ({ts: start + index * hour / 4, price: index}));
		assert.equal(getPriceForTimestamp(history, start - 1, 9), 9);
		assert.equal(getPriceForTimestamp(history, start, null), 0);
		assert.equal(getPriceForTimestamp(history, start + hour, null), 4);
		assert.equal(getPriceForTimestamp(history, start + hour - 1, null), 3);
		assert.equal(getPriceForTimestamp(history, start + 10 * 365 * 24 * hour, null), 34_999);
	});

	it('splits a delta over the price changes inside the interval', () => {
		const start = new Date(2026, 0, 1).getTime();
		const history = [{ts: start, price: 1}, {ts: start + hour, price: 2}, {ts: start + 2 * hour, price: 4}, {ts: start + 3 * hour, price: 8}];
		assert.equal(calculatePriceDelta(history, 3, start + hour / 2, start + 2.5 * hour, null), 0.75 * 1 + 1.5 * 2 + 0.75 * 4);
		assert.equal(calculatePriceDelta(history, 2, start + hour, start + 2 * hour, null), 4);
	});
});
