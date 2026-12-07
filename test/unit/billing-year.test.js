'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const {getBillingYearMonths} = require('../../lib/calculation');

/** @type {(...args: any[]) => any} */
const originalModuleLoad = Reflect.get(Module, '_load');
Reflect.set(Module, '_load', function loadTestDependency(request, parent, isMain) {
	if (request === '@iobroker/adapter-core') return {Adapter: class {}};
	return originalModuleLoad.call(Module, request, parent, isMain);
});
const {Sourceanalytix} = require('../../main');
Reflect.set(Module, '_load', originalModuleLoad);


function createAdapter(startMonth, archive) {
	const adapter = Object.create(Sourceanalytix.prototype);
	const states = {};
	adapter.config = {billingStartMonth: startMonth, store_months: true, decimalsQuantity: 3, decimalsCosts: 2};
	adapter.billingOffsets = {};
	adapter.activeStates = {src: {stateDetails: {deviceName: 'meter', headCategory: 'consumed', financialCategory: 'costs', consumption: true, costs: false, decimalsQuantity: 3, decimalsCosts: 2}}};
	adapter.log = {debug: () => {}, info: () => {}, warn: () => {}, error: () => {}};
	adapter.getStateAsync = async id => {
		const match = /^meter\.(\d{4})\.consumed\.months\.(\d{2})_/.exec(id);
		const value = match ? archive[`${match[1]}-${match[2]}`] : undefined;
		return value === undefined ? null : {val: value};
	};
	adapter.setStateChangedAsync = async (id, state) => { states[id] = state.val; };
	return {adapter, states};
}

describe('billing year that starts in another month (#2, #496, #595)', () => {
	it('lists the months that differ from the calendar year', () => {
		const autumn = getBillingYearMonths(new Date(2026, 11, 7), 10);
		assert.deepEqual(autumn.add, []);
		assert.equal(autumn.subtract.length, 9);
		assert.deepEqual(autumn.previous[0], {year: 2025, month: 10});
		const spring = getBillingYearMonths(new Date(2026, 1, 7), 10);
		assert.deepEqual(spring.add, [{year: 2025, month: 10}, {year: 2025, month: 11}, {year: 2025, month: 12}]);
		assert.deepEqual(spring.subtract, []);
		assert.equal(spring.previous.length, 12);
	});

	it('writes the running and the previous billing year from the month archives', async () => {
		const archive = {};
		for (let month = 1; month <= 12; month++) {
			archive[`2025-${String(month).padStart(2, '0')}`] = 100;
			archive[`2026-${String(month).padStart(2, '0')}`] = 10;
		}
		const {adapter, states} = createAdapter(10, archive);
		await adapter.refreshBillingYear('src', new Date(2026, 1, 15));
		// February 2026: October–December 2025 (300) plus the calendar year so far
		await adapter.writeBillingYear('src', 'quantity', 25);
		assert.equal(states['meter.currentYear.consumed.06_currentBillingYear'], 325);
		// Previous billing year: October 2024 – September 2025, only 2025 is archived
		assert.equal(states['meter.currentYear.consumed.06_previousBillingYear'], 900);

		await adapter.refreshBillingYear('src', new Date(2026, 10, 15));
		// November 2026: calendar year minus January–September 2026 (90)
		await adapter.writeBillingYear('src', 'quantity', 115);
		assert.equal(states['meter.currentYear.consumed.06_currentBillingYear'], 25);
		assert.equal(states['meter.currentYear.consumed.06_previousBillingYear'], 390);
	});

	it('writes nothing for the calendar year or without month archives', async () => {
		for (const config of [{billingStartMonth: 1, store_months: true}, {billingStartMonth: 10, store_months: false}]) {
			const {adapter, states} = createAdapter(10, {});
			Object.assign(adapter.config, config);
			await adapter.refreshBillingYear('src', new Date(2026, 1, 15));
			await adapter.writeBillingYear('src', 'quantity', 25);
			assert.deepEqual(states, {});
		}
	});
});
